-- V14: 用户常用点位（收藏）表
-- 业务背景：取送点位 business_pois 由运营统一维护，数量较多；用户在下单时
-- 往往需要重复选择同一批宿舍楼/驿站。本表让用户收藏常用点位，并用 use_count
-- 记录使用热度，支撑"常用点位"快捷下单与排序展示。
--
-- 设计约定（与现有脚本保持一致）：
--   - 主键 CHAR(32)；时间用 DOUBLE 毫秒；金额/计数带 CHECK；显式外键与 utf8mb4。
--   - UNIQUE(user_id, poi_id) 防重复收藏，同时承担幂等（重复收藏请求被唯一索引拦截）。
--   - INDEX(user_id, use_count) 支撑"按用户 + 使用热度"排序查询。
CREATE TABLE user_favorite_pois (
    id CHAR(32) PRIMARY KEY,
    user_id CHAR(32) NOT NULL,
    poi_id VARCHAR(64) NOT NULL,
    alias VARCHAR(50) NULL,
    use_count INT NOT NULL DEFAULT 0,
    created_at DOUBLE NOT NULL,
    UNIQUE (user_id, poi_id),
    CHECK (use_count >= 0),
    INDEX user_fav_user_count (user_id, use_count),
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (poi_id) REFERENCES business_pois(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
