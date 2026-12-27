"""Account domain model — intentionally excludes passwords, cookies, and tokens."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


def utc_now() -> datetime:
    """Return the current timezone-aware UTC datetime."""
    return datetime.now(UTC)


def ensure_utc(value: datetime, field_name: str) -> datetime:
    """Require timezone-aware datetime and normalize it to UTC."""
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError(f"{field_name} must be timezone-aware (UTC).")
    return value.astimezone(UTC)


class Account(BaseModel):
    """Represents a logical marketplace account owned by Sellnoww.

    Strictly forbids storing credentials, passwords, cookies, or auth tokens.
    """

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    id: str = Field(default_factory=lambda: str(uuid4()), min_length=1, max_length=128)
    marketplace: str = Field(min_length=1, max_length=64)
    display_name: str = Field(min_length=1, max_length=120)
    enabled: bool = True
    is_simulated: bool = False
    created_at: datetime = Field(default_factory=utc_now)
    updated_at: datetime = Field(default_factory=utc_now)

    @field_validator("marketplace")
    @classmethod
    def _normalize_marketplace(cls, value: str) -> str:
        normalized = value.lower()
        if not normalized.replace("_", "").replace("-", "").isalnum():
            raise ValueError("marketplace must contain only alphanumeric, '-' or '_' characters.")
        return normalized

    @field_validator("created_at", "updated_at")
    @classmethod
    def _validate_utc(cls, value: datetime, info: object) -> datetime:
        field_name = getattr(info, "field_name", "timestamp")
        return ensure_utc(value, field_name)

    @model_validator(mode="after")
    def _validate_chronology(self) -> Account:
        if self.updated_at < self.created_at:
            raise ValueError("updated_at cannot be earlier than created_at.")
        return self
