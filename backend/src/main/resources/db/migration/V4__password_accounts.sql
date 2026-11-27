ALTER TABLE users
    MODIFY role ENUM('user','admin','courier') NOT NULL DEFAULT 'user',
    ADD COLUMN username VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
    ADD COLUMN password_hash VARCHAR(97) CHARACTER SET ascii COLLATE ascii_bin NULL,
    ADD CONSTRAINT users_password_credentials_pair CHECK ((username IS NULL) = (password_hash IS NULL));
