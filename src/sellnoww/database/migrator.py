"""Idempotent SQLite initialization and versioned migration runner."""

from __future__ import annotations

import hashlib
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from importlib import resources
from pathlib import Path

from sellnoww.database.connection import database_connection, transaction
from sellnoww.exceptions import DatabaseError, DatabaseInitializationError

_SCHEMA_MIGRATIONS_SQL = """
CREATE TABLE IF NOT EXISTS schema_migrations (
    version TEXT PRIMARY KEY,
    checksum TEXT NOT NULL,
    applied_at TEXT NOT NULL
);
"""


@dataclass(frozen=True)
class DatabaseStatus:
    """Snapshot of SQLite database health and table counts."""

    exists: bool
    accessible: bool
    schema_version: str | None
    applied_migrations: tuple[str, ...]
    account_count: int
    listing_count: int
    execution_count: int
    size_bytes: int | None
    real_account_count: int = 0
    simulated_account_count: int = 0
    real_execution_count: int = 0
    simulated_execution_count: int = 0


def _utc_iso() -> str:
    return datetime.now(UTC).isoformat()


def _split_sql_statements(sql: str) -> list[str]:
    """Split a SQL script safely using `sqlite3.complete_statement()`.

    Properly ignores semicolons inside comments and string literals, and skips
    trailing comment-only fragments.
    """
    statements: list[str] = []
    buffer: list[str] = []
    for line in sql.splitlines(keepends=True):
        buffer.append(line)
        candidate = "".join(buffer)
        if sqlite3.complete_statement(candidate):
            stripped = candidate.strip()
            has_sql_code = any(
                ln.strip() and not ln.strip().startswith("--") for ln in stripped.splitlines()
            )
            if has_sql_code:
                statements.append(stripped)
            buffer = []
    trailing = "".join(buffer).strip()
    if trailing and any(
        ln.strip() and not ln.strip().startswith("--") for ln in trailing.splitlines()
    ):
        statements.append(trailing)
    return statements


def _discover_migrations() -> list[tuple[str, str]]:
    """Load packaged *.sql migrations sorted by version prefix."""
    migrations_pkg = resources.files("sellnoww.database.migrations")
    entries: list[tuple[str, str]] = []
    for item in migrations_pkg.iterdir():
        if item.is_file() and item.name.endswith(".sql"):
            version = item.name[:-4]
            sql = item.read_text(encoding="utf-8")
            entries.append((version, sql))
    entries.sort(key=lambda pair: pair[0])
    return entries


def initialize_database(db_path: Path) -> list[str]:
    """Initialize SQLite schema and apply any pending versioned migrations.

    Returns the list of migration versions newly applied during this call.
    Safe and idempotent to execute repeatedly.
    """
    try:
        db_path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    except OSError as exc:
        raise DatabaseInitializationError(
            f"Cannot create database parent directory {db_path.parent}: {exc}"
        ) from exc

    applied_now: list[str] = []
    migrations = _discover_migrations()
    if not migrations:
        raise DatabaseInitializationError("No SQL migrations found in package resources.")

    try:
        with database_connection(db_path) as conn:
            conn.execute(_SCHEMA_MIGRATIONS_SQL)
            rows = conn.execute(
                "SELECT version, checksum FROM schema_migrations ORDER BY version ASC;"
            ).fetchall()
            already_applied = {row["version"]: row["checksum"] for row in rows}

            for version, sql in migrations:
                checksum = hashlib.sha256(sql.encode("utf-8")).hexdigest()
                if version in already_applied:
                    if already_applied[version] != checksum:
                        raise DatabaseInitializationError(
                            f"Migration checksum mismatch for already-applied version '{version}'."
                        )
                    continue

                with transaction(conn):
                    for stmt in _split_sql_statements(sql):
                        conn.execute(stmt)
                    conn.execute(
                        "INSERT INTO schema_migrations (version, checksum, applied_at) "
                        "VALUES (?, ?, ?);",
                        (version, checksum, _utc_iso()),
                    )
                applied_now.append(version)
    except DatabaseInitializationError:
        raise
    except (sqlite3.Error, DatabaseError) as exc:
        raise DatabaseInitializationError(
            f"Database initialization failed for {db_path}: {exc}"
        ) from exc

    return applied_now


