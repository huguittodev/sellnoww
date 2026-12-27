"""Command-line interface for Sellnoww Phase 1.0 foundation."""

from __future__ import annotations

import argparse
import platform
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

from sellnoww import __version__
from sellnoww.config import Settings, load_settings
from sellnoww.database import (
    database_connection,
    get_database_status,
    initialize_database,
    transaction,
)
from sellnoww.domain.execution import Execution, ExecutionStatus, OperationType
from sellnoww.exceptions import ConfigurationError, SellnowwError
from sellnoww.infrastructure.filesystem import (
    ensure_runtime_directories,
    get_available_disk_mb,
    get_available_memory_mb,
    is_directory_writable,
)
from sellnoww.infrastructure.logging import configure_logging, sanitize_message
from sellnoww.marketplaces import get_adapter
from sellnoww.marketplaces.mock import DEFAULT_MOCK_ACCOUNT_ID

MIN_PYTHON = (3, 12)
LOW_MEMORY_WARNING_MB = 256.0
LOW_DISK_WARNING_MB = 512.0


@dataclass(frozen=True)
class CheckResult:
    """Single diagnostic entry rendered by `sellnoww doctor`."""

    name: str
    status: str  # PASS | WARNING | FAIL | NOT CHECKED
    detail: str


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="sellnoww",
        description="Sellnoww lightweight marketplace management engine (Phase 1.0 foundation).",
    )
    parser.add_argument(
        "--version",
        action="version",
        version=f"sellnoww {__version__}",
    )
    subparsers = parser.add_subparsers(dest="command", required=True)
    subparsers.add_parser("init", help="Initialize runtime directories and SQLite database.")
    subparsers.add_parser("doctor", help="Run local environment and configuration diagnostics.")
    subparsers.add_parser("status", help="Display application and database status.")
    subparsers.add_parser("dry-run", help="Execute a harmless synthetic mock operation.")
    return parser


def _cmd_init(settings: Settings) -> int:
    dirs = ensure_runtime_directories(settings)
    logger = configure_logging(settings, enable_file_logging=True)
    applied = initialize_database(settings.resolved_db_path)
    status = get_database_status(settings.resolved_db_path)

    logger.info(
        "Initialized runtime directories (%d) and SQLite database schema=%s newly_applied=%d",
        len(dirs),
        status.schema_version,
        len(applied),
    )
    print("Sellnoww initialization complete.")
    print(f"  Data dir:          {settings.data_dir}")
    print(f"  Log dir:           {settings.log_dir}")
    print(f"  Database path:     {settings.resolved_db_path}")
    print(f"  Schema version:    {status.schema_version}")
    print(f"  Applied now:       {applied if applied else 'none (already up to date)'}")
    return 0


