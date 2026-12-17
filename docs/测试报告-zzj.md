# 单元测试报告 · 取件凭证模块（Redis + MinIO）

> 作业二 · 个人作业 · 负责人：**zzj**
> 测试日期：2026-12-17
> 项目：青禾校园代取系统 `campus-parcel`（Spring Boot 3.5.7 / Java 21）

---

## 一、测试环境

| 项 | 值 |
| --- | --- |
| JDK | Oracle JDK 25（以 `--release 21` 编译，兼容项目 Java 21 目标） |
| Maven | Apache Maven 3.9.12 |
| 测试框架 | JUnit 5 + Mockito（spring-boot-starter-test） |
| Redis / MinIO / MySQL | 单测通过 Mock 隔离，无需真实中间件即可运行 |
| 执行命令 | `mvn -Djava.version=21 -Dmaven.compiler.release=21 test` |

> 说明：本模块的单元测试对 `StringRedisTemplate`、`MinioStorage`、`PickupVoucherMapper` 使用 Mockito 打桩，专注验证缓存命中/降级、业务编排、权限与校验逻辑；不依赖外部服务，任何人 clone 后直接可跑。另，`FileStorageMysqlTest` 等集成测试通过 `@EnabledIfEnvironmentVariable` 控制，未提供中间件环境变量时按设计跳过。

---

## 二、测试结果总览

### 2.1 本人负责模块（作业主体）

| 测试类 | 用例数 | 通过 | 失败 | 错误 | 跳过 |
| --- | --- | --- | --- | --- | --- |
| `PickupCodeCacheTest` | 5 | 5 | 0 | 0 | 0 |
| `PickupVoucherServiceTest` | 9 | 9 | 0 | 0 | 0 |
| **合计** | **14** | **14** | **0** | **0** | **0** |

**结论：14/14 全部通过，0 失败、0 错误、0 跳过。**

### 2.2 项目全量回归（`mvn test`）

全仓 106 个用例中，实际执行 60 个全部通过；48 个需要 MySQL/Redis/MinIO 环境变量的集成测试按 `@EnabledIfEnvironmentVariable` 设计跳过（非失败）。`BUILD SUCCESS`。

---

## 三、用例清单与覆盖点

### 3.1 `PickupCodeCacheTest`（Redis 缓存层，5 例）

| 用例 | 验证点 |
| --- | --- |
| `putWritesToRedisWithTtl` | 取件码以 `pickup:code:{code}` 为键写入 Redis，且 TTL = 120 秒 |
| `getHitIncrementsHitCounter` | 缓存命中返回凭证 id，命中计数 +1 |
| `getMissIncrementsMissCounter` | 未命中返回 null，未命中计数 +1 |
| `redisFailureFallsBackToMemory` | Redis 抛异常时自动降级内存，仍可写入并从内存命中 |
| `consumeRemovesKeyFromRedis` | 核销消费后删除 Redis 键，防止重复使用 |

### 3.2 `PickupVoucherServiceTest`（业务编排层，9 例）

| 用例 | 验证点 |
| --- | --- |
| `createPersistsAndCachesCode` | 创建凭证落库并把取件码写入 Redis 缓存 |
| `createRejectsDuplicateOrder` | 同一订单重复创建返回 409，不落库 |
| `redeemByCacheHitMarksUsedAndClearsCache` | 缓存命中核销：更新状态为 USED 并清除缓存 |
| `redeemCacheMissIsRejected` | 缓存未命中（过期/无效）返回 410，不更新 DB |
| `redeemByOtherUserIsForbidden` | 非货主、非特权角色核销返回 403 |
| `redeemByAdminIsAllowed` | 管理员可核销（角色权限分支） |
| `redeemRejectsMalformedCode` | 非 6 位数字取件码返回 422 |
| `attachPhotoWritesToMinioAndStoresKey` | 照片上传 MinIO 且 object_key 记入凭证 |
| `attachPhotoRejectsEmptyFile` | 空文件拒绝上传，不调用 MinIO |

覆盖维度：**Redis 命中/未命中/TTL/降级/消费**，**MinIO 上传与校验**，**DB 幂等与状态流转**，**角色权限边界（本人 / 骑手 / 管理员 / 陌生人）**，**参数格式校验**。

---

## 四、原始输出（本人模块）

```
[INFO] Tests run: 5, Failures: 0, Errors: 0, Skipped: 0 -- in cn.qinghe.campus.pickup.PickupCodeCacheTest
[INFO] Tests run: 9, Failures: 0, Errors: 0, Skipped: 0 -- in cn.qinghe.campus.pickup.PickupVoucherServiceTest
[INFO] Tests run: 14, Failures: 0, Errors: 0, Skipped: 0
[INFO] BUILD SUCCESS
```

Surefire 原始报告文件：
- `target/surefire-reports/cn.qinghe.campus.pickup.PickupCodeCacheTest.txt`
- `target/surefire-reports/cn.qinghe.campus.pickup.PickupVoucherServiceTest.txt`

---

## 五、数据库迁移验证

V15 建表脚本随 V1–V15 全量在本机 MySQL 按数字版本顺序执行验证：15 个脚本全部 `OK`，`pickup_vouchers` 表的主键、唯一约束（`order_id`）、复合索引、双外键（`delivery_orders`、`users`）与 CHECK 约束均正确生成。
