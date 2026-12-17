# 数据库设计说明（数据库模块）

> 负责人：zzj
> 适用工程：`backend`（Java 21 / Spring Boot / Spring JDBC）
> 数据库：MySQL 8.4，字符集 `utf8mb4`
> 版本管理：Flyway，脚本位于 `backend/src/main/resources/db/migration/`

本文档梳理野猪代取（西安欧亚学院校园快递代取系统）的库表结构、分域模型、约束与一致性设计，作为数据库模块的交付物。所有字段均以仓库现有 Flyway 脚本为准，未引入脚本之外的表或字段。

---

## 1. 设计原则

| 原则 | 落地方式 |
| --- | --- |
| 主键统一 | 业务实体主键用 `CHAR(32)`（去横线 UUID）；自增仅用于消息流水 `order_messages.id` |
| 幂等防重 | 下单、钱包申请、订单消息等写入统一带 `request_key` + `request_hash`，配合唯一索引防重复提交 |
| 乐观并发 | 订单、申请、配置、派单状态带 `version` / `revision`，更新时按版本条件更新 |
| 金额精确 | 金额一律用整数分（`*_cents`），不用浮点；订单展示金额用 `DECIMAL(10,2)` |
| 时间字段 | 历史表用 `DOUBLE` 存 epoch 毫秒；`security_audit_scans` 用 `TIMESTAMP(3)` |
| 外键约束 | 全部显式 `FOREIGN KEY`，保证引用完整性； association 表用复合主键 + 唯一索引 |
| 枚举约束 | 状态、类型用 MySQL `ENUM`，在库层拦截非法值 |
| 校验前置 | 关键格式（学号 14 位、ASCII、非负金额）用 `CHECK` + `REGEXP_LIKE` 在库层校验 |
| 缓存版本 | `cache_revisions` / `dispatch_state.revision` 提供缓存与路网版本号，业务写后递增 |

---

## 2. 分域总览

全库共 **30 张表**，按业务域划分为六组：

| 业务域 | 表 | 数量 |
| --- | --- | --- |
| 身份与账号域 | `users`、`login_sessions`、`courier_applications`、`student_identities`、`identity_audits`、`account_audits`、`phone_verifications`、`phone_sms_limits`、`phone_slider_challenges`、`user_favorite_pois` | 10 |
| 订单与配送域 | `delivery_orders`、`business_pois`、`business_settings`、`courier_profiles`、`courier_route_stops`、`dispatch_state`、`order_events`、`order_reviews`、`order_messages`、`order_delivery_photos`、`delivery_stop_confirmations`、`mock_payments` | 12 |
| 钱包域 | `wallet_balances`、`wallet_settings`、`wallet_requests`、`wallet_ledger`、`wallet_order_charges` | 5 |
| 安全审计域 | `security_audit_scans` | 1 |
| 文件存储域 | `stored_files` | 1 |
| 缓存版本域 | `cache_revisions` | 1 |

> 说明：`users` 表经 V4/V6/V9 多次 `ALTER` 扩展（账号密码、手机号、学号资料），故列数较多。`user_favorite_pois` 与 `stored_files` 分别由 V14、V13 新增。

---

## 3. 核心实体关系（ER）