def _run_doctor_checks(settings: Settings | None, config_error: str | None) -> list[CheckResult]:
    checks: list[CheckResult] = []

    py_ver = sys.version_info[:3]
    py_text = f"{py_ver[0]}.{py_ver[1]}.{py_ver[2]}"
    if sys.version_info[:2] >= MIN_PYTHON:
        checks.append(CheckResult("python_version", "PASS", f"Python {py_text} (>= 3.12)"))
    else:
        checks.append(CheckResult("python_version", "FAIL", f"Python {py_text} (< 3.12 required)"))

    checks.append(
        CheckResult(
            "operating_system",
            "PASS",
            f"{platform.system()} {platform.release()} ({platform.machine()})",
        )
    )

    mem_mb = get_available_memory_mb()
    if mem_mb is None:
        checks.append(CheckResult("available_memory", "NOT CHECKED", "/proc/meminfo unavailable"))
    elif mem_mb < LOW_MEMORY_WARNING_MB:
        checks.append(
            CheckResult("available_memory", "WARNING", f"{mem_mb:.1f} MiB available (low)")
        )
    else:
        checks.append(CheckResult("available_memory", "PASS", f"{mem_mb:.1f} MiB available"))

    disk_target = settings.data_dir if settings is not None else settings
    if disk_target is not None:
        disk_mb = get_available_disk_mb(disk_target)
        if disk_mb is None:
            checks.append(CheckResult("available_disk", "NOT CHECKED", "Unable to inspect disk"))
        elif disk_mb < LOW_DISK_WARNING_MB:
            checks.append(CheckResult("available_disk", "WARNING", f"{disk_mb:.1f} MiB free (low)"))
        else:
            checks.append(CheckResult("available_disk", "PASS", f"{disk_mb:.1f} MiB free"))
    else:
        checks.append(CheckResult("available_disk", "NOT CHECKED", "Skipped (invalid config)"))

    if settings is None:
        checks.append(
            CheckResult("configuration", "FAIL", sanitize_message(config_error or "Invalid config"))
        )
        checks.append(CheckResult("timezone", "NOT CHECKED", "Skipped (invalid config)"))
        checks.append(CheckResult("runtime_directories", "NOT CHECKED", "Skipped (invalid config)"))
        checks.append(CheckResult("database", "NOT CHECKED", "Skipped (invalid config)"))
        checks.append(CheckResult("marketplace_adapter", "NOT CHECKED", "Skipped (invalid config)"))
        checks.append(CheckResult("dry_run_mode", "NOT CHECKED", "Skipped (invalid config)"))
    else:
        checks.append(CheckResult("configuration", "PASS", f"env={settings.env}"))
        try:
            tz = ZoneInfo(settings.timezone)
            now_local = datetime.now(tz).isoformat(timespec="seconds")
            checks.append(CheckResult("timezone", "PASS", f"{settings.timezone} ({now_local})"))
        except Exception as exc:
            checks.append(CheckResult("timezone", "FAIL", f"{settings.timezone}: {exc}"))

        dir_checks = [settings.data_dir, settings.log_dir]
        if settings.resolved_db_path.parent not in dir_checks:
            dir_checks.append(settings.resolved_db_path.parent)
        bad_dirs = [str(d) for d in dir_checks if not d.exists() or not is_directory_writable(d)]
        if bad_dirs:
            checks.append(
                CheckResult(
                    "runtime_directories",
                    "WARNING",
                    f"Missing or not writable (run `sellnoww init`): {', '.join(bad_dirs)}",
                )
            )
        else:
            checks.append(
                CheckResult(
                    "runtime_directories",
                    "PASS",
                    "data_dir, db parent, and log_dir writable",
                )
            )

        db_status = get_database_status(settings.resolved_db_path)
        if not db_status.exists:
            checks.append(
                CheckResult(
                    "database",
                    "WARNING",
                    f"Not initialized at {settings.resolved_db_path} (run `sellnoww init`)",
                )
            )
        elif not db_status.accessible:
            checks.append(
                CheckResult("database", "FAIL", f"Unreadable at {settings.resolved_db_path}")
            )
        elif db_status.schema_version is None:
            checks.append(
                CheckResult("database", "WARNING", "Database exists but has no applied migrations")
            )
        else:
            checks.append(
                CheckResult(
                    "database",
                    "PASS",
                    f"Accessible, schema={db_status.schema_version}",
                )
            )

        try:
            adapter = get_adapter(settings.adapter)
            adapter_label = "simulated" if adapter.is_simulated else "real"
            checks.append(
                CheckResult(
                    "marketplace_adapter",
                    "PASS",
                    f"{adapter.adapter_id} ({adapter_label})",
                )
            )
        except SellnowwError as exc:
            checks.append(CheckResult("marketplace_adapter", "FAIL", str(exc)))

        if settings.dry_run:
            checks.append(CheckResult("dry_run_mode", "PASS", "Enabled (safe default)"))
        else:
            checks.append(
                CheckResult(
                    "dry_run_mode",
                    "WARNING",
                    "Disabled (note: only simulated mock adapter is available in Phase 1.0)",
                )
            )

    checks.append(
        CheckResult(
            "cloud_billing",
            "NOT CHECKED",
            "No external cloud billing verification performed in Phase 1.0",
        )
    )
    checks.append(
        CheckResult(
            "real_marketplace_authorization",
            "NOT CHECKED",
            "Real Wallapop authorization remains unverified/blocked",
        )
    )
    return checks


def _cmd_doctor() -> int:
    settings: Settings | None = None
    config_error: str | None = None
    try:
        settings = load_settings()
    except SellnowwError as exc:
        config_error = str(exc)

    checks = _run_doctor_checks(settings, config_error)
    print(f"Sellnoww doctor (v{__version__})")
    has_failure = False
    for check in checks:
        if check.status == "FAIL":
            has_failure = True
        print(f"  [{check.status:<11}] {check.name}: {check.detail}")
    return 1 if has_failure else 0


