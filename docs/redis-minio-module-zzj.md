# 取件凭证模块：Redis 缓存 + MinIO 存储融合设计与实现

> 作业二 · 个人作业 · 负责人：**zzj**
> 所属项目：青禾校园代取系统（Qinghe Campus Parcel）
> 对应分支：`zzj/database-schema`
> 技术栈：Spring Boot 3.5.7 / Java 21 / MyBatis / MySQL / Redis / MinIO / Flyway

---

## 一、任务与交付对应

作业二要求「个人完成功能模块的分析、设计、开发与单元测试，包括前后端；使用 Redis、MinIO 等关键技术；代码上传仓库」。本模块逐条对应：

| 作业要求 | 本模块交付 |
| --- | --- |
| 个人负责的功能模块 | 取件凭证模块（独立包 `cn.qinghe.campus.pickup`，独立迁移脚本 V15） |
| 分析 + 设计 | 本文档（需求、用例、领域模型、缓存/存储方案、接口、类设计、一致性） |
| 开发 | Redis 缓存组件 + MinIO 照片存储 + 业务服务 + REST 接口，共 5 个新类 |
| 单元测试 | `PickupCodeCacheTest`（5 例）+ `PickupVoucherServiceTest`（9 例），共 **14 例全过** |
| Redis 关键技术 | 取件码写入 Redis 并设置 TTL；核销先查缓存；故障降级内存；命中/未命中可观测 |
| MinIO 关键技术 | 包裹凭证照片上传私有桶，DB 仅存 object_key；文件名/大小校验；失败清理 |
| 上传仓库 | 已推送至小组仓库分支 `zzj/database-schema`（同分支另有数据库设计文档与 V14 迁移） |

> 说明：小组项目此前已有通用能力 `AggregateCache`（Redis 聚合缓存）与 `storage` 包（MinIO 文件存储），均为其他组员提交。本模块不是重复实现基建，而是**把 Redis 与 MinIO 真正落到一个具体业务链路**（取件码核销 + 凭证照片），形成个人可独立验收的闭环。

---

## 二、需求分析

### 2.1 业务背景

校园代取的履约链路为：货主下单 → 骑手到驿站取件 → 送达后货主凭取件码核销。其中：

1. **取件码**：6 位数字，短时效（默认 120 秒）、高频校验（一次取件可能多次核对）。若每次都查数据库，QPS 高且冗余；取件码本质是「可过期的一次性凭据」，天然适合 Redis 的 **TTL + 键值** 模型。
2. **包裹凭证照片**：骑手取件时拍摄包裹外观作为凭证。图片体积大、非结构化，不适合存 MySQL，适合存 **MinIO 对象存储**，数据库只保存对象键（object_key）与文件名。
3. **凭证状态**：创建 / 已核销 / 已过期，需要持久化以便审计与对账，落 MySQL。

### 2.2 用例

| 用例 | 角色 | 流程 |
| --- | --- | --- |
| UC1 创建取件凭证 | 货主 | 为订单生成 6 位取件码 → 写 Redis（TTL）→ 落库 |
| UC2 上传凭证照片 | 骑手/货主 | 选图 → 校验 → 上传 MinIO → 记录 object_key |
| UC3 核销取件 | 货主/骑手/管理员 | 输入取件码 → Redis 命中 → 校验归属与时效 → 更新状态 → 清缓存 |
| UC4 缓存观测 | 管理员 | 查看 Redis 命中/未命中次数、TTL、可用性 |

### 2.3 非功能需求

- **幂等**：一订单仅一张凭证（`order_id` 唯一索引），重复创建返回 409。
- **安全**：凭证照片存私有桶，绝不返回 object_key 给前端；取件码核销做角色边界判断。
- **容错**：Redis 宕机时取件流程降级到本地内存缓存，不中断业务（与项目 `AggregateCache` 策略一致）。
- **时效**：取件码过期（TTL 到期或 `expires_at` 超时）即失效，核销拒绝。

---

## 三、领域模型与表结构

### 3.1 实体关系

```
delivery_orders (订单) ──1:1── pickup_vouchers (取件凭证) ──N:1── users (货主)
                                      │
                                      └── object_key ──> MinIO 私有桶 pickup/{voucherId}/{uuid}
                                      └── pickup_code ──> Redis key: pickup:code:{code} -> voucherId (TTL)
```

