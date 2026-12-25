CREATE TABLE IF NOT EXISTS workbench_schedule_meta(
 owner_id TEXT NOT NULL,automation_id TEXT NOT NULL,payload_json TEXT NOT NULL,updated_at TEXT NOT NULL,
 PRIMARY KEY(owner_id,automation_id)
);