def get_database_status(db_path: Path) -> DatabaseStatus:
    """Inspect SQLite database state without creating or mutating it."""
    if not db_path.exists():
        return DatabaseStatus(
            exists=False,
            accessible=False,
            schema_version=None,
            applied_migrations=(),
            account_count=0,
            listing_count=0,
            execution_count=0,
            size_bytes=None,
        )

    size_bytes = db_path.stat().st_size if db_path.is_file() else None
    try:
        with database_connection(db_path, read_only=True) as conn:
            table_names = {
                row["name"]
                for row in conn.execute(
                    "SELECT name FROM sqlite_master WHERE type = 'table';"
                ).fetchall()
            }
            if "schema_migrations" not in table_names:
                return DatabaseStatus(
                    exists=True,
                    accessible=True,
                    schema_version=None,
                    applied_migrations=(),
                    account_count=0,
                    listing_count=0,
                    execution_count=0,
                    size_bytes=size_bytes,
                )

            migration_rows = conn.execute(
                "SELECT version FROM schema_migrations ORDER BY version ASC;"
            ).fetchall()
            applied = tuple(row["version"] for row in migration_rows)
            schema_version = applied[-1] if applied else None

            real_account_count = 0
            simulated_account_count = 0
            if "accounts" in table_names:
                acc_cols = {
                    row["name"] for row in conn.execute("PRAGMA table_info(accounts);").fetchall()
                }
                if "is_simulated" in acc_cols:
                    real_account_count = int(
                        conn.execute(
                            "SELECT COUNT(*) FROM accounts WHERE is_simulated = 0;"
                        ).fetchone()[0]
                    )
                    simulated_account_count = int(
                        conn.execute(
                            "SELECT COUNT(*) FROM accounts WHERE is_simulated = 1;"
                        ).fetchone()[0]
                    )
                else:
                    real_account_count = int(
                        conn.execute("SELECT COUNT(*) FROM accounts;").fetchone()[0]
                    )
            account_count = real_account_count + simulated_account_count

            listing_count = (
                int(conn.execute("SELECT COUNT(*) FROM listings;").fetchone()[0])
                if "listings" in table_names
                else 0
            )

            real_execution_count = 0
            simulated_execution_count = 0
            if "executions" in table_names:
                exec_cols = {
                    row["name"] for row in conn.execute("PRAGMA table_info(executions);").fetchall()
                }
                if "is_simulated" in exec_cols:
                    real_execution_count = int(
                        conn.execute(
                            "SELECT COUNT(*) FROM executions WHERE is_simulated = 0;"
                        ).fetchone()[0]
                    )
                    simulated_execution_count = int(
                        conn.execute(
                            "SELECT COUNT(*) FROM executions WHERE is_simulated = 1;"
                        ).fetchone()[0]
                    )
                else:
                    real_execution_count = int(
                        conn.execute("SELECT COUNT(*) FROM executions;").fetchone()[0]
                    )
            execution_count = real_execution_count + simulated_execution_count

            return DatabaseStatus(
                exists=True,
                accessible=True,
                schema_version=schema_version,
                applied_migrations=applied,
                account_count=account_count,
                listing_count=listing_count,
                execution_count=execution_count,
                size_bytes=size_bytes,
                real_account_count=real_account_count,
                simulated_account_count=simulated_account_count,
                real_execution_count=real_execution_count,
                simulated_execution_count=simulated_execution_count,
            )
    except (sqlite3.Error, DatabaseError):
        return DatabaseStatus(
            exists=True,
            accessible=False,
            schema_version=None,
            applied_migrations=(),
            account_count=0,
            listing_count=0,
            execution_count=0,
            size_bytes=size_bytes,
        )
