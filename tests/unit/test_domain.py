"""Unit tests for Account, Listing, PhotoReference, and Execution domain models."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from pydantic import ValidationError

from sellnoww.domain import (
    Account,
    Execution,
    ExecutionStatus,
    ItemCondition,
    Listing,
    ListingStatus,
    OperationType,
    PhotoReference,
    price_from_decimal,
)
from sellnoww.exceptions import DomainValidationError


def test_account_forbids_credential_fields() -> None:
    with pytest.raises(ValidationError):
        Account(
            marketplace="wallapop",
            display_name="Shop A",
            password="should-never-be-allowed",  # type: ignore[call-arg]
        )


def test_account_requires_utc_aware_timestamps() -> None:
    with pytest.raises(ValidationError):
        Account(
            marketplace="mock",
            display_name="Shop A",
            created_at=datetime(2026, 1, 1, 12, 0, 0),
        )


def test_account_chronology_validation() -> None:
    t0 = datetime(2026, 1, 2, 12, 0, 0, tzinfo=UTC)
    with pytest.raises(ValidationError):
        Account(
            marketplace="mock",
            display_name="Shop A",
            created_at=t0,
            updated_at=t0 - timedelta(seconds=1),
        )


def test_monetary_precision_with_decimal_and_minor_units() -> None:
    assert price_from_decimal(Decimal("19.99")) == 1999
    assert price_from_decimal("0.10") == 10
    assert price_from_decimal(5) == 500
    listing = Listing(
        account_id="acc-1",
        title="Item",
        price_amount_minor=price_from_decimal(Decimal("123.45")),
        currency="eur",
        condition=ItemCondition.LIKE_NEW,
        status=ListingStatus.DRAFT,
        marketplace_attributes={"brand": "Generic", "shipping_weight_kg": 2, "tags": ["a", "b"]},
    )
    assert listing.currency == "EUR"
    assert listing.price_decimal == Decimal("123.45")


@pytest.mark.parametrize("bad_price", [19.99, True, -5])
def test_listing_rejects_float_bool_and_negative_prices(bad_price: object) -> None:
    with pytest.raises(ValidationError):
        Listing(
            account_id="acc-1",
            title="Item",
            price_amount_minor=bad_price,  # type: ignore[arg-type]
        )


def test_price_from_decimal_rejects_binary_float_and_extra_decimals() -> None:
    with pytest.raises(ValueError):
        price_from_decimal(19.99)  # type: ignore[arg-type]
    with pytest.raises(ValueError):
        price_from_decimal(Decimal("10.999"))
    with pytest.raises(ValueError):
        price_from_decimal(Decimal("-1.00"))


def test_photo_reference_blocks_traversal_and_absolute_paths() -> None:
    valid = PhotoReference(relative_path="acc-1/listing-1/01.jpg", sort_order=0)
    assert valid.relative_path == "acc-1/listing-1/01.jpg"
    with pytest.raises(ValidationError):
        PhotoReference(relative_path="../secret.jpg", sort_order=0)
    with pytest.raises(ValidationError):
        PhotoReference(relative_path="/etc/passwd", sort_order=0)


def test_listing_rejects_duplicate_photo_sort_order() -> None:
    with pytest.raises(ValidationError):
        Listing(
            account_id="acc-1",
            title="Item",
            price_amount_minor=1000,
            photos=[
                PhotoReference(relative_path="a.jpg", sort_order=0),
                PhotoReference(relative_path="b.jpg", sort_order=0),
            ],
        )


def test_execution_valid_and_invalid_state_transitions() -> None:
    pending = Execution(
        account_id="acc-1",
        operation_type=OperationType.DRY_RUN,
        is_simulated=True,
    )
    assert pending.status == ExecutionStatus.PENDING
    assert pending.finished_at is None

    running = pending.transition_to(ExecutionStatus.RUNNING)
    assert running.status == ExecutionStatus.RUNNING
    assert running.finished_at is None

    simulated = running.transition_to(ExecutionStatus.SIMULATED, result_summary="[SIMULATED] ok")
    assert simulated.status == ExecutionStatus.SIMULATED
    assert simulated.finished_at is not None

    with pytest.raises(DomainValidationError):
        pending.transition_to(ExecutionStatus.SUCCEEDED)

    with pytest.raises(DomainValidationError):
        simulated.transition_to(ExecutionStatus.RUNNING)


def test_account_and_execution_simulated_isolation_invariants() -> None:
    account = Account(marketplace="mock", display_name="Real Default Check")
    assert account.is_simulated is False

    sim_account = Account(marketplace="mock", display_name="Synthetic", is_simulated=True)
    assert sim_account.is_simulated is True

    # Cannot mark a non-simulated execution as 'simulated'
    non_sim = Execution(account_id="acc-1", operation_type=OperationType.DRY_RUN).transition_to(
        ExecutionStatus.RUNNING
    )
    with pytest.raises(ValidationError):
        non_sim.transition_to(ExecutionStatus.SIMULATED)

    # Cannot mark a simulated execution as 'succeeded'
    sim_exec = Execution(
        account_id="acc-1", operation_type=OperationType.DRY_RUN, is_simulated=True
    ).transition_to(ExecutionStatus.RUNNING)
    with pytest.raises(ValidationError):
        sim_exec.transition_to(ExecutionStatus.SUCCEEDED)

    # Valid simulated terminal state preserves is_simulated=True
    done = sim_exec.transition_to(ExecutionStatus.SIMULATED, result_summary="[SIMULATED] ok")
    assert done.is_simulated is True
    assert done.status == ExecutionStatus.SIMULATED
