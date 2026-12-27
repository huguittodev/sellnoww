"""Unit tests for log sanitization and rotating file logging."""

from __future__ import annotations

import logging
from pathlib import Path

from sellnoww.config import Settings
from sellnoww.infrastructure.logging import configure_logging, sanitize_message


def test_sanitize_message_redacts_secrets_and_descriptions() -> None:
    raw = (
        "password=supersecret token=abc123 authorization: Bearer eyJhbGciOiJIUzI1NiJ9 "
        'cookie="sid=xyz" description="full private listing text"'
    )
    cleaned = sanitize_message(raw)
    assert "supersecret" not in cleaned
    assert "abc123" not in cleaned
    assert "eyJhbGciOiJIUzI1NiJ9" not in cleaned
    assert "sid=xyz" not in cleaned
    assert "full private listing text" not in cleaned
    assert "[REDACTED]" in cleaned

    unquoted = "listing failed description=Vintage road bike barely used in Madrid"
    cleaned_unquoted = sanitize_message(unquoted)
    assert "Vintage" not in cleaned_unquoted
    assert "Madrid" not in cleaned_unquoted
    assert cleaned_unquoted.endswith("description=[REDACTED]")


def test_configure_logging_writes_rotating_file_with_execution_id(temp_settings: Settings) -> None:
    logger_name = "sellnoww.test.logging"
    logger = configure_logging(temp_settings, enable_file_logging=True, logger_name=logger_name)
    logger.info(
        "Attempting login password=my-secret-pass",
        extra={"execution_id": "exec-42"},
    )
    for handler in logger.handlers:
        handler.flush()

    log_file: Path = temp_settings.log_dir / "sellnoww.log"
    assert log_file.is_file()
    import os
    import stat

    if os.name == "posix":
        assert stat.S_IMODE(log_file.stat().st_mode) == 0o600
    content = log_file.read_text(encoding="utf-8")
    assert "exec=exec-42" in content
    assert "my-secret-pass" not in content
    assert "[REDACTED]" in content

    # Calling configure_logging again must not duplicate handlers
    logger2 = configure_logging(temp_settings, enable_file_logging=True, logger_name=logger_name)
    assert len(logger2.handlers) == 2
    for handler in list(logger2.handlers):
        handler.close()
        logger2.removeHandler(handler)
    assert logging.getLogger(logger_name).handlers == []
