# Sellnoww

Lightweight marketplace listing management and automation engine (Python 3.12+, SQLite, CLI-first).

> **Important Current Limitations (Phase 1.0)**
>
> - **Phase 1.0 does NOT implement real Wallapop integration.**
> - **Real marketplace operations remain blocked** pending an authorized integration (see `research/phase-0.1/` through `research/phase-0.3/`).
> - **Mock execution is NOT proof of real marketplace functionality.** Only the deterministic in-memory `mock` adapter is executable in Phase 1.0, and `dry-run` is enabled by default.
> - **Google Cloud infrastructure (`sellnoww-server`) exists, but its final billing status has NOT been verified.** Do not assume zero-cost cloud billing without checking GCP directly.

## Technical Stack

- Python `>=3.12`
- Standard library `sqlite3` (WAL mode, foreign keys, versioned SQL migrations)
- `pydantic` (`>=2.10,<3.0`) for validated settings and domain models
- Standard library `argparse`, `logging` (rotating files + secret redaction), `pathlib`, `zoneinfo`
- Development: `pytest`, `ruff`

No web framework, Redis, Celery, Docker, Supabase, browser automation, or frontend is included.

## Project Structure

```text
sellnoww/
├── src/sellnoww/
│   ├── __init__.py
│   ├── __main__.py
│   ├── cli.py
│   ├── config.py
│   ├── exceptions.py
│   ├── domain/
│   │   ├── account.py
│   │   ├── listing.py
│   │   └── execution.py
│   ├── database/
│   │   ├── connection.py
│   │   ├── migrator.py
│   │   └── migrations/0001_initial.sql
│   ├── marketplaces/
│   │   ├── base.py
│   │   └── mock.py
│   └── infrastructure/
│       ├── filesystem.py
│       └── logging.py
├── tests/
│   ├── conftest.py
│   ├── unit/
│   └── integration/
├── research/
│   ├── phase-0.1/
│   ├── phase-0.2/
│   ├── phase-0.3/
│   └── phase-1.0/
├── pyproject.toml
├── requirements-lock.txt
├── requirements-dev-lock.txt
├── .env.example
├── .gitignore
└── README.md
```

Runtime data (`var/data/sellnoww.sqlite3`), logs (`var/logs/sellnoww.log`), photos, virtual environments, and `.env` files are stored outside `src/sellnoww/` and excluded from Git.

## Local Installation

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements-dev-lock.txt
python -m pip install --no-deps -e .
```

## Environment Configuration

Copy `.env.example` to `.env` if you need local overrides (never commit `.env`):

```bash
cp .env.example .env
```

All variables use the `SELLNOWW_` prefix:

- `SELLNOWW_ENV` (`local` | `development` | `staging` | `production`, default `local`)
- `SELLNOWW_TIMEZONE` (IANA timezone, default `Europe/Madrid`)
- `SELLNOWW_DATA_DIR` (default `./var/data`)
- `SELLNOWW_DB_PATH` (optional; defaults to `<SELLNOWW_DATA_DIR>/sellnoww.sqlite3`)
- `SELLNOWW_LOG_DIR` (default `./var/logs`)
- `SELLNOWW_LOG_LEVEL` (`DEBUG` | `INFO` | `WARNING` | `ERROR` | `CRITICAL`, default `INFO`)
- `SELLNOWW_LOG_MAX_BYTES` (default `1048576`)
- `SELLNOWW_LOG_BACKUP_COUNT` (default `5`)
- `SELLNOWW_ADAPTER` (Phase 1.0 supports **only** `mock`; real marketplaces fail safely)
- `SELLNOWW_DRY_RUN` (default `true`)

## Database Initialization & CLI Usage

```bash
python -m sellnoww --help
python -m sellnoww --version
python -m sellnoww init
python -m sellnoww doctor
python -m sellnoww status
python -m sellnoww dry-run
```

`init` is idempotent and tracks applied SQL migrations in `schema_migrations` with SHA-256 checksums.

## Running Tests & Quality Checks

```bash
pytest -v
ruff check src tests
ruff format --check src tests
```

## Future Debian 13 Deployment Approach (Do Not Run During Phase 1.0)

Target host: `sellnoww-server` (Debian GNU/Linux 13, ~1 GB RAM, ~10 GB disk). Verify server configuration (Python, Git, SQLite, Cron, 1 GB swap, `Europe/Madrid` timezone, architecture, and GCP billing status) before deploying.

```bash
# Example Debian 13 package setup (for future approved deployment only)
sudo apt-get update
sudo apt-get install -y python3 python3-venv python3-pip git sqlite3 cron tzdata

git clone <REPO_URL> sellnoww
cd sellnoww
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements-lock.txt
python -m pip install --no-deps -e .
python -m sellnoww init
python -m sellnoww doctor
```

Cron scheduling, real marketplace integration, and production deployment are intentionally **not** configured in Phase 1.0.
