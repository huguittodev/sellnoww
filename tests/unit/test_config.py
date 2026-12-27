"""Unit tests for configuration defaults, validation, and safe failures."""

from __future__ import annotations

from pathlib import Path

import pytest

from sellnoww.config import load_settings
from sellnoww.exceptions import ConfigurationError, MarketplaceAuthorizationUnavailableError


def test_defaults_enable_dry_run_and_mock_adapter(tmp_path: Path) -> None:
    env_file = tmp_path / "missing.env"
    settings = load_settings(env_mapping={}, env_file=env_file)
    assert settings.env == "local"
    assert settings.timezone == "Europe/Madrid"
    assert settings.adapter == "mock"
    assert settings.dry_run is True
    assert settings.resolved_db_path == settings.data_dir / "sellnoww.sqlite3"


def test_env_file_loading_and_override(tmp_path: Path) -> None:
    env_file = tmp_path / ".env"
    env_file.write_text(
        "# comment\n"
        "SELLNOWW_ENV=staging\n"
        "SELLNOWW_TIMEZONE=UTC\n"
        f"SELLNOWW_DATA_DIR={tmp_path / 'data'}\n"
        "SELLNOWW_LOG_LEVEL=debug\n"
        "SELLNOWW_DRY_RUN=true\n",
        encoding="utf-8",
    )
    settings = load_settings(env_mapping={"SELLNOWW_ENV": "development"}, env_file=env_file)
    assert settings.env == "development"
    assert settings.timezone == "UTC"
    assert settings.log_level == "DEBUG"
    assert settings.resolved_db_path == (tmp_path / "data" / "sellnoww.sqlite3").resolve()


@pytest.mark.parametrize("adapter", ["wallapop", "vinted", "ebay", "milanuncios"])
def test_unavailable_real_marketplace_adapter_fails_safely(adapter: str) -> None:
    with pytest.raises(MarketplaceAuthorizationUnavailableError):
        load_settings(env_mapping={"SELLNOWW_ADAPTER": adapter})


def test_unknown_adapter_raises_configuration_error() -> None:
    with pytest.raises(ConfigurationError):
        load_settings(env_mapping={"SELLNOWW_ADAPTER": "unknown_market"})


def test_invalid_timezone_raises_configuration_error() -> None:
    with pytest.raises(ConfigurationError):
        load_settings(env_mapping={"SELLNOWW_TIMEZONE": "Mars/Olympus_Mons"})


def test_invalid_dry_run_value_raises_configuration_error() -> None:
    with pytest.raises(ConfigurationError):
        load_settings(env_mapping={"SELLNOWW_DRY_RUN": "maybe"})


def test_path_inside_source_package_rejected() -> None:
    src_pkg = Path(__file__).resolve().parents[2] / "src" / "sellnoww" / "runtime"
    with pytest.raises(ConfigurationError):
        load_settings(env_mapping={"SELLNOWW_DATA_DIR": str(src_pkg)})


def test_db_path_pointing_to_directory_rejected(tmp_path: Path) -> None:
    with pytest.raises(ConfigurationError):
        load_settings(env_mapping={"SELLNOWW_DB_PATH": str(tmp_path)})


@pytest.mark.parametrize("env_key", ["SELLNOWW_DATA_DIR", "SELLNOWW_LOG_DIR"])
def test_runtime_dir_pointing_to_regular_file_rejected(tmp_path: Path, env_key: str) -> None:
    file_path = tmp_path / "not_a_dir"
    file_path.write_text("file", encoding="utf-8")
    with pytest.raises(ConfigurationError):
        load_settings(env_mapping={env_key: str(file_path)})
