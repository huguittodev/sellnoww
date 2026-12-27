"""Deterministic in-memory mock marketplace adapter (synthetic data ONLY)."""

from __future__ import annotations

from collections.abc import Iterable

from sellnoww.domain.listing import ItemCondition, Listing, ListingStatus
from sellnoww.marketplaces.base import (
    AdapterOperationResult,
    Capability,
    CapabilityDeclaration,
    CapabilityManifest,
    ConnectionStatus,
    MarketplaceAdapter,
)

DEFAULT_MOCK_ACCOUNT_ID = "mock-account-001"
DEFAULT_MOCK_LISTING_ID = "mock-listing-001"

DEFAULT_SUPPORTED_CAPABILITIES: frozenset[Capability] = frozenset(
    {
        Capability.CONNECTION_STATUS,
        Capability.RETRIEVE_LISTINGS,
        Capability.CREATE_LISTING,
        Capability.UPDATE_LISTING,
        Capability.DELETE_LISTING,
    }
)


class MockMarketplaceAdapter(MarketplaceAdapter):
    """Simulated adapter operating exclusively on synthetic in-memory data.

    Never contacts external networks, never accesses real accounts, and never
    reports simulated execution as a real marketplace success.
    """

    def __init__(
        self,
        *,
        supported_capabilities: Iterable[Capability] | None = None,
        fail_operations: Iterable[Capability] = (),
        connected: bool = True,
    ) -> None:
        self._supported = (
            frozenset(supported_capabilities)
            if supported_capabilities is not None
            else DEFAULT_SUPPORTED_CAPABILITIES
        )
        self._fail_operations = frozenset(fail_operations)
        self._connected = connected
        self._listings: dict[str, Listing] = {
            "mock-ext-001": Listing(
                id=DEFAULT_MOCK_LISTING_ID,
                account_id=DEFAULT_MOCK_ACCOUNT_ID,
                marketplace_listing_id="mock-ext-001",
                title="Synthetic Sample Item (Not Real)",
                description="Deterministic synthetic listing used solely for dry-run validation.",
                price_amount_minor=2500,
                currency="EUR",
                category_ref="mock-general",
                condition=ItemCondition.GOOD,
                status=ListingStatus.ACTIVE,
            )
        }

    @property
    def adapter_id(self) -> str:
        return "mock"

    @property
    def marketplace(self) -> str:
        return "mock"

    @property
    def is_simulated(self) -> bool:
        return True

    def discover_capabilities(self) -> CapabilityManifest:
        declarations: dict[Capability, CapabilityDeclaration] = {}
        for capability in Capability:
            supported = capability in self._supported
            reason = (
                "Simulated capability for local dry-run and testing."
                if supported
                else "Intentionally unsupported in default mock configuration."
            )
            declarations[capability] = CapabilityDeclaration(
                supported=supported,
                authorized=supported,
                simulated=True,
                reason=reason,
            )
        return CapabilityManifest(
            adapter_id=self.adapter_id,
            marketplace=self.marketplace,
            is_simulated=True,
            capabilities=declarations,
        )

    def check_connection(self, account_id: str) -> ConnectionStatus:
        self.require_capability(Capability.CONNECTION_STATUS)
        if Capability.CONNECTION_STATUS in self._fail_operations or not self._connected:
            return ConnectionStatus(
                adapter_id=self.adapter_id,
                connected=False,
                simulated=True,
                summary=f"[SIMULATED] Account '{account_id}' connection check failed.",
            )
        return ConnectionStatus(
            adapter_id=self.adapter_id,
            connected=True,
            simulated=True,
            summary=f"[SIMULATED] Account '{account_id}' reachable in mock adapter (NOT real).",
        )

    def retrieve_listings(self, account_id: str) -> list[Listing]:
        self.require_capability(Capability.RETRIEVE_LISTINGS)
        if Capability.RETRIEVE_LISTINGS in self._fail_operations:
            return []
        return [
            listing.model_copy(deep=True)
            for listing in self._listings.values()
            if listing.account_id == account_id
        ]

    def create_listing(self, listing: Listing) -> AdapterOperationResult:
        self.require_capability(Capability.CREATE_LISTING)
        if Capability.CREATE_LISTING in self._fail_operations:
            return AdapterOperationResult(
                adapter_id=self.adapter_id,
                capability=Capability.CREATE_LISTING,
                simulated=True,
                success=False,
                listing_id=listing.id,
                error_code="MOCK_SIMULATED_FAILURE",
                summary="[SIMULATED] Deterministic create failure triggered.",
            )
        ext_id = listing.marketplace_listing_id or f"mock-ext-{len(self._listings) + 1:03d}"
        stored = listing.model_copy(update={"marketplace_listing_id": ext_id}, deep=True)
        self._listings[ext_id] = stored
        return AdapterOperationResult(
            adapter_id=self.adapter_id,
            capability=Capability.CREATE_LISTING,
            simulated=True,
            success=True,
            listing_id=listing.id,
            marketplace_listing_id=ext_id,
            summary=(
                f"[SIMULATED] Created synthetic listing '{ext_id}' (NOT a real marketplace op)."
            ),
        )

    def update_listing(self, listing: Listing) -> AdapterOperationResult:
        self.require_capability(Capability.UPDATE_LISTING)
        if Capability.UPDATE_LISTING in self._fail_operations:
            return AdapterOperationResult(
                adapter_id=self.adapter_id,
                capability=Capability.UPDATE_LISTING,
                simulated=True,
                success=False,
                listing_id=listing.id,
                marketplace_listing_id=listing.marketplace_listing_id,
                error_code="MOCK_SIMULATED_FAILURE",
                summary="[SIMULATED] Deterministic update failure triggered.",
            )
        ext_id = listing.marketplace_listing_id
        if not ext_id or ext_id not in self._listings:
            return AdapterOperationResult(
                adapter_id=self.adapter_id,
                capability=Capability.UPDATE_LISTING,
                simulated=True,
                success=False,
                listing_id=listing.id,
                marketplace_listing_id=ext_id,
                error_code="MOCK_NOT_FOUND",
                summary=f"[SIMULATED] Synthetic listing '{ext_id}' not found.",
            )
        self._listings[ext_id] = listing.model_copy(deep=True)
        return AdapterOperationResult(
            adapter_id=self.adapter_id,
            capability=Capability.UPDATE_LISTING,
            simulated=True,
            success=True,
            listing_id=listing.id,
            marketplace_listing_id=ext_id,
            summary=(
                f"[SIMULATED] Updated synthetic listing '{ext_id}' (NOT a real marketplace op)."
            ),
        )

    def delete_listing(
        self, account_id: str, marketplace_listing_id: str
    ) -> AdapterOperationResult:
        self.require_capability(Capability.DELETE_LISTING)
        if Capability.DELETE_LISTING in self._fail_operations:
            return AdapterOperationResult(
                adapter_id=self.adapter_id,
                capability=Capability.DELETE_LISTING,
                simulated=True,
                success=False,
                marketplace_listing_id=marketplace_listing_id,
                error_code="MOCK_SIMULATED_FAILURE",
                summary="[SIMULATED] Deterministic delete failure triggered.",
            )
        existing = self._listings.get(marketplace_listing_id)
        if existing is None or existing.account_id != account_id:
            return AdapterOperationResult(
                adapter_id=self.adapter_id,
                capability=Capability.DELETE_LISTING,
                simulated=True,
                success=False,
                marketplace_listing_id=marketplace_listing_id,
                error_code="MOCK_NOT_FOUND",
                summary=f"[SIMULATED] Synthetic listing '{marketplace_listing_id}' not found.",
            )
        del self._listings[marketplace_listing_id]
        return AdapterOperationResult(
            adapter_id=self.adapter_id,
            capability=Capability.DELETE_LISTING,
            simulated=True,
            success=True,
            listing_id=existing.id,
            marketplace_listing_id=marketplace_listing_id,
            summary=(
                f"[SIMULATED] Deleted synthetic listing '{marketplace_listing_id}' "
                "(NOT a real marketplace op)."
            ),
        )

    def renew_listing(self, account_id: str, marketplace_listing_id: str) -> AdapterOperationResult:
        self.require_capability(Capability.RENEW_LISTING)
        if Capability.RENEW_LISTING in self._fail_operations:
            return AdapterOperationResult(
                adapter_id=self.adapter_id,
                capability=Capability.RENEW_LISTING,
                simulated=True,
                success=False,
                marketplace_listing_id=marketplace_listing_id,
                error_code="MOCK_SIMULATED_FAILURE",
                summary="[SIMULATED] Deterministic renew failure triggered.",
            )
        existing = self._listings.get(marketplace_listing_id)
        if existing is None or existing.account_id != account_id:
            return AdapterOperationResult(
                adapter_id=self.adapter_id,
                capability=Capability.RENEW_LISTING,
                simulated=True,
                success=False,
                marketplace_listing_id=marketplace_listing_id,
                error_code="MOCK_NOT_FOUND",
                summary=f"[SIMULATED] Synthetic listing '{marketplace_listing_id}' not found.",
            )
        return AdapterOperationResult(
            adapter_id=self.adapter_id,
            capability=Capability.RENEW_LISTING,
            simulated=True,
            success=True,
            listing_id=existing.id,
            marketplace_listing_id=marketplace_listing_id,
            summary=(
                f"[SIMULATED] Renewed synthetic listing '{marketplace_listing_id}' "
                "(NOT a real marketplace op)."
            ),
        )
