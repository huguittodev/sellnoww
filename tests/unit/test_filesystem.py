"""Unit tests for runtime directory creation and permissions."""

from __future__ import annotations

import os
import stat

from sellnoww.config import Settings
from sellnoww.infrastructure.filesystem import (
    ensure_runtime_directories,
    get_available_disk_mb,
    is_directory_writable,
)


def test_ensure_runtime_directories_creates_private_writable_dirs(temp_settings: Settings) -> None:
    created = ensure_runtime_directories(temp_settings)
    assert temp_settings.data_dir in created
    assert temp_settings.log_dir in created
    for directory in created:
        assert directory.is_dir()
        assert is_directory_writable(directory)
        if os.name == "posix":
            mode = stat.S_IMODE(directory.stat().st_mode)
            assert mode == 0o700


def test_get_available_disk_mb_returns_positive_value(temp_settings: Settings) -> None:
    disk_mb = get_available_disk_mb(temp_settings.data_dir)
    assert disk_mb is not None
    assert disk_mb > 0
