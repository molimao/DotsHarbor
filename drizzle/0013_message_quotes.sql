ALTER TABLE workbench_messages ADD COLUMN quoted_message_id TEXT CHECK(quoted_message_id IS NULL OR role='user');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS wb_message_quotes ON workbench_messages(owner_id,task_id,quoted_message_id);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS wb_quote_insert BEFORE INSERT ON workbench_messages WHEN NEW.quoted_message_id IS NOT NULL AND (NEW.id=NEW.quoted_message_id OR NOT EXISTS(SELECT 1 FROM workbench_messages q WHERE q.owner_id=NEW.owner_id AND q.task_id=NEW.task_id AND q.id=NEW.quoted_message_id AND q.cancelled_at IS NULL AND q.status IN ('completed','failed','needs_attention') AND q.role IN ('user','assistant'))) BEGIN SELECT RAISE(ABORT,'invalid quote target'); END;
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS wb_quote_immutable BEFORE UPDATE OF quoted_message_id ON workbench_messages WHEN OLD.quoted_message_id IS NOT NEW.quoted_message_id BEGIN SELECT RAISE(ABORT,'immutable quote'); END;
