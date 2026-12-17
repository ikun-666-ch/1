-- V15: 取件凭证表（zzj / 作业二：Redis 缓存 + MinIO 存储融合模块）
-- 业务背景：校园代取中，骑手到驿站取件需向货主核对取件码；取件码为短时效、
--   高频校验凭据，适合放 Redis 并设置 TTL；取件时的包裹凭证照片存入 MinIO，
--   本表只保存对象键与元数据，不保存图片本身。
-- 约定：CHAR(32) 主键、DOUBLE 秒级时间、utf8mb4、外键、CHECK、复合索引，
--   与 V1–V14 保持完全一致。

CREATE TABLE IF NOT EXISTS pickup_vouchers (
    id            CHAR(32)     NOT NULL COMMENT '凭证主键',
    order_id      CHAR(32)     NOT NULL COMMENT '关联订单 id',
    owner_id      CHAR(32)     NOT NULL COMMENT '货主(下单人) id',
    pickup_code   VARCHAR(16)  NOT NULL COMMENT '取件码(6位数字, 脱敏展示用)',
    photo_key     VARCHAR(96)  NULL     COMMENT 'MinIO 凭证照片对象键(可空)',
    photo_name    VARCHAR(120) NULL     COMMENT '凭证照片原始文件名',
    status        VARCHAR(16)  NOT NULL DEFAULT 'ACTIVE' COMMENT '状态: ACTIVE/USED/EXPIRED',
    created_at    DOUBLE       NOT NULL COMMENT '创建时间(秒, 毫秒精度)',
    expires_at    DOUBLE       NOT NULL COMMENT '取件码过期时间(秒)',
    used_at       DOUBLE       NULL     COMMENT '核销时间(秒)',
    PRIMARY KEY (id),
    UNIQUE (order_id),
    CHECK (status IN ('ACTIVE', 'USED', 'EXPIRED')),
    CHECK (expires_at > created_at),
    INDEX pickup_voucher_owner_idx (owner_id, status),
    INDEX pickup_voucher_expiry_idx (expires_at),
    CONSTRAINT fk_pickup_voucher_order FOREIGN KEY (order_id) REFERENCES delivery_orders(id),
    CONSTRAINT fk_pickup_voucher_owner FOREIGN KEY (owner_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='取件凭证表(Redis缓存取件码, MinIO存凭证照片)';
