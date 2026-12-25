CREATE TABLE IF NOT EXISTS workbench_native_history(
 owner_id TEXT NOT NULL,task_id TEXT NOT NULL,thread_id TEXT NOT NULL,version INTEGER NOT NULL CHECK(version>=1),
 observed_at TEXT NOT NULL,payload_json TEXT NOT NULL,digest TEXT NOT NULL,
 PRIMARY KEY(owner_id,task_id), UNIQUE(owner_id,thread_id),
 FOREIGN KEY(owner_id,task_id) REFERENCES workbench_native_routes(owner_id,task_id)
);
