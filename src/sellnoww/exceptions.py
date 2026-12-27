"""Typed exception hierarchy and CLI exit codes for Sellnoww."""

from __future__ import annotations


class SellnowwError(Exception):
    """Base exception for all expected Sellnoww application failures."""

    error_code: str = "SELLNOWW_ERROR"
    exit_code: int = 1

    def __init__(self, message: str, *, error_code: str | None = None) -> None:
        super().__init__(message)
        if error_code is not None:
            self.error_code = error_code


class ConfigurationError(SellnowwError):
    """Raised when application configuration is missing or invalid."""

    error_code = "CONFIGURATION_ERROR"
    exit_code = 2


class FilesystemError(SellnowwError):
    """Raised when runtime directories or files cannot be created or accessed."""

    error_code = "FILESYSTEM_ERROR"
    exit_code = 3


class DatabaseError(SellnowwError):
    """Raised on SQLite operational or transactional errors."""

    error_code = "DATABASE_ERROR"
    exit_code = 4


class DatabaseInitializationError(DatabaseError):
    """Raised when database schema initialization or migration fails."""

    error_code = "DATABASE_INIT_ERROR"
    exit_code = 4


class DomainValidationError(SellnowwError):
    """Raised when domain invariants or state transitions are violated."""

    error_code = "DOMAIN_VALIDATION_ERROR"
    exit_code = 5


class UnsupportedMarketplaceCapabilityError(SellnowwError):
    """Raised when an adapter does not support a requested capability."""

    error_code = "UNSUPPORTED_MARKETPLACE_CAPABILITY"
    exit_code = 6


class MarketplaceAuthorizationUnavailableError(SellnowwError):
    """Raised when a real marketplace adapter or authorization is unavailable."""

    error_code = "MARKETPLACE_AUTHORIZATION_UNAVAILABLE"
    exit_code = 7
