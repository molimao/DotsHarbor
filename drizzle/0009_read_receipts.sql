CREATE TABLE IF NOT EXISTS workbench_reply_sequence(
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 owner_id TEXT NOT NULL,task_id TEXT NOT NULL,message_id TEXT NOT NULL UNIQUE,
 UNIQUE(seq,owner_id,task_id),
 FOREIGN KEY(message_id,owner_id,task_id) REFERENCES workbench_messages(id,owner_id,task_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS workbench_reply_sequence_owner_task ON workbench_reply_sequence(owner_id,task_id,seq);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS workbench_reply_sequence_insert AFTER INSERT ON workbench_messages
 WHEN NEW.role='assistant' AND substr(NEW.task_id,1,9)<>'schedule_'
 BEGIN INSERT INTO workbench_reply_sequence(owner_id,task_id,message_id) VALUES(NEW.owner_id,NEW.task_id,NEW.id); END;
--> statement-breakpoint
INSERT OR IGNORE INTO workbench_reply_sequence(owner_id,task_id,message_id)
 SELECT owner_id,task_id,id FROM workbench_messages WHERE role='assistant' AND substr(task_id,1,9)<>'schedule_' ORDER BY rowid;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS workbench_read_receipts(
 owner_id TEXT NOT NULL,task_id TEXT NOT NULL,read_seq INTEGER NOT NULL CHECK(read_seq>0),read_at TEXT NOT NULL,
 PRIMARY KEY(owner_id,task_id),
 FOREIGN KEY(read_seq,owner_id,task_id) REFERENCES workbench_reply_sequence(seq,owner_id,task_id)
);
