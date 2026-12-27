"""Centralized, validated application configuration using Pydantic and stdlib."""

from __future__ import annotations

import os
from collections.abc import Mapping
from pathlib import Path
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from sellnoww.exceptions import ConfigurationError, MarketplaceAuthorizationUnavailableError

AppEnv = Literal["local", "development", "staging", "production"]
LogLevel = Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"]

UNAVAILABLE_REAL_ADAPTERS: frozenset[str] = frozenset({"wallapop", "vinted", "ebay", "milanuncios"})
ALLOWED_ADAPTERS: frozenset[str] = frozenset({"mock"})

_SOURCE_PACKAGE_ROOT = Path(__file__).resolve().parent


def _parse_bool(value: object) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in {"1", "true", "yes", "on"}:
            return True
        if normalized in {"0", "false", "no", "off"}:
            return False
    raise ValueError("Expected a boolean value (true/false, 1/0, yes/no, on/off).")


def _validate_safe_path(raw: str | Path, field_name: str) -> Path:
    text = str(raw).strip()
    if not text:
        raise ValueError(f"{field_name} must not be empty.")
    if "\x00" in text:
        raise ValueError(f"{field_name} contains an invalid NUL byte.")
    path = Path(text).expanduser().resolve(strict=False)
    if path == _SOURCE_PACKAGE_ROOT or _SOURCE_PACKAGE_ROOT in path.parents:
        raise ValueError(f"{field_name} must be stored outside the source package.")
    if path.parent.exists() and not path.parent.is_dir():
        raise ValueError(f"Parent path for {field_name} is not a directory: {path.parent}")
    return path


def parse_env_file(env_file: Path) -> dict[str, str]:
    """Parse a minimal KEY=VALUE .env file without external dependencies."""
    if not env_file.is_file():
        return {}
    parsed: dict[str, str] = {}
    for line in env_file.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if stripped.startswith("export "):
            stripped = stripped[7:].strip()
        if "=" not in stripped:
            raise ConfigurationError(f"Invalid line in environment file {env_file}: missing '='.")
        key, value = stripped.split("=", 1)
        key = key.strip()
        value = value.strip()
        if not key:
            raise ConfigurationError(f"Invalid empty key in environment file {env_file}.")
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
            value = value[1:-1]
        parsed[key] = value
    return parsed


