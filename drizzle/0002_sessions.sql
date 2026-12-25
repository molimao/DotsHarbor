CREATE TABLE IF NOT EXISTS workbench_sessions(
 owner_id TEXT NOT NULL,id TEXT NOT NULL,client_id TEXT NOT NULL,title TEXT NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(owner_id,id), UNIQUE(owner_id,client_id)
);
