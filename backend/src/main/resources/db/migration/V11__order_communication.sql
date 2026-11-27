CREATE TABLE order_messages (
    id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
    order_id CHAR(32) NOT NULL,
    sender_id CHAR(32) NOT NULL,
    recipient_id CHAR(32) NOT NULL,
    request_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    message VARCHAR(500) NOT NULL,
    created_at DOUBLE NOT NULL,
    UNIQUE (order_id, sender_id, request_key),
    INDEX (order_id, id),
    FOREIGN KEY (order_id) REFERENCES delivery_orders(id),
    FOREIGN KEY (sender_id) REFERENCES users(id),
    FOREIGN KEY (recipient_id) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE order_delivery_photos (
    order_id CHAR(32) NOT NULL PRIMARY KEY,
    courier_id CHAR(32) NOT NULL,
    jpeg MEDIUMBLOB NOT NULL,
    created_at DOUBLE NOT NULL,
    FOREIGN KEY (order_id) REFERENCES delivery_orders(id),
    FOREIGN KEY (courier_id) REFERENCES users(id)
) ENGINE=InnoDB;
