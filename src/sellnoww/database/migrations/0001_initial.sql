-- Sellnoww Phase 1.0 initial SQLite schema
-- Ownership boundary: account_id (no credentials, cookies, or auth tokens stored)

CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    marketplace TEXT NOT NULL,
    display_name TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    is_simulated INTEGER NOT NULL DEFAULT 0 CHECK (is_simulated IN (0, 1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_accounts_marketplace ON accounts (marketplace);
CREATE INDEX IF NOT EXISTS idx_accounts_is_simulated ON accounts (is_simulated);

CREATE TABLE IF NOT EXISTS listings (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    marketplace_listing_id TEXT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    price_amount_minor INTEGER NOT NULL CHECK (price_amount_minor >= 0),
    currency TEXT NOT NULL CHECK (length(currency) = 3),
    category_ref TEXT,
    condition TEXT NOT NULL DEFAULT 'unknown'
        CHECK (condition IN ('new', 'like_new', 'good', 'fair', 'parts_or_repair', 'unknown')),
    marketplace_attributes_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'active', 'inactive', 'sold', 'archived')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (account_id) REFERENCES accounts (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_listings_account_id ON listings (account_id);
CREATE INDEX IF NOT EXISTS idx_listings_account_status ON listings (account_id, status);

CREATE TABLE IF NOT EXISTS listing_photos (
    id TEXT PRIMARY KEY,
    listing_id TEXT NOT NULL,
    relative_path TEXT NOT NULL,
    sort_order INTEGER NOT NULL CHECK (sort_order >= 0),
    sha256 TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (listing_id, sort_order),
    FOREIGN KEY (listing_id) REFERENCES listings (id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_listing_photos_listing_id ON listing_photos (listing_id);

CREATE TABLE IF NOT EXISTS executions (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    listing_id TEXT,
    operation_type TEXT NOT NULL
        CHECK (operation_type IN (
            'check_connection',
            'retrieve_listings',
            'create_listing',
            'update_listing',
            'delete_listing',
            'renew_listing',
            'dry_run'
        )),
    status TEXT NOT NULL
        CHECK (status IN ('pending', 'running', 'succeeded', 'simulated', 'failed', 'cancelled')),
    is_simulated INTEGER NOT NULL DEFAULT 0 CHECK (is_simulated IN (0, 1)),
    started_at TEXT NOT NULL,
    finished_at TEXT,
    error_code TEXT,
    result_summary TEXT,
    CHECK (NOT (status = 'simulated' AND is_simulated = 0)),
    CHECK (NOT (is_simulated = 1 AND status = 'succeeded')),
    FOREIGN KEY (account_id) REFERENCES accounts (id) ON DELETE CASCADE,
    FOREIGN KEY (listing_id) REFERENCES listings (id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_executions_account_id ON executions (account_id);
CREATE INDEX IF NOT EXISTS idx_executions_status ON executions (status);
CREATE INDEX IF NOT EXISTS idx_executions_is_simulated ON executions (is_simulated);