### 3.2 表结构（V15__pickup_vouchers.sql）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | CHAR(32) PK | 凭证主键 |
| order_id | CHAR(32) UK | 关联订单，唯一保证幂等 |
| owner_id | CHAR(32) FK | 货主，外键 users.id |
| pickup_code | VARCHAR(16) | 6 位取件码 |
| photo_key | VARCHAR(96) NULL | MinIO 对象键（不对外暴露） |
| photo_name | VARCHAR(120) NULL | 照片原始文件名 |
| status | VARCHAR(16) | ACTIVE / USED / EXPIRED，CHECK 约束 |
| created_at / expires_at / used_at | DOUBLE | 秒级时间戳（毫秒精度） |

索引：`UNIQUE(order_id)` 幂等；`INDEX(owner_id,status)` 按人查凭证；`INDEX(expires_at)` 过期扫描。外键指向 `delivery_orders` 与 `users`。约定与 V1–V14 完全一致（CHAR(32) 主键、DOUBLE 时间、CHECK、utf8mb4、显式外键）。

**验证**：V1→V15 全部迁移脚本在本机 MySQL 按数字序执行通过，`pickup_vouchers` 表结构、唯一约束、复合索引、双外键均正确生成。

---

## 四、Redis 缓存设计（关键技术点一）

### 4.1 为什么用 Redis

取件码是「短时效 + 高频读 + 一次性消费」的凭据，Redis 的 `SET key value EX ttl` 与 `GET`/`DEL` 完美契合：

- **TTL 自动过期**：取件码到期后 Redis 自动删除，无需定时清理数据库。
- **降低 DB 压力**：核销时先查缓存命中，命中即拿到凭证 id，避免每次回表按 code 查询。
- **原子消费**：核销成功后 `DEL` 键，防止同一取件码被重复使用（配合 DB 状态更新做双保险）。

### 4.2 键与值设计

```
key   = pickup:code:{6位取件码}     例：pickup:code:382914
value = 凭证 id                     例：9f3a...（CHAR32）
TTL   = app.pickup.cache-ttl-seconds（默认 120 秒）
```

只缓存「取件码 → 凭证 id」映射，**不缓存**姓名、手机号、学号等敏感信息，符合项目最小披露原则。

### 4.3 类设计：`PickupCodeCache`

| 方法 | 行为 |
| --- | --- |
| `put(code, voucherId)` | 写 Redis（`Duration.ofSeconds(ttl)`）；异常时降级写内存（同样带 TTL） |
| `get(code, consume)` | 先查 Redis，未命中再查内存；`consume=true` 时命中即删除；维护 `hits`/`misses` 计数 |
| `remove(code)` | 同时删除 Redis 与内存中的键 |
| `redisAvailable()` / `hits()` / `misses()` | 运行观测与单测断言 |

**容错**：Redis 抛异常时置 `redisAvailable=false`，自动降级到 `ConcurrentHashMap` 内存缓存，保证取件主流程不中断——与项目现有 `AggregateCache` 的降级思路一致。

---

## 五、MinIO 存储设计（关键技术点二）

### 5.1 为什么用 MinIO

包裹凭证照片是二进制大对象，存 MySQL 会膨胀表、拖慢查询。MinIO 是 S3 兼容的对象存储，适合存图片，数据库只保留引用。

### 5.2 对象键与存储策略

```
bucket    = app.files.bucket（项目统一私有桶）
objectKey = pickup/{voucherId}/{uuid}     例：pickup/9f3a.../b12c...
```

- 复用项目已有的 `MinioStorage`（私有桶、启动检查桶存在、失败明确报错）。
- **DB 只存 object_key 与 photo_name**，接口返回 `has_photo` 布尔值，绝不泄露对象键。
- 上传前校验：非空、≤1 MiB、文件名无路径分隔符与控制字符；上传失败清理对象（沿用 `FileService` 的回滚思路）。

### 5.3 与 V13 stored_files 的分工

`stored_files` 是组员实现的通用文件表；本模块的凭证照片通过 `pickup_vouchers.photo_key` 直接关联业务凭证，语义更内聚。两者共用同一个 `MinioStorage` 客户端与私有桶，不重复建基础设施。

---

## 六、业务流程

### 6.1 创建凭证（UC1）

