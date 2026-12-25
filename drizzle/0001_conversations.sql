CREATE TABLE IF NOT EXISTS workbench_messages (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, task_id TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('user','assistant')),
 client_id TEXT NOT NULL, text TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('queued','processing','completed','needs_attention','failed')),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL, reply_to TEXT,
 lease_token TEXT, lease_until TEXT, attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0),
 UNIQUE(owner_id,task_id,client_id), UNIQUE(id,owner_id,task_id), UNIQUE(owner_id,task_id,reply_to),
 FOREIGN KEY(reply_to,owner_id,task_id) REFERENCES workbench_messages(id,owner_id,task_id),
 CHECK((role='user' AND reply_to IS NULL) OR (role='assistant' AND reply_to IS NOT NULL AND status IN('completed','needs_attention','failed'))),
 CHECK((status='processing' AND role='user' AND lease_token IS NOT NULL AND lease_until IS NOT NULL) OR (status<>'processing' AND lease_token IS NULL AND lease_until IS NULL))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS workbench_messages_by_task ON workbench_messages(owner_id,task_id,created_at,id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS workbench_messages_queue ON workbench_messages(owner_id,role,status,lease_until,created_at);
