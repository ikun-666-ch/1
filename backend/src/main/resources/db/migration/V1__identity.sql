CREATE TABLE users (
 id CHAR(32) PRIMARY KEY,
 openid VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 display_name VARCHAR(50) NOT NULL,
 role ENUM('user','admin') NOT NULL DEFAULT 'user',
 disabled BOOLEAN NOT NULL DEFAULT FALSE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE login_sessions (
 token_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
 user_id CHAR(32) NOT NULL,
 expires_at DOUBLE NOT NULL,
 INDEX sessions_user_idx(user_id),
 FOREIGN KEY(user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE courier_applications (
 id CHAR(32) PRIMARY KEY,
 user_id CHAR(32) NOT NULL UNIQUE,
 student_id VARCHAR(14) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
 full_name VARCHAR(50) NOT NULL,
 college VARCHAR(80) NOT NULL,
 evidence_type VARCHAR(32) NOT NULL,
 evidence_reference VARCHAR(200) NOT NULL,
 status ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
 version INT NOT NULL DEFAULT 1,
 rejection_reason TEXT NOT NULL,
 submitted_at DOUBLE NOT NULL,
 reviewed_at DOUBLE NULL,
 reviewer_id CHAR(32) NULL,
 CONSTRAINT app_student_ascii14 CHECK (CHAR_LENGTH(student_id)=14 AND REGEXP_LIKE(student_id,'^[0-9]{14}$','c')),
 FOREIGN KEY(user_id) REFERENCES users(id),
 FOREIGN KEY(reviewer_id) REFERENCES users(id),
 INDEX app_status_time_idx(status,submitted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE student_identities (
 user_id CHAR(32) PRIMARY KEY,
 student_id VARCHAR(14) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
 application_id CHAR(32) NOT NULL UNIQUE,
 verified_by CHAR(32) NOT NULL,
 verified_at DOUBLE NOT NULL,
 method VARCHAR(32) NOT NULL DEFAULT 'manual_review',
 CONSTRAINT verified_student_ascii14 CHECK (CHAR_LENGTH(student_id)=14 AND REGEXP_LIKE(student_id,'^[0-9]{14}$','c')),
 FOREIGN KEY(user_id) REFERENCES users(id),
 FOREIGN KEY(application_id) REFERENCES courier_applications(id),
 FOREIGN KEY(verified_by) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE identity_audits (
 id CHAR(32) PRIMARY KEY,
 application_id CHAR(32) NOT NULL,
 reviewer_id CHAR(32) NOT NULL,
 decision ENUM('approved','rejected') NOT NULL,
 reason TEXT NOT NULL,
 campus_student_verified BOOLEAN NOT NULL,
 occurred_at DOUBLE NOT NULL,
 application_version INT NOT NULL,
 FOREIGN KEY(application_id) REFERENCES courier_applications(id),
 FOREIGN KEY(reviewer_id) REFERENCES users(id),
 INDEX audit_application_idx(application_id,occurred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE TABLE cache_revisions (id INT PRIMARY KEY, revision BIGINT NOT NULL);
INSERT INTO cache_revisions VALUES (1,0);
