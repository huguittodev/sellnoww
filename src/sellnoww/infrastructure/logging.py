"""Centralized logging with rotating files, execution IDs, and secret redaction."""

from __future__ import annotations

import logging
import os
import re
from logging.handlers import RotatingFileHandler
from pathlib import Path

from sellnoww.config import Settings
from sellnoww.exceptions import FilesystemError

_REDACTED = "[REDACTED]"
_SECRET_KV_PATTERN = re.compile(
    r"(?i)\b(password|passwd|pwd|token|access_token|refresh_token|cookie|set-cookie|"
    r"secret|client_secret|api_key|apikey|authorization)\b\s*([:=])\s*"
    r"(\"[^\"]*\"|'[^']*'|[^\s,;}\]]+)"
)
_DESCRIPTION_PATTERN = re.compile(r"(?i)\b(description)\b\s*([:=])\s*.*$")
_BEARER_PATTERN = re.compile(r"(?i)\b(bearer)\s+[A-Za-z0-9\-._~+/]+=*")
_LOG_FORMAT = "%(asctime)s | %(levelname)-8s | exec=%(execution_id)s | %(name)s | %(message)s"
_DATE_FORMAT = "%Y-%m-%dT%H:%M:%SZ"


def sanitize_message(message: str) -> str:
    """Redact potential credentials, tokens, cookies, and full listing descriptions."""
    redacted = _BEARER_PATTERN.sub(rf"\1 {_REDACTED}", message)
    redacted = _SECRET_KV_PATTERN.sub(rf"\1\2{_REDACTED}", redacted)
    redacted = _DESCRIPTION_PATTERN.sub(rf"\1\2{_REDACTED}", redacted)
    return redacted


class SanitizingFilter(logging.Filter):
    """Logging filter that strips secrets and sensitive fields before emitting."""

    def filter(self, record: logging.LogRecord) -> bool:
        rendered = record.getMessage()
        sanitized = sanitize_message(rendered)
        if sanitized != rendered:
            record.msg = sanitized
            record.args = ()
        return True


class ExecutionContextFilter(logging.Filter):
    """Ensures every log record carries an `execution_id` attribute."""

    def filter(self, record: logging.LogRecord) -> bool:
        if not hasattr(record, "execution_id") or not record.execution_id:
            record.execution_id = "-"
        return True


def _build_formatter() -> logging.Formatter:
    import time

    formatter = logging.Formatter(fmt=_LOG_FORMAT, datefmt=_DATE_FORMAT)
    formatter.converter = time.gmtime
    return formatter


def configure_logging(
    settings: Settings,
    *,
    enable_file_logging: bool = True,
    logger_name: str = "sellnoww",
) -> logging.Logger:
    """Configure console and rotating file logging without duplicating handlers."""
    logger = logging.getLogger(logger_name)
    logger.setLevel(getattr(logging, settings.log_level))
    logger.propagate = False

    for existing in list(logger.handlers):
        existing.close()
        logger.removeHandler(existing)

    formatter = _build_formatter()
    exec_filter = ExecutionContextFilter()
    sanitize_filter = SanitizingFilter()

    console_handler = logging.StreamHandler()
    console_handler.setLevel(getattr(logging, settings.log_level))
    console_handler.setFormatter(formatter)
    console_handler.addFilter(exec_filter)
    console_handler.addFilter(sanitize_filter)
    logger.addHandler(console_handler)

    if enable_file_logging:
        log_file: Path = settings.log_dir / "sellnoww.log"
        try:
            settings.log_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
            if os.name == "posix":
                os.chmod(settings.log_dir, 0o700)
            file_handler = RotatingFileHandler(
                filename=log_file,
                maxBytes=settings.log_max_bytes,
                backupCount=settings.log_backup_count,
                encoding="utf-8",
            )
            if os.name == "posix" and log_file.exists():
                os.chmod(log_file, 0o600)
        except OSError as exc:
            raise FilesystemError(f"Failed to configure log file {log_file}: {exc}") from exc
        file_handler.setLevel(getattr(logging, settings.log_level))
        file_handler.setFormatter(formatter)
        file_handler.addFilter(exec_filter)
        file_handler.addFilter(sanitize_filter)
        logger.addHandler(file_handler)

    return logger
