CREATE TABLE dispatch_state (
 id INT PRIMARY KEY, revision BIGINT NOT NULL DEFAULT 0, graph_fingerprint VARCHAR(64) NULL
);
INSERT INTO dispatch_state(id) VALUES(1);
CREATE TABLE business_settings (
 id INT PRIMARY KEY, capacity INT NOT NULL, walking_speed_mps DOUBLE NOT NULL,
 base_price DECIMAL(10,2) NOT NULL, included_distance_m DOUBLE NOT NULL,
 step_distance_m DOUBLE NOT NULL, step_price DECIMAL(10,2) NOT NULL, version INT NOT NULL DEFAULT 1,
 CHECK(capacity BETWEEN 1 AND 20), CHECK(walking_speed_mps>0), CHECK(base_price>=0),
 CHECK(included_distance_m>=0), CHECK(step_distance_m>0), CHECK(step_price>=0)
);
CREATE TABLE business_pois (
 id VARCHAR(64) PRIMARY KEY, name VARCHAR(100) NOT NULL, type ENUM('pickup','delivery','reference') NOT NULL,
 longitude DOUBLE NULL, latitude DOUBLE NULL, node VARCHAR(100) NULL, snap_distance_m DOUBLE NULL,
 routing_enabled BOOLEAN NOT NULL DEFAULT FALSE, example BOOLEAN NOT NULL DEFAULT FALSE,
 source VARCHAR(1000) NOT NULL, version INT NOT NULL DEFAULT 1,
 CHECK((longitude IS NULL AND latitude IS NULL) OR (longitude BETWEEN -180 AND 180 AND latitude BETWEEN -90 AND 90)),
 CHECK(NOT routing_enabled OR (longitude IS NOT NULL AND latitude IS NOT NULL AND node IS NOT NULL AND type<>'reference'))
);
CREATE TABLE courier_profiles (
 user_id CHAR(32) PRIMARY KEY, online BOOLEAN NOT NULL DEFAULT FALSE, current_node VARCHAR(100) NULL,
 longitude DOUBLE NULL, latitude DOUBLE NULL, location_at DOUBLE NULL, location_sequence BIGINT NOT NULL DEFAULT -1,
 route_version BIGINT NOT NULL DEFAULT 0,
 FOREIGN KEY(user_id) REFERENCES users(id)
);
CREATE TABLE delivery_orders (
 id CHAR(32) PRIMARY KEY, owner_id CHAR(32) NOT NULL,
 pickup_poi_id VARCHAR(64) NOT NULL, delivery_poi_id VARCHAR(64) NOT NULL,
 pickup_node VARCHAR(100) NOT NULL, delivery_node VARCHAR(100) NOT NULL,
 pickup_name VARCHAR(100) NOT NULL, delivery_name VARCHAR(100) NOT NULL,
 pickup_longitude DOUBLE NOT NULL, pickup_latitude DOUBLE NOT NULL,
 delivery_longitude DOUBLE NOT NULL, delivery_latitude DOUBLE NOT NULL,
 distance_m DOUBLE NOT NULL, amount DECIMAL(10,2) NOT NULL, pricing_version INT NOT NULL,
 status ENUM('pending','accepted','picked','delivering','delivered','completed','cancelled') NOT NULL DEFAULT 'pending',
 payment_status ENUM('unpaid','paid','refunded') NOT NULL DEFAULT 'unpaid',
 courier_id CHAR(32) NULL, pickup_code VARCHAR(80) NOT NULL DEFAULT '', note VARCHAR(500) NOT NULL DEFAULT '',
 created_at DOUBLE NOT NULL, paid_at DOUBLE NULL, picked_at DOUBLE NULL, delivered_at DOUBLE NULL,
 completed_at DOUBLE NULL, cancelled_at DOUBLE NULL, version INT NOT NULL DEFAULT 1,
 request_key VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL, request_hash CHAR(64) NOT NULL,
 UNIQUE(owner_id,request_key), FOREIGN KEY(owner_id) REFERENCES users(id), FOREIGN KEY(courier_id) REFERENCES users(id),
 FOREIGN KEY(pickup_poi_id) REFERENCES business_pois(id), FOREIGN KEY(delivery_poi_id) REFERENCES business_pois(id),
 CHECK(distance_m>=0), CHECK(amount>=0),
 INDEX(status,payment_status,created_at), INDEX(courier_id,status), INDEX(owner_id,created_at)
);
CREATE TABLE mock_payments (
 id CHAR(32) PRIMARY KEY, order_id CHAR(32) NOT NULL,
 kind ENUM('charge','refund') NOT NULL, amount DECIMAL(10,2) NOT NULL, occurred_at DOUBLE NOT NULL,
 UNIQUE(order_id,kind), FOREIGN KEY(order_id) REFERENCES delivery_orders(id)
);
CREATE TABLE courier_route_stops (
 courier_id CHAR(32) NOT NULL, position INT NOT NULL, order_id CHAR(32) NOT NULL,
 kind ENUM('pickup','delivery') NOT NULL, node VARCHAR(100) NOT NULL,
 PRIMARY KEY(courier_id,position), UNIQUE(order_id,kind),
 FOREIGN KEY(courier_id) REFERENCES courier_profiles(user_id), FOREIGN KEY(order_id) REFERENCES delivery_orders(id)
);
CREATE TABLE order_events (
 id CHAR(32) PRIMARY KEY, order_id CHAR(32) NOT NULL, actor_id CHAR(32) NOT NULL,
 kind VARCHAR(40) NOT NULL, from_status VARCHAR(20) NULL, to_status VARCHAR(20) NOT NULL,
 courier_id CHAR(32) NULL, occurred_at DOUBLE NOT NULL, reason VARCHAR(500) NOT NULL DEFAULT '',
 FOREIGN KEY(order_id) REFERENCES delivery_orders(id), FOREIGN KEY(actor_id) REFERENCES users(id), INDEX(order_id,occurred_at)
);
CREATE TABLE order_reviews (
 id CHAR(32) PRIMARY KEY, order_id CHAR(32) NOT NULL, reviewer_id CHAR(32) NOT NULL,
 reviewee_id CHAR(32) NOT NULL, score INT NOT NULL, comment VARCHAR(500) NOT NULL, created_at DOUBLE NOT NULL,
 UNIQUE(order_id,reviewer_id), CHECK(score BETWEEN 1 AND 5), FOREIGN KEY(order_id) REFERENCES delivery_orders(id),
 FOREIGN KEY(reviewer_id) REFERENCES users(id), FOREIGN KEY(reviewee_id) REFERENCES users(id)
);
