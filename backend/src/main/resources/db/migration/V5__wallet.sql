CREATE TABLE wallet_balances (
    user_id CHAR(32) PRIMARY KEY,
    recharge_cents BIGINT NOT NULL DEFAULT 0 CHECK (recharge_cents >= 0),
    gift_cents BIGINT NOT NULL DEFAULT 0 CHECK (gift_cents >= 0),
    earnings_cents BIGINT NOT NULL DEFAULT 0 CHECK (earnings_cents >= 0),
    FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;
CREATE TABLE wallet_settings (
    id INT PRIMARY KEY CHECK (id = 1),
    recharge_qr MEDIUMTEXT
) ENGINE=InnoDB;
INSERT INTO wallet_settings(id) VALUES (1);
CREATE TABLE wallet_requests (
    id CHAR(32) PRIMARY KEY,
    user_id CHAR(32) NOT NULL,
    kind ENUM('recharge','withdrawal') NOT NULL,
    status ENUM('pending','processing','completed','rejected') NOT NULL DEFAULT 'pending',
    amount_cents BIGINT NOT NULL CHECK (amount_cents > 0),
    request_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    request_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    payment_reference VARCHAR(120) NULL,
    payout_qr MEDIUMTEXT NULL,
    bank_reference VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
    handled_by CHAR(32) NULL,
    note VARCHAR(240) NULL,
    requested_at DOUBLE NOT NULL,
    updated_at DOUBLE NOT NULL,
    UNIQUE (user_id, kind, request_key),
    UNIQUE (kind, bank_reference),
    INDEX (status, requested_at),
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (handled_by) REFERENCES users(id)
) ENGINE=InnoDB;
CREATE TABLE wallet_ledger (
    id CHAR(32) PRIMARY KEY,
    user_id CHAR(32) NOT NULL,
    kind ENUM('signup_gift','recharge','order_charge','order_refund','rider_earnings','withdrawal_hold','withdrawal_release','withdrawal_paid') NOT NULL,
    ref_id CHAR(32) NOT NULL,
    recharge_delta BIGINT NOT NULL DEFAULT 0,
    gift_delta BIGINT NOT NULL DEFAULT 0,
    earnings_delta BIGINT NOT NULL DEFAULT 0,
    occurred_at DOUBLE NOT NULL,
    UNIQUE (kind, ref_id),
    INDEX (user_id, occurred_at),
    FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;
CREATE TABLE wallet_order_charges (
    order_id CHAR(32) PRIMARY KEY,
    recharge_cents BIGINT NOT NULL CHECK (recharge_cents >= 0),
    gift_cents BIGINT NOT NULL CHECK (gift_cents >= 0),
    FOREIGN KEY (order_id) REFERENCES delivery_orders(id)
) ENGINE=InnoDB;
