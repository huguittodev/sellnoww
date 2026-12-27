"""Unit tests for marketplace capability declarations and deterministic mock adapter."""

from __future__ import annotations

import pytest

from sellnoww.domain import Listing
from sellnoww.exceptions import (
    ConfigurationError,
    MarketplaceAuthorizationUnavailableError,
    UnsupportedMarketplaceCapabilityError,
)
from sellnoww.marketplaces import Capability, MockMarketplaceAdapter, get_adapter


def test_mock_adapter_manifest_explicitly_declares_capabilities() -> None:
    adapter = MockMarketplaceAdapter()
    manifest = adapter.discover_capabilities()
    assert manifest.adapter_id == "mock"
    assert manifest.is_simulated is True
    assert manifest.get(Capability.CONNECTION_STATUS).supported is True
    assert manifest.get(Capability.RETRIEVE_LISTINGS).supported is True
    assert manifest.get(Capability.CREATE_LISTING).supported is True
    assert manifest.get(Capability.UPDATE_LISTING).supported is True
    assert manifest.get(Capability.DELETE_LISTING).supported is True
    assert manifest.get(Capability.RENEW_LISTING).supported is False
    assert manifest.get(Capability.RENEW_LISTING).simulated is True


def test_unsupported_capability_raises_typed_exception() -> None:
    adapter = MockMarketplaceAdapter()
    with pytest.raises(UnsupportedMarketplaceCapabilityError):
        adapter.renew_listing("mock-account-001", "mock-ext-001")


def test_mock_adapter_crud_lifecycle_is_simulated() -> None:
    adapter = MockMarketplaceAdapter()
    item = Listing(account_id="mock-account-001", title="Synthetic", price_amount_minor=1500)

    created = adapter.create_listing(item)
    assert created.success is True
    assert created.simulated is True
    assert created.summary.startswith("[SIMULATED]")
    assert created.marketplace_listing_id is not None

    updated = adapter.update_listing(
        item.model_copy(
            update={"marketplace_listing_id": created.marketplace_listing_id, "title": "Updated"}
        )
    )
    assert updated.success is True
    assert updated.simulated is True

    deleted = adapter.delete_listing("mock-account-001", created.marketplace_listing_id)
    assert deleted.success is True
    assert deleted.simulated is True


def test_mock_adapter_deterministic_failure_scenario() -> None:
    adapter = MockMarketplaceAdapter(
        fail_operations=(Capability.CONNECTION_STATUS, Capability.CREATE_LISTING)
    )
    conn = adapter.check_connection("mock-account-001")
    assert conn.connected is False
    assert conn.simulated is True

    result = adapter.create_listing(
        Listing(account_id="mock-account-001", title="Fail Test", price_amount_minor=100)
    )
    assert result.success is False
    assert result.simulated is True
    assert result.error_code == "MOCK_SIMULATED_FAILURE"


def test_get_adapter_blocks_real_and_unknown_adapters() -> None:
    assert get_adapter("mock").is_simulated is True
    with pytest.raises(MarketplaceAuthorizationUnavailableError):
        get_adapter("wallapop")
    with pytest.raises(ConfigurationError):
        get_adapter("nonexistent")
