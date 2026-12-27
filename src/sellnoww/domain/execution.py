"""Execution domain model with explicit state machine transitions."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from sellnoww.domain.account import ensure_utc, utc_now
from sellnoww.exceptions import DomainValidationError


class OperationType(StrEnum):
    """Canonical listing and account operation types."""

    CHECK_CONNECTION = "check_connection"
    RETRIEVE_LISTINGS = "retrieve_listings"
    CREATE_LISTING = "create_listing"
    UPDATE_LISTING = "update_listing"
    DELETE_LISTING = "delete_listing"
    RENEW_LISTING = "renew_listing"
    DRY_RUN = "dry_run"


class ExecutionStatus(StrEnum):
    """Explicit execution lifecycle states."""

    PENDING = "pending"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    SIMULATED = "simulated"
    FAILED = "failed"
    CANCELLED = "cancelled"


TERMINAL_EXECUTION_STATUSES: frozenset[ExecutionStatus] = frozenset(
    {
        ExecutionStatus.SUCCEEDED,
        ExecutionStatus.SIMULATED,
        ExecutionStatus.FAILED,
        ExecutionStatus.CANCELLED,
    }
)

ALLOWED_EXECUTION_TRANSITIONS: dict[ExecutionStatus, frozenset[ExecutionStatus]] = {
    ExecutionStatus.PENDING: frozenset({ExecutionStatus.RUNNING, ExecutionStatus.CANCELLED}),
    ExecutionStatus.RUNNING: frozenset(
        {
            ExecutionStatus.SUCCEEDED,
            ExecutionStatus.SIMULATED,
            ExecutionStatus.FAILED,
            ExecutionStatus.CANCELLED,
        }
    ),
    ExecutionStatus.SUCCEEDED: frozenset(),
    ExecutionStatus.SIMULATED: frozenset(),
    ExecutionStatus.FAILED: frozenset(),
    ExecutionStatus.CANCELLED: frozenset(),
}


class Execution(BaseModel):
    """Auditable record of a marketplace or simulated operation."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    id: str = Field(default_factory=lambda: str(uuid4()), min_length=1, max_length=128)
    account_id: str = Field(min_length=1, max_length=128)
    listing_id: str | None = Field(default=None, min_length=1, max_length=128)
    operation_type: OperationType
    status: ExecutionStatus = ExecutionStatus.PENDING
    is_simulated: bool = False
    started_at: datetime = Field(default_factory=utc_now)
    finished_at: datetime | None = None
    error_code: str | None = Field(default=None, min_length=1, max_length=128)
    result_summary: str | None = Field(default=None, max_length=1000)

    @field_validator("started_at")
    @classmethod
    def _validate_started_at(cls, value: datetime) -> datetime:
        return ensure_utc(value, "started_at")

    @field_validator("finished_at")
    @classmethod
    def _validate_finished_at(cls, value: datetime | None) -> datetime | None:
        if value is None:
            return None
        return ensure_utc(value, "finished_at")

    @model_validator(mode="after")
    def _validate_state_invariants(self) -> Execution:
        if self.finished_at is not None and self.finished_at < self.started_at:
            raise ValueError("finished_at cannot be earlier than started_at.")
        if self.status in TERMINAL_EXECUTION_STATUSES and self.finished_at is None:
            raise ValueError(f"Terminal status '{self.status}' requires finished_at to be set.")
        if self.status not in TERMINAL_EXECUTION_STATUSES and self.finished_at is not None:
            raise ValueError(f"Non-terminal status '{self.status}' must not set finished_at.")
        if self.status == ExecutionStatus.SIMULATED and not self.is_simulated:
            raise ValueError("Execution status 'simulated' requires is_simulated=True.")
        if self.is_simulated and self.status == ExecutionStatus.SUCCEEDED:
            raise ValueError(
                "Simulated executions must not use status 'succeeded'; use 'simulated'."
            )
        return self

    def transition_to(
        self,
        new_status: ExecutionStatus,
        *,
        finished_at: datetime | None = None,
        error_code: str | None = None,
        result_summary: str | None = None,
    ) -> Execution:
        """Return a validated copy transitioned to `new_status` or raise DomainValidationError."""
        allowed = ALLOWED_EXECUTION_TRANSITIONS[self.status]
        if new_status not in allowed:
            raise DomainValidationError(
                f"Invalid execution transition from '{self.status}' to '{new_status}'."
            )
        resolved_finished = (
            (finished_at if finished_at is not None else utc_now())
            if new_status in TERMINAL_EXECUTION_STATUSES
            else None
        )
        return Execution(
            id=self.id,
            account_id=self.account_id,
            listing_id=self.listing_id,
            operation_type=self.operation_type,
            status=new_status,
            is_simulated=self.is_simulated,
            started_at=self.started_at,
            finished_at=resolved_finished,
            error_code=error_code if error_code is not None else self.error_code,
            result_summary=result_summary if result_summary is not None else self.result_summary,
        )
