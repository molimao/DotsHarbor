CREATE TABLE IF NOT EXISTS workbench_usage_windows (owner_id TEXT PRIMARY KEY, observed_at TEXT NOT NULL, plan TEXT NOT NULL, windows_json TEXT NOT NULL, credits_remaining REAL);