def _cmd_status(settings: Settings) -> int:
    db_status = get_database_status(settings.resolved_db_path)
    if not db_status.exists:
        db_state = "not_initialized"
    elif not db_status.accessible:
        db_state = "inaccessible"
    elif db_status.schema_version is None:
        db_state = "unmigrated"
    else:
        db_state = "ready"

    print(f"Sellnoww status (v{__version__})")
    print(f"  Environment:        {settings.env}")
    print(f"  Database status:    {db_state}")
    print(f"  Database path:      {settings.resolved_db_path}")
    print(f"  Schema version:     {db_status.schema_version or 'none'}")
    print(f"  Configured adapter: {settings.adapter} (simulated)")
    print(f"  Dry-run mode:       {'enabled' if settings.dry_run else 'disabled'}")
    print(f"  Account count:      {db_status.account_count}")
    print(f"    Real accounts:    {db_status.real_account_count}")
    print(f"    Simulated accts:  {db_status.simulated_account_count}")
    print(f"  Listing count:      {db_status.listing_count}")
    print(f"  Execution count:    {db_status.execution_count}")
    print(f"    Real executions:  {db_status.real_execution_count}")
    print(f"    Simulated execs:  {db_status.simulated_execution_count}")
    return 0


def _cmd_dry_run(settings: Settings) -> int:
    logger = configure_logging(settings, enable_file_logging=settings.log_dir.exists())
    adapter = get_adapter(settings.adapter)
    if not adapter.is_simulated:
        raise ConfigurationError("Phase 1.0 dry-run permits simulated adapters only.")

    execution = Execution(
        account_id=DEFAULT_MOCK_ACCOUNT_ID,
        operation_type=OperationType.DRY_RUN,
        status=ExecutionStatus.PENDING,
        is_simulated=True,
    ).transition_to(ExecutionStatus.RUNNING)

    conn_status = adapter.check_connection(DEFAULT_MOCK_ACCOUNT_ID)
    listings = adapter.retrieve_listings(DEFAULT_MOCK_ACCOUNT_ID)
    summary = (
        f"[SIMULATED] connection={'ok' if conn_status.connected else 'failed'}, "
        f"synthetic_listings={len(listings)} (NOT a real marketplace operation)"
    )
    execution = execution.transition_to(
        ExecutionStatus.SIMULATED,
        result_summary=summary,
    )

    logger.info(
        "Completed dry-run adapter=%s status=%s listings=%d",
        adapter.adapter_id,
        execution.status,
        len(listings),
        extra={"execution_id": execution.id},
    )

    recorded = False
    db_status = get_database_status(settings.resolved_db_path)
    if db_status.exists and db_status.accessible and db_status.schema_version is not None:
        now_iso = datetime.now(UTC).isoformat()
        with database_connection(settings.resolved_db_path) as conn, transaction(conn):
            conn.execute(
                "INSERT OR IGNORE INTO accounts "
                "(id, marketplace, display_name, enabled, is_simulated, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?);",
                (
                    DEFAULT_MOCK_ACCOUNT_ID,
                    adapter.marketplace,
                    "Synthetic Mock Account (Not Real)",
                    1,
                    1,
                    now_iso,
                    now_iso,
                ),
            )
            conn.execute(
                "INSERT INTO executions "
                "(id, account_id, listing_id, operation_type, status, is_simulated, "
                "started_at, finished_at, error_code, result_summary) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);",
                (
                    execution.id,
                    execution.account_id,
                    None,
                    execution.operation_type.value,
                    execution.status.value,
                    1,
                    execution.started_at.isoformat(),
                    execution.finished_at.isoformat() if execution.finished_at else None,
                    execution.error_code,
                    execution.result_summary,
                ),
            )
        recorded = True

    print("Sellnoww dry-run complete [SIMULATED — NOT A REAL MARKETPLACE OPERATION]")
    print(f"  Execution ID:       {execution.id}")
    print(f"  Adapter:            {adapter.adapter_id} (simulated={adapter.is_simulated})")
    print(f"  Status:             {execution.status.value}")
    print(f"  Summary:            {summary}")
    print(f"  Recorded in DB:     {'yes' if recorded else 'no (run `sellnoww init` first)'}")
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    """CLI entrypoint returning process exit codes."""
    parser = _build_parser()
    args = parser.parse_args(list(argv) if argv is not None else None)

    try:
        if args.command == "doctor":
            return _cmd_doctor()

        settings = load_settings()
        if args.command == "init":
            return _cmd_init(settings)
        if args.command == "status":
            return _cmd_status(settings)
        if args.command == "dry-run":
            return _cmd_dry_run(settings)
        parser.error(f"Unknown command: {args.command}")
        return 2
    except SellnowwError as exc:
        print(f"ERROR [{exc.error_code}]: {sanitize_message(str(exc))}", file=sys.stderr)
        return exc.exit_code
    except Exception as exc:
        print(f"ERROR [UNEXPECTED_ERROR]: {sanitize_message(type(exc).__name__)}", file=sys.stderr)
        return 1