```mermaid
erDiagram
    USERS ||--o{ LOGIN_SESSIONS : "登录会话"
    USERS ||--o{ COURIER_APPLICATIONS : "提交申请"
    USERS ||--o| STUDENT_IDENTITIES : "学生认证"
    USERS ||--o| COURIER_PROFILES : "骑手档案"
    USERS ||--o| WALLET_BALANCES : "钱包余额"
    USERS ||--o{ WALLET_LEDGER : "流水"

    COURIER_APPLICATIONS ||--o| STUDENT_IDENTITIES : "认证来源"
    COURIER_APPLICATIONS ||--o{ IDENTITY_AUDITS : "审核记录"

    USERS ||--o{ USER_FAVORITE_POIS : "收藏常用点位"
    BUSINESS_POIS ||--o{ USER_FAVORITE_POIS : "被收藏"

    DELIVERY_ORDERS }o--|| USERS : "owner 下单"
    DELIVERY_ORDERS }o--o| USERS : "courier 接单"
    DELIVERY_ORDERS ||--o{ ORDER_EVENTS : "状态事件"
    DELIVERY_ORDERS ||--o| ORDER_REVIEWS : "评价"
    DELIVERY_ORDERS ||--o{ ORDER_MESSAGES : "沟通消息"
    DELIVERY_ORDERS ||--o| ORDER_DELIVERY_PHOTOS : "送达凭证"
    DELIVERY_ORDERS ||--o| DELIVERY_STOP_CONFIRMATIONS : "取送确认"
    DELIVERY_ORDERS ||--o| MOCK_PAYMENTS : "模拟支付"
    DELIVERY_ORDERS ||--o| WALLET_ORDER_CHARGES : "钱包扣款"

    BUSINESS_POIS ||--o{ DELIVERY_ORDERS : "取送点位"
    COURIER_PROFILES ||--o{ COURIER_ROUTE_STOPS : "路线站点"

    USERS {
        char_32 id PK
        varchar openid UK
        varchar display_name
        enum role
        boolean disabled
    }
    DELIVERY_ORDERS {
        char_32 id PK
        char_32 owner_id FK
        enum status
        decimal amount
        int version
    }
    WALLET_LEDGER {
        char_32 id PK
        char_32 user_id FK
        bigint recharge_cents
    }
```

---

## 4. 核心表字段说明

### 4.1 身份与账号域

#### `users` 用户主表
由 V1 建表，V4/V6/V9 扩展。

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| id | CHAR(32) | PK | 用户 ID |
| openid | VARCHAR(80) ascii_bin | NOT NULL UNIQUE | 微信 openid |
| display_name | VARCHAR(50) | NOT NULL | 显示名 |
| role | ENUM('user','admin','courier') | DEFAULT 'user' | 角色（V4 扩展 courier） |
| disabled | BOOLEAN | DEFAULT FALSE | 是否禁用 |
| username | VARCHAR(50) ascii_bin | UNIQUE NULL | 账号密码登录名（V4） |
| password_hash | VARCHAR(97) ascii_bin | NULL | 密码哈希（V4） |
| phone | CHAR(11) ascii_bin | UNIQUE NULL | 手机号（V6） |
| phone_verified_at | BIGINT | NULL | 手机验证时间（V6） |
| student_number | CHAR(14) ascii | NULL + CHECK 14 位数字（V9） | 学号 |
| courier_full_name | VARCHAR(50) | NULL | 骑手真实姓名（V9） |

> 约束：`users_password_credentials_pair` 保证 `username` 与 `password_hash` 同时为空或同时非空；`profile_student_ascii14` 校验学号为 14 位数字（或为空）。

**配套表：**

- `login_sessions`：`token_hash`(PK) + `user_id` + `expires_at`，令牌哈希不存明文。
- `courier_applications`：骑手/学生申请，`purpose` 区分 `courier`/`student`，唯一索引 `(user_id, purpose)`；含审核状态、版本号、驳回原因。
- `student_identities`：以 `user_id` 为主键，学号唯一，`courier_approved` 标记是否同时认证为骑手。
- `identity_audits`：认证审核留痕，记录 `decision`、`application_version`。
- `account_audits`：账号禁用/下线操作留痕。
- `phone_verifications`：短信验证码，`code_hash` 存哈希，`sent`/`consumed`/`failed_attempts` 控制发送与消费，`purpose` 区分绑定/登录（V8）。
- `phone_sms_limits`、`phone_slider_challenges`：短信频控与滑块验证码挑战。

#### `user_favorite_pois` 用户常用点位表（V14 新增）

支撑"常用取送点快捷下单"：用户收藏 `business_pois` 中的点位，并用使用次数反映热度。

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| id | CHAR(32) | PK | 主键 |
| user_id | CHAR(32) | NOT NULL → `users.id` | 所属用户 |
| poi_id | VARCHAR(64) | NOT NULL → `business_pois.id` | 收藏的点位 |
| alias | VARCHAR(50) | NULL | 用户自定义别名（如"宿舍楼下"） |
| use_count | INT | DEFAULT 0 + CHECK ≥ 0 | 使用次数，反映常用热度 |
| created_at | DOUBLE | NOT NULL | 收藏时间（毫秒） |

