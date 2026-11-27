ALTER TABLE phone_verifications
    ADD COLUMN purpose ENUM('binding','login') NOT NULL DEFAULT 'binding';

CREATE TABLE phone_slider_challenges (
    id CHAR(32) PRIMARY KEY,
    context_hash CHAR(64) NOT NULL,
    position INT NOT NULL,
    expires_at BIGINT NOT NULL,
    INDEX phone_slider_expiry (expires_at)
) ENGINE=InnoDB;
