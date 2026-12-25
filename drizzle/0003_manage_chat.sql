ALTER TABLE workbench_sessions ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0,1));
--> statement-breakpoint
ALTER TABLE workbench_sessions ADD COLUMN updated_at TEXT;
--> statement-breakpoint
ALTER TABLE workbench_messages ADD COLUMN cancelled_at TEXT;
