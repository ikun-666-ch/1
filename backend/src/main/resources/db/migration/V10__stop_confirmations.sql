CREATE TABLE delivery_stop_confirmations (
    order_id CHAR(32) NOT NULL,
    kind ENUM('pickup','delivery') NOT NULL,
    courier_id CHAR(32) NOT NULL,
    order_version INT NOT NULL,
    ready_at DOUBLE NOT NULL,
    expires_at DOUBLE NOT NULL,
    PRIMARY KEY (order_id, kind),
    INDEX (expires_at),
    FOREIGN KEY (order_id) REFERENCES delivery_orders(id),
    FOREIGN KEY (courier_id) REFERENCES users(id)
) ENGINE=InnoDB;
