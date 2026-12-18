ALTER TABLE stored_files
  ADD COLUMN content_type VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'application/octet-stream',
  ADD COLUMN category VARCHAR(32) NOT NULL DEFAULT 'attachment',
  ADD CONSTRAINT stored_files_category CHECK (category IN ('avatar', 'attachment', 'delivery_photo', 'certificate'));

CREATE INDEX stored_files_category_idx ON stored_files(owner_id, category, created_at);