class Settings(BaseModel):
    """Immutable, validated Sellnoww runtime settings."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    env: AppEnv = "local"
    timezone: str = "Europe/Madrid"
    data_dir: Path = Field(default_factory=lambda: Path("./var/data").resolve(strict=False))
    db_path: Path | None = None
    log_dir: Path = Field(default_factory=lambda: Path("./var/logs").resolve(strict=False))
    log_level: LogLevel = "INFO"
    log_max_bytes: int = Field(default=1_048_576, ge=4_096, le=50_000_000)
    log_backup_count: int = Field(default=5, ge=1, le=30)
    adapter: str = "mock"
    dry_run: bool = True

    @field_validator("env", mode="before")
    @classmethod
    def _normalize_env(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("env must be a string.")
        return value.strip().lower()

    @field_validator("timezone")
    @classmethod
    def _validate_timezone(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("timezone must not be empty.")
        try:
            ZoneInfo(cleaned)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError(f"Unknown IANA timezone: {cleaned}") from exc
        return cleaned

    @field_validator("data_dir", mode="before")
    @classmethod
    def _validate_data_dir(cls, value: object) -> Path:
        if not isinstance(value, (str, Path)):
            raise ValueError("data_dir must be a filesystem path.")
        path = _validate_safe_path(value, "data_dir")
        if path.exists() and not path.is_dir():
            raise ValueError(f"data_dir points to a file instead of a directory: {path}")
        return path

    @field_validator("log_dir", mode="before")
    @classmethod
    def _validate_log_dir(cls, value: object) -> Path:
        if not isinstance(value, (str, Path)):
            raise ValueError("log_dir must be a filesystem path.")
        path = _validate_safe_path(value, "log_dir")
        if path.exists() and not path.is_dir():
            raise ValueError(f"log_dir points to a file instead of a directory: {path}")
        return path

    @field_validator("db_path", mode="before")
    @classmethod
    def _validate_db_path(cls, value: object) -> Path | None:
        if value is None or (isinstance(value, str) and not value.strip()):
            return None
        if not isinstance(value, (str, Path)):
            raise ValueError("db_path must be a filesystem path.")
        path = _validate_safe_path(value, "db_path")
        if path.exists() and path.is_dir():
            raise ValueError(f"db_path points to a directory instead of a file: {path}")
        return path

    @field_validator("log_level", mode="before")
    @classmethod
    def _normalize_log_level(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("log_level must be a string.")
        return value.strip().upper()

    @field_validator("adapter", mode="before")
    @classmethod
    def _normalize_adapter(cls, value: object) -> str:
        if not isinstance(value, str):
            raise ValueError("adapter must be a string.")
        normalized = value.strip().lower()
        if not normalized:
            raise ValueError("adapter must not be empty.")
        return normalized

    @field_validator("dry_run", mode="before")
    @classmethod
    def _validate_dry_run(cls, value: object) -> bool:
        return _parse_bool(value)

    @model_validator(mode="after")
    def _finalize(self) -> Settings:
        if self.adapter in UNAVAILABLE_REAL_ADAPTERS:
            raise MarketplaceAuthorizationUnavailableError(
                f"Marketplace adapter '{self.adapter}' is unavailable in Phase 1.0: "
                "authorized integration is not verified/implemented. Use 'mock'."
            )
        if self.adapter not in ALLOWED_ADAPTERS:
            raise ConfigurationError(
                f"Unsupported adapter '{self.adapter}'. "
                f"Allowed adapters in Phase 1.0: {sorted(ALLOWED_ADAPTERS)}."
            )
        resolved_db = self.db_path or (self.data_dir / "sellnoww.sqlite3")
        if resolved_db.exists() and resolved_db.is_dir():
            raise ConfigurationError(
                f"Database path points to a directory instead of a file: {resolved_db}"
            )
        if self.db_path is None:
            object.__setattr__(self, "db_path", resolved_db)
        return self

    @property
    def resolved_db_path(self) -> Path:
        """Return the concrete SQLite database file path."""
        assert self.db_path is not None
        return self.db_path

    @property
    def zoneinfo(self) -> ZoneInfo:
        """Return the validated ZoneInfo instance."""
        return ZoneInfo(self.timezone)


_ENV_KEY_MAP: dict[str, str] = {
    "SELLNOWW_ENV": "env",
    "SELLNOWW_TIMEZONE": "timezone",
    "SELLNOWW_DATA_DIR": "data_dir",
    "SELLNOWW_DB_PATH": "db_path",
    "SELLNOWW_LOG_DIR": "log_dir",
    "SELLNOWW_LOG_LEVEL": "log_level",
    "SELLNOWW_LOG_MAX_BYTES": "log_max_bytes",
    "SELLNOWW_LOG_BACKUP_COUNT": "log_backup_count",
    "SELLNOWW_ADAPTER": "adapter",
    "SELLNOWW_DRY_RUN": "dry_run",
}


def load_settings(
    env_mapping: Mapping[str, str] | None = None,
    *,
    env_file: Path | None = None,
) -> Settings:
    """Load and validate Sellnoww settings from environment variables and optional .env file."""
    combined: dict[str, str] = {}
    if env_mapping is None:
        candidate_env_file = env_file if env_file is not None else Path(".env")
        combined.update(parse_env_file(candidate_env_file))
        combined.update(os.environ)
    else:
        if env_file is not None:
            combined.update(parse_env_file(env_file))
        combined.update(env_mapping)

    raw_values: dict[str, object] = {}
    for env_key, field_name in _ENV_KEY_MAP.items():
        if env_key in combined:
            raw_values[field_name] = combined[env_key]

    try:
        return Settings.model_validate(raw_values)
    except ValidationError as exc:
        # Pydantic may wrap custom SellnowwError subclasses inside ValueError or surface directly.
        errors = exc.errors()
        messages: list[str] = []
        for err in errors:
            loc = ".".join(str(part) for part in err.get("loc", ())) or "config"
            messages.append(f"{loc}: {err.get('msg', 'invalid value')}")
        raise ConfigurationError("Invalid configuration — " + "; ".join(messages)) from exc
