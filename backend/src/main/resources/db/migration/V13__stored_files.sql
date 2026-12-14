CREATE TABLE stored_files (
 id CHAR(32) PRIMARY KEY,
 owner_id CHAR(32) NOT NULL,
 object_key VARCHAR(96) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 display_name VARCHAR(120) NOT NULL,
 size_bytes INT UNSIGNED NOT NULL,
 created_at DOUBLE NOT NULL,
 CONSTRAINT stored_files_size CHECK (size_bytes BETWEEN 1 AND 1048576),
 FOREIGN KEY (owner_id) REFERENCES users(id),
 INDEX stored_files_owner_idx (owner_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
