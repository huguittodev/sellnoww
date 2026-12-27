"""Safe runtime directory creation and lightweight host resource inspection."""

from __future__ import annotations

import os
import shutil
import tempfile
from pathlib import Path

from sellnoww.config import Settings
from sellnoww.exceptions import FilesystemError

_RUNTIME_DIR_MODE = 0o700


def _ensure_private_directory(path: Path) -> None:
    try:
        path.mkdir(parents=True, exist_ok=True, mode=_RUNTIME_DIR_MODE)
        if os.name == "posix":
            os.chmod(path, _RUNTIME_DIR_MODE)
    except OSError as exc:
        raise FilesystemError(
            f"Failed to create or secure runtime directory {path}: {exc}"
        ) from exc


def ensure_runtime_directories(settings: Settings) -> list[Path]:
    """Create and verify runtime directories outside the source package."""
    targets = [settings.data_dir, settings.resolved_db_path.parent, settings.log_dir]
    unique_targets: list[Path] = []
    for target in targets:
        if target not in unique_targets:
            unique_targets.append(target)

    for directory in unique_targets:
        _ensure_private_directory(directory)
        if not is_directory_writable(directory):
            raise FilesystemError(f"Runtime directory is not writable: {directory}")
    return unique_targets


def is_directory_writable(path: Path) -> bool:
    """Verify actual write access in a directory using a short-lived temp file."""
    if not path.is_dir():
        return False
    try:
        with tempfile.NamedTemporaryFile(dir=path, prefix=".sellnoww-check-"):
            pass
    except OSError:
        return False
    return True


def get_available_disk_mb(path: Path) -> float | None:
    """Return available disk space in MiB for the filesystem holding `path`."""
    probe = path if path.exists() else path.parent
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    try:
        usage = shutil.disk_usage(probe)
        return round(usage.free / (1024 * 1024), 1)
    except OSError:
        return None


def get_available_memory_mb() -> float | None:
    """Return MemAvailable in MiB on Linux hosts via /proc/meminfo, else None."""
    meminfo = Path("/proc/meminfo")
    if not meminfo.is_file():
        return None
    try:
        for line in meminfo.read_text(encoding="utf-8").splitlines():
            if line.startswith("MemAvailable:"):
                parts = line.split()
                if len(parts) >= 2:
                    return round(int(parts[1]) / 1024, 1)
    except (OSError, ValueError):
        return None
    return None
