ALTER TABLE users
    ADD COLUMN phone CHAR(11) CHARACTER SET ascii COLLATE ascii_bin NULL UNIQUE,
    ADD COLUMN phone_verified_at BIGINT NULL;

CREATE TABLE phone_sms_limits (
    id INT PRIMARY KEY
) ENGINE=InnoDB;
INSERT INTO phone_sms_limits(id) VALUES(1);

CREATE TABLE phone_verifications (
    id CHAR(32) PRIMARY KEY,
    user_id CHAR(32) NOT NULL,
    phone CHAR(11) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    code_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    sent BOOLEAN NOT NULL DEFAULT FALSE,
    consumed BOOLEAN NOT NULL DEFAULT FALSE,
    failed_attempts INT NOT NULL DEFAULT 0,
    created_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL,
    INDEX phone_sms_user (user_id, created_at),
    INDEX phone_sms_number (phone, created_at),
    INDEX phone_sms_time (created_at),
    FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

ALTER TABLE wallet_ledger MODIFY kind
    ENUM('signup_gift','recharge','order_charge','order_refund','rider_earnings','withdrawal_hold','withdrawal_release','withdrawal_paid','platform_commission') NOT NULL;
