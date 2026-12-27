"""Integration tests for SQLite initialization, migrations, FK, and rollback."""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime
from pathlib import Path

import pytest

from sellnoww.database import (
    database_connection,
    get_database_status,
    initialize_database,
    transaction,
)
from sellnoww.database.migrator import _split_sql_statements
from sellnoww.exceptions import DatabaseInitializationError


def _now() -> str:
    return datetime.now(UTC).isoformat()


def test_database_init_is_idempotent_and_tracks_migrations(tmp_path: Path) -> None:
    db_path = tmp_path / "data" / "sellnoww.sqlite3"
    first_applied = initialize_database(db_path)
    assert first_applied == ["0001_initial"]

    second_applied = initialize_database(db_path)
    assert second_applied == []

    status = get_database_status(db_path)
    assert status.exists is True
    assert status.accessible is True
    assert status.schema_version == "0001_initial"
    assert status.applied_migrations == ("0001_initial",)
    assert status.account_count == 0
    assert status.listing_count == 0
    assert status.execution_count == 0


def test_migration_checksum_mismatch_fails_safely(tmp_path: Path) -> None:
    db_path = tmp_path / "sellnoww.sqlite3"
    initialize_database(db_path)
    with database_connection(db_path) as conn, transaction(conn):
        conn.execute("UPDATE schema_migrations SET checksum = 'tampered';")

    with pytest.raises(DatabaseInitializationError):
        initialize_database(db_path)


def test_foreign_key_enforcement_and_account_data_separation(tmp_path: Path) -> None:
    db_path = tmp_path / "sellnoww.sqlite3"
    initialize_database(db_path)
    ts = _now()

    with database_connection(db_path) as conn:
        # Inserting a listing for a missing account must fail
        with pytest.raises(sqlite3.IntegrityError), transaction(conn):
            conn.execute(
                "INSERT INTO listings "
                "(id, account_id, title, price_amount_minor, currency, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?);",
                ("lst-orphan", "missing-acc", "Orphan", 100, "EUR", ts, ts),
            )

        with transaction(conn):
            conn.execute(
                "INSERT INTO accounts (id, marketplace, display_name, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?);",
                ("acc-a", "mock", "Account A", ts, ts),
            )
            conn.execute(
                "INSERT INTO accounts (id, marketplace, display_name, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?);",
                ("acc-b", "mock", "Account B", ts, ts),
            )
            conn.execute(
                "INSERT INTO listings "
                "(id, account_id, title, price_amount_minor, currency, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?);",
                ("lst-a1", "acc-a", "Item A", 1000, "EUR", ts, ts),
            )
            conn.execute(
                "INSERT INTO listings "
                "(id, account_id, title, price_amount_minor, currency, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?);",
                ("lst-b1", "acc-b", "Item B", 2000, "EUR", ts, ts),
            )

        # Deleting Account A must remove only Account A's data
        with transaction(conn):
            conn.execute("DELETE FROM accounts WHERE id = ?;", ("acc-a",))

        remaining = conn.execute("SELECT id, account_id FROM listings;").fetchall()
        assert [(row["id"], row["account_id"]) for row in remaining] == [("lst-b1", "acc-b")]


def test_transaction_rolls_back_on_error(tmp_path: Path) -> None:
    db_path = tmp_path / "sellnoww.sqlite3"
    initialize_database(db_path)
    ts = _now()

    with database_connection(db_path) as conn:
        with pytest.raises(RuntimeError, match="boom"), transaction(conn):
            conn.execute(
                "INSERT INTO accounts (id, marketplace, display_name, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?);",
                ("acc-rollback", "mock", "Temp", ts, ts),
            )
            raise RuntimeError("boom")

        count = conn.execute("SELECT COUNT(*) FROM accounts;").fetchone()[0]
        assert count == 0


def test_split_sql_statements_handles_comment_semicolons() -> None:
    script = (
        "-- Header comment; with semicolon\n"
        "CREATE TABLE t1 (id TEXT PRIMARY KEY, note TEXT DEFAULT 'a;b');\n"
        "-- Trailing comment; no SQL\n"
    )
    stmts = _split_sql_statements(script)
    assert len(stmts) == 1
    assert "DEFAULT 'a;b'" in stmts[0]


def test_get_database_status_is_read_only_and_separates_simulated(tmp_path: Path) -> None:
    db_path = tmp_path / "sellnoww.sqlite3"
    initialize_database(db_path)
    ts = _now()
    with database_connection(db_path) as conn, transaction(conn):
        conn.execute(
            "INSERT INTO accounts "
            "(id, marketplace, display_name, is_simulated, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?);",
            ("real-acc", "mock", "Real", 0, ts, ts),
        )
        conn.execute(
            "INSERT INTO accounts "
            "(id, marketplace, display_name, is_simulated, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?);",
            ("sim-acc", "mock", "Sim", 1, ts, ts),
        )
        conn.execute(
            "INSERT INTO executions "
            "(id, account_id, operation_type, status, is_simulated, started_at, finished_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?);",
            ("ex-sim", "sim-acc", "dry_run", "simulated", 1, ts, ts),
        )
        # DB CHECK constraint blocks simulated execution claiming 'succeeded'
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "INSERT INTO executions "
                "(id, account_id, operation_type, status, is_simulated, started_at, finished_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?);",
                ("ex-bad", "sim-acc", "dry_run", "succeeded", 1, ts, ts),
            )
    # Checkpoint WAL and verify read-only status succeeds even on chmod 0o444 file
    with database_connection(db_path) as conn:
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE);")
    db_path.chmod(0o444)
    try:
        status = get_database_status(db_path)
        assert status.accessible is True
        assert status.account_count == 2
        assert status.real_account_count == 1
        assert status.simulated_account_count == 1
        assert status.execution_count == 1
        assert status.real_execution_count == 0
        assert status.simulated_execution_count == 1
    finally:
        db_path.chmod(0o644)
