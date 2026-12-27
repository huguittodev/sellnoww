"""Marketplace adapter contracts and registry."""

from __future__ import annotations

from sellnoww.config import UNAVAILABLE_REAL_ADAPTERS
from sellnoww.exceptions import ConfigurationError, MarketplaceAuthorizationUnavailableError
from sellnoww.marketplaces.base import (
    AdapterOperationResult,
    Capability,
    CapabilityDeclaration,
    CapabilityManifest,
    ConnectionStatus,
    MarketplaceAdapter,
)
from sellnoww.marketplaces.mock import MockMarketplaceAdapter


def get_adapter(adapter_name: str) -> MarketplaceAdapter:
    """Return an authorized/available marketplace adapter instance.

    Phase 1.0 permits ONLY the simulated 'mock' adapter.
    """
    normalized = adapter_name.strip().lower()
    if normalized == "mock":
        return MockMarketplaceAdapter()
    if normalized in UNAVAILABLE_REAL_ADAPTERS:
        raise MarketplaceAuthorizationUnavailableError(
            f"Marketplace adapter '{normalized}' is unavailable: no authorized integration "
            "is configured or permitted in Phase 1.0."
        )
    raise ConfigurationError(f"Unknown marketplace adapter '{adapter_name}'.")


__all__ = [
    "AdapterOperationResult",
    "Capability",
    "CapabilityDeclaration",
    "CapabilityManifest",
    "ConnectionStatus",
    "MarketplaceAdapter",
    "MockMarketplaceAdapter",
    "get_adapter",
]