> 唯一索引 `UNIQUE(user_id, poi_id)` 防重复收藏并承担幂等；索引 `(user_id, use_count)` 支撑按用户+热度排序查询。

### 订单与配送域

**`delivery_orders`（核心表）**

| 字段组 | 字段 | 说明 |
| --- | --- | --- |
| 标识 | `id` CHAR(32) PK、`owner_id`、`courier_id` | 下单人 / 接单人均为 `users.id` |
| 取送点 | `pickup_poi_id`、`delivery_poi_id` → `business_pois.id`；冗余 `*_node` / `*_name` / 经纬度快照 | 下单时固化 POI 与坐标，避免配置变更影响历史订单 |
| 计价 | `distance_m`、`amount`、`pricing_version` | 快照计价，保留计价版本便于追溯 |
| 状态 | `status` ENUM(pending/accepted/picked/delivering/delivered/completed/cancelled)、`payment_status` ENUM(unpaid/paid/refunded) | 状态机由后端事务校验 |
| 凭据 | `pickup_code`、`request_key`、`request_hash` | 取件码 + 下单幂等键，`UNIQUE(owner_id,request_key)` |
| 时间 | `created_at` / `paid_at` / `picked_at` / `delivered_at` / `completed_at` / `cancelled_at` | 全链路时间点 |
| 版本 | `version` | 乐观锁，状态流转条件更新 |

配套表：`order_events`（状态事件流水）、`order_reviews`（1 单 1 评，`UNIQUE(order_id,reviewer_id)`）、`order_messages`（沟通消息，`request_key` 幂等）、`order_delivery_photos`（送达 JPEG 凭证，`MEDIUMBLOB`）、`delivery_stop_confirmations`（取/送确认，`PK(order_id,kind)` + `order_version`）、`mock_payments`（模拟收退款，1 单各一条）。

**点位与配置：**

- `business_pois`：`type` ENUM(pickup/delivery/reference)，经纬度 + `node` + `snap_distance_m`，`routing_enabled` 要求坐标与 node 齐备（CHECK）。
- `business_settings`：容量、步速、起步价、包含距离、阶梯距离/单价，均带CHECK，单行 `version` 递增。
- `courier_profiles`：骑手在线状态、当前位置、位置序号 `location_sequence`、`route_version`。
- `courier_route_stops`：`PK(courier_id,position)` + `UNIQUE(order_id,kind)`，保证一单取送点各出现一次。
- `dispatch_state`：单行 `revision` + `graph_fingerprint`，路网指纹变化时触发重排。

### 钱包域

| 表 | 主键 | 关键设计 |
| --- | --- | --- |
| `wallet_balances` | user_id | 余额三分：`recharge_cents`（充值）/ `gift_cents`（赠送）/ `earnings_cents`（收益），均 CHECK ≥ 0 |
| `wallet_settings` | id=1 | 充值二维码 `MEDIUMTEXT` |
| `wallet_requests` | id | 充值/提现申请，状态机 pending→processing→completed/rejected；`UNIQUE(user_id,kind,request_key)` 幂等，`UNIQUE(kind,bank_reference)` 防重复收款账号 |
| `wallet_ledger` | id | 账本流水，`kind` 覆盖签到赠送/充值/订单收支/提现/平台抽成；`UNIQUE(kind,ref_id)` 防重复入账；三类 delta 分别记账 |
| `wallet_order_charges` | order_id | 记录每单充值金/赠送金扣款拆分 |

> 余额采用"充值金 + 赠送金 + 收益金"分账模型，消费时按业务规则分别扣减，`wallet_ledger` 以 `ref_id` 关联业务单据，保证可对账、可回溯。

### 安全审计域、文件存储域与缓存版本域

