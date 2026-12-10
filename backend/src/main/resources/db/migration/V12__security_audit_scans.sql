CREATE TABLE security_audit_scans (
 scan_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 domain VARCHAR(253) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 checked_at_ms BIGINT UNSIGNED NULL,
 received_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
 uploader_id CHAR(32) NOT NULL,
 findings JSON NOT NULL,
 INDEX security_audit_domain_time_idx (domain, checked_at_ms),
 FOREIGN KEY (uploader_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
