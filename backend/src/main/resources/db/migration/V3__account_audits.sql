CREATE TABLE account_audits (
 id CHAR(32) PRIMARY KEY, user_id CHAR(32) NOT NULL, actor_id CHAR(32) NOT NULL,
 action ENUM('account_state','offline') NOT NULL DEFAULT 'account_state',
 disabled BOOLEAN NOT NULL, reason VARCHAR(500) NOT NULL, occurred_at DOUBLE NOT NULL,
 FOREIGN KEY(user_id) REFERENCES users(id), FOREIGN KEY(actor_id) REFERENCES users(id),
 INDEX(user_id,occurred_at)
);
