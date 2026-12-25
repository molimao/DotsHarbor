CREATE TABLE IF NOT EXISTS workbench_snapshots (
 owner_id TEXT PRIMARY KEY, version INTEGER NOT NULL CHECK(version>=1), generated_at TEXT NOT NULL,
 payload_json TEXT NOT NULL, digest TEXT NOT NULL, written_at TEXT NOT NULL
);
