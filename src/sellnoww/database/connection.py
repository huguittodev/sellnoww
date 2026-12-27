"""SQLite connection lifecycle and explicit transaction management."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import quote

from sellnoww.exceptions import DatabaseError

DEFAULT_BUSY_TIMEOUT_MS = 5000


def open_connection(
    db_path: Path,
    *,
    busy_timeout_ms: int = DEFAULT_BUSY_TIMEOUT_MS,
    read_only: bool = False,
) -> sqlite3.Connection:
    """Open a configured SQLite connection with foreign keys and busy timeout enabled.

    When `read_only=True`, opens via SQLite URI `mode=ro` without modifying WAL/journal state.
    """
    try:
        if read_only:
            uri = f"file:{quote(str(db_path.resolve(strict=True)))}?mode=ro"
            conn = sqlite3.connect(
                uri,
                uri=True,
                timeout=busy_timeout_ms / 1000.0,
                isolation_level=None,
            )
        else:
            conn = sqlite3.connect(
                str(db_path),
                timeout=busy_timeout_ms / 1000.0,
                isolation_level=None,
            )
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute(f"PRAGMA busy_timeout = {int(busy_timeout_ms)};")
        if not read_only:
            conn.execute("PRAGMA journal_mode = WAL;")
            conn.execute("PRAGMA synchronous = NORMAL;")
        return conn
    except (OSError, sqlite3.Error) as exc:
        raise DatabaseError(f"Failed to open SQLite database at {db_path}: {exc}") from exc


@contextmanager
def database_connection(
    db_path: Path,
    *,
    busy_timeout_ms: int = DEFAULT_BUSY_TIMEOUT_MS,
    read_only: bool = False,
) -> Iterator[sqlite3.Connection]:
    """Context manager guaranteeing safe SQLite connection closure."""
    conn = open_connection(db_path, busy_timeout_ms=busy_timeout_ms, read_only=read_only)
    try:
        yield conn
    finally:
        conn.close()


@contextmanager
def transaction(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """Execute a block inside an explicit SQLite transaction with rollback on error."""
    try:
        conn.execute("BEGIN IMMEDIATE;")
    except sqlite3.Error as exc:
        raise DatabaseError(f"Failed to start database transaction: {exc}") from exc

    try:
        yield conn
        conn.execute("COMMIT;")
    except Exception:
        if conn.in_transaction:
            conn.execute("ROLLBACK;")
        raise
