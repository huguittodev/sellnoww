"""Marketplace adapter abstract contract and explicit capability declarations."""

from __future__ import annotations

from abc import ABC, abstractmethod
from enum import StrEnum

from pydantic import BaseModel, ConfigDict, Field

from sellnoww.domain.listing import Listing
from sellnoww.exceptions import (
    MarketplaceAuthorizationUnavailableError,
    UnsupportedMarketplaceCapabilityError,
)


class Capability(StrEnum):
    """Canonical marketplace adapter capabilities."""

    CONNECTION_STATUS = "connection_status"
    RETRIEVE_LISTINGS = "retrieve_listings"
    CREATE_LISTING = "create_listing"
    UPDATE_LISTING = "update_listing"
    DELETE_LISTING = "delete_listing"
    RENEW_LISTING = "renew_listing"


class CapabilityDeclaration(BaseModel):
    """Explicit declaration of support and authorization for one capability."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    supported: bool
    authorized: bool
    simulated: bool = False
    reason: str | None = None


class CapabilityManifest(BaseModel):
    """Complete capability matrix advertised by a marketplace adapter."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    adapter_id: str = Field(min_length=1)
    marketplace: str = Field(min_length=1)
    is_simulated: bool
    capabilities: dict[Capability, CapabilityDeclaration]

    def get(self, capability: Capability) -> CapabilityDeclaration:
        """Return declaration for `capability`, defaulting to unsupported/unauthorized."""
        return self.capabilities.get(
            capability,
            CapabilityDeclaration(
                supported=False,
                authorized=False,
                simulated=self.is_simulated,
                reason="Capability not declared by adapter.",
            ),
        )


class ConnectionStatus(BaseModel):
    """Explicit connection status result."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    adapter_id: str
    connected: bool
    simulated: bool
    summary: str


class AdapterOperationResult(BaseModel):
    """Standardized result returned by adapter operations."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    adapter_id: str
    capability: Capability
    simulated: bool
    success: bool
    summary: str
    listing_id: str | None = None
    marketplace_listing_id: str | None = None
    error_code: str | None = None


class MarketplaceAdapter(ABC):
    """Minimal abstract interface decoupling core Sellnoww logic from marketplaces."""

    @property
    @abstractmethod
    def adapter_id(self) -> str:
        """Return unique adapter identifier."""

    @property
    @abstractmethod
    def marketplace(self) -> str:
        """Return marketplace code."""

    @property
    @abstractmethod
    def is_simulated(self) -> bool:
        """Return True if the adapter operates solely on synthetic data."""

    @abstractmethod
    def discover_capabilities(self) -> CapabilityManifest:
        """Return explicit capability declarations for this adapter."""

    def require_capability(self, capability: Capability) -> None:
        """Raise typed exception if capability is unsupported or unauthorized."""
        declaration = self.discover_capabilities().get(capability)
        if not declaration.supported:
            detail = f" ({declaration.reason})" if declaration.reason else ""
            raise UnsupportedMarketplaceCapabilityError(
                f"Adapter '{self.adapter_id}' does not support '{capability}'{detail}."
            )
        if not declaration.authorized:
            detail = f" ({declaration.reason})" if declaration.reason else ""
            raise MarketplaceAuthorizationUnavailableError(
                f"Adapter '{self.adapter_id}' is not authorized for '{capability}'{detail}."
            )

    @abstractmethod
    def check_connection(self, account_id: str) -> ConnectionStatus:
        """Check connection status for `account_id`."""

    @abstractmethod
    def retrieve_listings(self, account_id: str) -> list[Listing]:
        """Retrieve listings belonging to `account_id`."""

    @abstractmethod
    def create_listing(self, listing: Listing) -> AdapterOperationResult:
        """Create a listing."""

    @abstractmethod
    def update_listing(self, listing: Listing) -> AdapterOperationResult:
        """Update an existing listing."""

    @abstractmethod
    def delete_listing(
        self, account_id: str, marketplace_listing_id: str
    ) -> AdapterOperationResult:
        """Delete a listing."""

    @abstractmethod
    def renew_listing(self, account_id: str, marketplace_listing_id: str) -> AdapterOperationResult:
        """Renew/republish a listing if supported and authorized."""
