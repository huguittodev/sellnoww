"""Marketplace-agnostic Listing domain model with exact monetary precision."""

from __future__ import annotations

from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from enum import StrEnum
from pathlib import PurePosixPath
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from sellnoww.domain.account import ensure_utc, utc_now

type MarketplaceAttributeValue = str | int | bool | list[str] | None


class ListingStatus(StrEnum):
    """Canonical lifecycle states for a listing."""

    DRAFT = "draft"
    ACTIVE = "active"
    INACTIVE = "inactive"
    SOLD = "sold"
    ARCHIVED = "archived"


class ItemCondition(StrEnum):
    """Marketplace-independent item condition values."""

    NEW = "new"
    LIKE_NEW = "like_new"
    GOOD = "good"
    FAIR = "fair"
    PARTS_OR_REPAIR = "parts_or_repair"
    UNKNOWN = "unknown"


def price_from_decimal(amount: Decimal | str | int, *, minor_units: int = 2) -> int:
    """Convert an exact Decimal/str/int monetary amount to integer minor units.

    Binary floating-point values are explicitly rejected to prevent precision loss.
    """
    if isinstance(amount, (bool, float)):
        raise ValueError("Binary float and bool values are forbidden for monetary amounts.")
    try:
        dec = amount if isinstance(amount, Decimal) else Decimal(str(amount).strip())
    except InvalidOperation as exc:
        raise ValueError(f"Invalid monetary amount: {amount!r}") from exc
    if not dec.is_finite() or dec < 0:
        raise ValueError("Monetary amount must be finite and non-negative.")
    scale = Decimal(10) ** minor_units
    quantized = (dec * scale).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    if dec * scale != quantized:
        raise ValueError(f"Monetary amount has more than {minor_units} decimal places: {dec}")
    return int(quantized)


class PhotoReference(BaseModel):
    """Safe reference to a listing photograph stored outside source code."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    id: str = Field(default_factory=lambda: str(uuid4()), min_length=1, max_length=128)
    relative_path: str = Field(min_length=1, max_length=512)
    sort_order: int = Field(default=0, ge=0, le=100)
    sha256: str | None = Field(default=None, min_length=64, max_length=64)

    @field_validator("relative_path")
    @classmethod
    def _validate_relative_path(cls, value: str) -> str:
        if "\x00" in value:
            raise ValueError("Photo relative_path must not contain NUL bytes.")
        posix = PurePosixPath(value.replace("\\", "/"))
        if posix.is_absolute() or ".." in posix.parts:
            raise ValueError("Photo relative_path must be relative and must not traverse '..'.")
        return str(posix)

    @field_validator("sha256")
    @classmethod
    def _validate_sha256(cls, value: str | None) -> str | None:
        if value is None:
            return None
        lowered = value.lower()
        if not all(ch in "0123456789abcdef" for ch in lowered):
            raise ValueError("sha256 must be a valid 64-character lowercase hex digest.")
        return lowered


class Listing(BaseModel):
    """Marketplace-independent listing model.

    Monetary amounts are stored strictly as integer minor currency units (e.g., EUR cents).
    Binary floats are rejected.
    """

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    id: str = Field(default_factory=lambda: str(uuid4()), min_length=1, max_length=128)
    account_id: str = Field(min_length=1, max_length=128)
    marketplace_listing_id: str | None = Field(default=None, min_length=1, max_length=128)
    title: str = Field(min_length=1, max_length=200)
    description: str = Field(default="", max_length=5000)
    price_amount_minor: int = Field(ge=0)
    currency: str = Field(default="EUR", min_length=3, max_length=3)
    category_ref: str | None = Field(default=None, min_length=1, max_length=128)
    condition: ItemCondition = ItemCondition.UNKNOWN
    photos: list[PhotoReference] = Field(default_factory=list, max_length=50)
    marketplace_attributes: dict[str, MarketplaceAttributeValue] = Field(default_factory=dict)
    status: ListingStatus = ListingStatus.DRAFT
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)

    @field_validator("price_amount_minor", mode="before")
    @classmethod
    def _reject_float_or_bool_price(cls, value: object) -> object:
        if isinstance(value, (bool, float)):
            raise ValueError(
                "price_amount_minor must be an integer minor unit; float/bool forbidden."
            )
        return value

    @field_validator("currency")
    @classmethod
    def _normalize_currency(cls, value: str) -> str:
        upper = value.upper()
        if not upper.isalpha() or len(upper) != 3:
            raise ValueError("currency must be a 3-letter ISO-4217 code (e.g., EUR).")
        return upper

    @field_validator("created_at", "updated_at")
    @classmethod
    def _validate_utc(cls, value: datetime, info: object) -> datetime:
        field_name = getattr(info, "field_name", "timestamp")
        return ensure_utc(value, field_name)

    @model_validator(mode="after")
    def _validate_listing_invariants(self) -> Listing:
        if self.updated_at < self.created_at:
            raise ValueError("updated_at cannot be earlier than created_at.")
        sort_orders = [photo.sort_order for photo in self.photos]
        if len(sort_orders) != len(set(sort_orders)):
            raise ValueError("Photo sort_order values must be unique within a listing.")
        return self

    @property
    def price_decimal(self) -> Decimal:
        """Return exact Decimal representation assuming 2 minor currency units."""
        return (Decimal(self.price_amount_minor) / Decimal(100)).quantize(Decimal("0.01"))