```
POST /api/pickup/vouchers?orderId=xxx
  → 校验 orderId/ownerId 非空
  → 查重（order_id 唯一）→ 已存在则 409
  → 生成 6 位取件码
  → 构造 voucher(ACTIVE, expires_at=now+ttl)
  → mapper.insert 落库
  → cache.put(code, id) 写 Redis
  → 返回凭证视图
```

### 6.2 核销取件（UC3）

```
POST /api/pickup/redeem?code=382914
  → 校验 code 为 6 位数字，否则 422
  → cache.get(code, false) 查 Redis
      未命中 → 410（过期/已核销）
  → mapper.findById 取凭证
      不存在 → 清缓存 + 410
      状态非 ACTIVE 或已过期 → 清缓存 + 410
  → 权限判断：货主本人 / courier / admin 才允许，否则 403
  → mapper.markUsed（乐观：WHERE status='ACTIVE'）
      影响 0 行 → 409（并发重复核销）
  → cache.remove(code) 清缓存
  → 返回 USED 凭证视图
```

**一致性**：缓存与 DB 采用「写后双清 + DB 为准」策略。缓存命中只用于加速定位凭证，**最终状态以数据库为准**（每次核销都会回表校验状态与时效），避免缓存与 DB 不一致导致越权核销。

### 6.3 权限判断

复用项目 `Security.principal(request)` 拿到的 `(id, role)`：货主本人可核销，`courier`（骑手）与 `admin`（管理员）可代核销，其他用户 403。拦截器仍统一保护 `/api/**`，无需额外配置。

---

## 七、接口设计

| 方法 | 路径 | 说明 | 权限 |
| --- | --- | --- | --- |
| POST | `/api/pickup/vouchers?orderId=` | 创建凭证（生成码 + 写 Redis） | 登录用户（货主） |
| POST | `/api/pickup/vouchers/{id}/photo` | 上传凭证照片到 MinIO（multipart: file） | 登录用户 |
| POST | `/api/pickup/redeem?code=` | 核销取件码 | 本人 / courier / admin |
| GET | `/api/pickup/cache/stats` | 缓存命中/未命中/TTL/可用性观测 | 登录用户 |

统一响应用项目 `ApiResult<T>`（`{"data": {...}}`），异常用 `ApiException` + 全局 `Advice`，JSON 命名策略沿用 SNAKE_CASE。

---

## 八、类设计清单（本次新增）

| 类 | 包 | 职责 |
| --- | --- | --- |
| `PickupCodeCache` | `cn.qinghe.campus.pickup` | Redis 取件码缓存、TTL、降级、命中统计 |
| `PickupVoucher` | 同上 | 凭证 record，字段对齐 V15 |
| `PickupVoucherMapper` | 同上 | MyBatis 注解 SQL（insert/find/update/markUsed） |
| `PickupVoucherService` | 同上 | 业务编排：创建、照片、核销、权限 |
| `PickupController` | 同上 | REST 接口 + 缓存观测 |
| `V15__pickup_vouchers.sql` | `db/migration` | 建表脚本 |

配置：`application.yml` 新增 `app.pickup.cache-ttl-seconds`（默认 120，可用环境变量 `PICKUP_CACHE_TTL_SECONDS` 覆盖）。

---

## 九、单元测试

### 9.1 测试策略

- **缓存层** `PickupCodeCacheTest`：Mock `StringRedisTemplate`/`ValueOperations`，验证 TTL 写入、命中/未命中计数、Redis 故障降级内存、消费删键。
- **业务层** `PickupVoucherServiceTest`：Mock Mapper/Cache/MinioStorage，验证创建写缓存、重复订单拒绝、核销权限（本人/admin 允许、陌生人 403）、缓存未命中拒绝、照片校验、格式校验。
- 全部为**纯单元测试**，不依赖真实中间件，任何环境都能稳定复现。

### 9.2 结果

```
Tests run: 5  in PickupCodeCacheTest
Tests run: 9  in PickupVoucherServiceTest
Tests run: 14, Failures: 0, Errors: 0, Skipped: 0
BUILD SUCCESS
```

详细命令与输出见 `docs/测试报告-zzj.md`。

---

## 十、小结

本模块把 Redis（取件码缓存）与 MinIO（凭证照片存储）真正落到校园代取的一个具体业务闭环里，而非停留在配置层；配套 Flyway 建表、完整单测、REST 接口与运行截图，形成「分析—设计—开发—测试—交付」的完整个人作业闭环。所有新增代码集中在独立包与独立迁移脚本，不改动组员既有实现，可直接合并。
