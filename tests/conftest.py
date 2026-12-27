"""Shared pytest fixtures using isolated temporary directories and databases."""

from __future__ import annotations

from pathlib import Path

import pytest

from sellnoww.config import Settings


@pytest.fixture
def temp_settings(tmp_path: Path) -> Settings:
    """Return isolated local Settings pointing inside pytest tmp_path."""
    data_dir = tmp_path / "data"
    log_dir = tmp_path / "logs"
    return Settings(
        env="local",
        timezone="Europe/Madrid",
        data_dir=data_dir,
        db_path=data_dir / "sellnoww.sqlite3",
        log_dir=log_dir,
        log_level="DEBUG",
        adapter="mock",
        dry_run=True,
    )
