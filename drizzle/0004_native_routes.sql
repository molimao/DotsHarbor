CREATE TABLE IF NOT EXISTS workbench_native_routes(
 owner_id TEXT NOT NULL,task_id TEXT NOT NULL,thread_id TEXT NOT NULL,verified_at TEXT NOT NULL,
 PRIMARY KEY(owner_id,task_id),UNIQUE(owner_id,thread_id)
);
