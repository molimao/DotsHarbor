ALTER TABLE workbench_messages ADD COLUMN attachment_ids_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(attachment_ids_json) AND json_type(attachment_ids_json)='array');
--> statement-breakpoint
ALTER TABLE workbench_messages ADD COLUMN attachment_meta_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(attachment_meta_json) AND json_type(attachment_meta_json)='array');
--> statement-breakpoint
CREATE TABLE workbench_attachments(
 id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,task_id TEXT NOT NULL,client_id TEXT NOT NULL,name TEXT NOT NULL,mime TEXT NOT NULL,
 size INTEGER NOT NULL CHECK(size BETWEEN 1 AND 5242880),sha256 TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN('uploading','ready')),
 received_bytes INTEGER NOT NULL DEFAULT 0 CHECK(received_bytes BETWEEN 0 AND size),next_index INTEGER NOT NULL DEFAULT 0 CHECK(next_index>=0),created_at TEXT NOT NULL,
 UNIQUE(owner_id,task_id,client_id),UNIQUE(owner_id,task_id,id));
--> statement-breakpoint
CREATE TABLE workbench_attachment_chunks(
 owner_id TEXT NOT NULL,task_id TEXT NOT NULL,attachment_id TEXT NOT NULL,idx INTEGER NOT NULL CHECK(idx>=0),
 bytes_len INTEGER NOT NULL CHECK(bytes_len BETWEEN 1 AND 262144),sha256 TEXT NOT NULL,data BLOB NOT NULL CHECK(length(data)=bytes_len),
 PRIMARY KEY(owner_id,task_id,attachment_id,idx),FOREIGN KEY(owner_id,task_id,attachment_id) REFERENCES workbench_attachments(owner_id,task_id,id) ON DELETE CASCADE);
--> statement-breakpoint
CREATE TABLE workbench_attachment_deliveries(
 owner_id TEXT NOT NULL,task_id TEXT NOT NULL,message_id TEXT NOT NULL,attachment_id TEXT NOT NULL,
 library_file_id TEXT NOT NULL,sha256 TEXT NOT NULL,size INTEGER NOT NULL,verified_at TEXT NOT NULL,
 PRIMARY KEY(owner_id,task_id,message_id,attachment_id),
 FOREIGN KEY(message_id,owner_id,task_id) REFERENCES workbench_messages(id,owner_id,task_id),
 FOREIGN KEY(owner_id,task_id,attachment_id) REFERENCES workbench_attachments(owner_id,task_id,id)
);
