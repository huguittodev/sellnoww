"""Integration tests for all Phase 1.0 CLI commands and error exit codes."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

from sellnoww.cli import main


def _env_vars(tmp_path: Path) -> dict[str, str]:
    return {
        "SELLNOWW_ENV": "local",
        "SELLNOWW_TIMEZONE": "Europe/Madrid",
        "SELLNOWW_DATA_DIR": str(tmp_path / "data"),
        "SELLNOWW_LOG_DIR": str(tmp_path / "logs"),
        "SELLNOWW_ADAPTER": "mock",
        "SELLNOWW_DRY_RUN": "true",
    }


def test_cli_help_and_version() -> None:
    help_proc = subprocess.run(
        [sys.executable, "-m", "sellnoww", "--help"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert help_proc.returncode == 0
    assert "init" in help_proc.stdout
    assert "doctor" in help_proc.stdout
    assert "status" in help_proc.stdout
    assert "dry-run" in help_proc.stdout

    ver_proc = subprocess.run(
        [sys.executable, "-m", "sellnoww", "--version"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert ver_proc.returncode == 0
    assert "sellnoww 0.1.0" in ver_proc.stdout


def test_cli_init_doctor_status_dry_run_flow(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    for key, value in _env_vars(tmp_path).items():
        monkeypatch.setenv(key, value)

    # Dry-run before init still succeeds safely without mutating real state
    assert main(["dry-run"]) == 0
    pre_out = capsys.readouterr().out
    assert "SIMULATED" in pre_out
    assert "Recorded in DB:     no" in pre_out

    assert main(["init"]) == 0
    init_out = capsys.readouterr().out
    assert "0001_initial" in init_out

    # Repeated init is safe
    assert main(["init"]) == 0
    init2_out = capsys.readouterr().out
    assert "already up to date" in init2_out

    assert main(["doctor"]) == 0
    doc_out = capsys.readouterr().out
    assert "[PASS" in doc_out
    assert "[NOT CHECKED] cloud_billing" in doc_out
    assert "[NOT CHECKED] real_marketplace_authorization" in doc_out

    assert main(["dry-run"]) == 0
    dry_out = capsys.readouterr().out
    assert "SIMULATED" in dry_out
    assert "Recorded in DB:     yes" in dry_out

    assert main(["status"]) == 0
    status_out = capsys.readouterr().out
    assert "Database status:    ready" in status_out
    assert "Account count:      1" in status_out
    assert "Real accounts:    0" in status_out
    assert "Simulated accts:  1" in status_out
    assert "Execution count:    1" in status_out
    assert "Real executions:  0" in status_out
    assert "Simulated execs:  1" in status_out


def test_cli_fails_safely_with_unavailable_real_adapter(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    for key, value in _env_vars(tmp_path).items():
        monkeypatch.setenv(key, value)
    monkeypatch.setenv("SELLNOWW_ADAPTER", "wallapop")

    assert main(["status"]) == 7
    err = capsys.readouterr().err
    assert "MARKETPLACE_AUTHORIZATION_UNAVAILABLE" in err

    assert main(["doctor"]) == 1
    doc_out = capsys.readouterr().out
    assert "[FAIL" in doc_out


def test_doctor_checks_custom_db_parent_directory(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    env = _env_vars(tmp_path)
    (tmp_path / "data").mkdir()
    (tmp_path / "logs").mkdir()
    env["SELLNOWW_DB_PATH"] = str(tmp_path / "custom_missing_parent" / "sellnoww.sqlite3")
    for key, value in env.items():
        monkeypatch.setenv(key, value)

    assert main(["doctor"]) == 0
    doc_out = capsys.readouterr().out
    assert "custom_missing_parent" in doc_out
    assert "[WARNING" in doc_out