- `security_audit_scans`：`scan_id` PK，域名、检查时间、`findings` JSON，按 `(domain, checked_at_ms)` 建索引。
- `stored_files`（V13）：`id` PK，`object_key` 唯一（对象存储键），`size_bytes` 限制 1B–1MB，`INDEX(owner_id,created_at)` 支撑按用户列文件。
- `cache_revisions`：单行 `revision`，业务变更后递增以驱动缓存失效。

---

## 5. Flyway 迁移版本清单

| 版本 | 脚本 | 主要变更 |
| --- | --- | --- |
| V1 | `identity.sql` | 建用户、会话、骑手申请、学生认证、审核、缓存版本表 |
| V2 | `orders_and_dispatch.sql` | 建订单、POI、配置、骑手档案、路线、事件、评价、模拟支付 |
| V3 | `account_audits.sql` | 账号操作审计表 |
| V4 | `password_accounts.sql` | users 扩展账号密码登录，role 增 courier |
| V5 | `wallet.sql` | 钱包余额、配置、申请、账本、订单扣款表 |
| V6 | `profiles_and_commission.sql` | users 加手机号；短信限流与验证码表；账本加平台抽成类型 |
| V7 | `student_verification.sql` | 申请加 purpose 区分骑手/学生认证；学生认证加 courier_approved |
| V8 | `phone_login.sql` | 验证码加 purpose；滑块挑战表 |
| V9 | `profile_student_number.sql` | users 加学号与骑手姓名并回填 |
| V10 | `stop_confirmations.sql` | 取送达确认表 |
| V11 | `order_communication.sql` | 订单消息表、送达照片表 |
| V12 | `security_audit_scans.sql` | 安全审计扫描记录表 |
| V13 | `stored_files.sql` | 文件存储元数据表（对象存储记录） |
| V14 | `user_favorite_pois.sql` | 用户常用点位（收藏）表，支撑快捷下单（本次新增） |

> 新增变更须新建 `V{n}__xxx.sql`（版本号递增），不得修改已执行脚本，以保证 Flyway 校验和稳定。

---

## 6. 索引与一致性设计

**索引策略**

- 业务查询高频路径建复合索引：`delivery_orders(status,payment_status,created_at)`、`(courier_id,status)`、`(owner_id,created_at)`。
- 时间序查询：`order_events(order_id,occurred_at)`、`wallet_ledger(user_id,occurred_at)`、`order_messages(order_id,id)`。
- 唯一索引同时承担幂等与防重：`(owner_id,request_key)`、`(kind,ref_id)`、`(user_id,purpose)`、`(order_id,reviewer_id)`、`(user_id,poi_id)`（V14 常用点位防重复收藏）。
- 排序与热度查询：`user_favorite_pois(user_id,use_count)` 支撑常用点位按使用次数排序。

**一致性保障**

1. **下单幂等**：`request_key`（客户端业务键）+ `request_hash`（内容哈希）+ `UNIQUE(owner_id,request_key)`，重复提交由唯一索引拦截。
2. **乐观锁**：订单状态流转、骑手审核、配置更新按 `version`/`revision` 条件更新，冲突则返回失败由前端重试。
3. **账本守恒**：每笔钱包变动必写 `wallet_ledger`，`UNIQUE(kind,ref_id)` 保证一个业务动作只入账一次；余额表与账本可对账。
4. **快照冗余**：订单固化 POI 名称/坐标与计价版本，配置或路网变更不影响历史订单。
5. **缓存版本**：`cache_revisions` / `dispatch_state.revision` 作为版本号，写后递增驱动缓存与路线失效。

---

## 7. 维护约定

- 表/字段命名：`snake_case`；状态用 `ENUM`；布尔用 `BOOLEAN`；金额用 `*_cents` 整数或 `DECIMAL(10,2)`。
- 时间：新表优先 `TIMESTAMP(3)`/`BIGINT` 毫秒；旧表沿用 `DOUBLE` 毫秒，保持兼容。
- 新增业务表必须显式声明字符集 `utf8mb4` 与外键；涉及金额、学号、手机号的字段必须带校验约束。
- 每次结构变更：新增 Flyway 脚本 + 更新本文档对应小节 + 提交时附 `feat(db):` 前缀。

---

*文档维护人：zzj*
