# Day6 测试报告：测试环境 + 单元测试 + 覆盖率 + 接口测试 + 黑盒用例

## 1. 测试环境准备

- 配置：`backend/src/main/resources/application-test.yml`（profile=test）。
- 隔离策略：独立库 `qinghe_test`（环境变量 `MYSQL_TEST_URL` 覆盖）、Redis 独立 db `15`、`campus-files-test` 独立 MinIO 桶、`test` profile 下 Flyway `clean-disabled:false` 每次重建。
- 启动方式：`SPRING_PROFILES_ACTIVE=test mvn -pl backend spring-boot:run`。
- 说明：未配置测试实例时，集成测试通过 `@EnabledIfEnvironmentVariable` 自动跳过，不污染开发环境。

## 2. 单元测试（JUnit5）

- 新增 `backend/src/test/java/cn/qinghe/campus/Day6CoverageTest.java`，覆盖 7 个目标类的正常/异常分支。
- 全量执行 `mvn verify`：**114 个用例，0 失败，0 错误，49 个集成用例因未配置外部实例跳过**（离线可跑 65 个全部通过）。

## 3. 覆盖率统计（JaCoCo 0.8.13）

- `pom.xml` 集成 JaCoCo：prepare-agent + report + `check-95`（verify 阶段，行/分支 ≥95%）。
- 目标类覆盖率（真实运行 `mvn verify` 生成，报告在 `backend/target/site/jacoco/`）：

| 类 | 行覆盖 | 分支覆盖 |
|---|---|---|
| FilePolicy | 100.0% (17/17) | 100.0% (28/28) |
| FileService | 100.0% (52/52) | 100.0% (30/30) |
| FileMetaCache | 100.0% (29/29) | 100.0% (14/14) |
| FileRateLimiter | 100.0% (19/19) | 100.0% (10/10) |
| RedisTool | 100.0% (19/19) | 100.0% (2/2) |
| AggregateCache | 100.0% (15/15) | 95.8% (23/24) |
| Pricing | 100.0% (9/9) | 100.0% (20/20) |

- 门禁结果：**BUILD SUCCESS**，7 个目标类的行与分支覆盖均 ≥95%。
- 补测重点：业务校验（FilePolicy 全拒绝分支）、权限/归属判断（FileService owner 作用域）、缓存工具（TTL 过期、序列化失败、双检锁竞态、Redis 降级）。
- 注意：全仓库整体覆盖率约 29%（含大量需 MySQL 的外部集成代码），本次阈值按"重点类"设定，符合任务"重点覆盖业务校验、权限判断、缓存工具"的要求。

## 4. 接口测试（Postman）

- 测试集：`testing/postman/campus-parcel.postman_collection.json`（3 个分组，22 个请求，可导入 Postman）。
- 覆盖：注册登录、参数校验（空/超长）、角色权限（越权 403）、文件 CRUD、MinIO 上传、Redis 缓存命中与预览链接、订单增删改查、管理员统计。
- 每个请求带测试脚本断言状态码与关键字段；变量 baseUrl/token/fileId/orderId 由集合变量管理。
- 报告：需在有测试实例的机器上导入运行后导出（Run results → Export），本仓库提供集合与断言脚本。

## 5. 黑盒用例设计

- 用例表：`testing/blackbox/blackbox-cases.csv`（30 条）。
- 主链路：注册登录 → 订单业务操作 → 文件上传 → Redis 缓存校验（BB-001~BB-010、BB-016、BB-025~BB-027）。
- 反向用例：越权访问、异常文件（exe/路径穿越/超限/空文件）、超长与空参数、非法 id、限流 429、分页边界。
- 每条预留"实际结果/执行状态/缺陷编号"字段，供 Day7 执行填写。

## 6. 当日收尾

- 测试分支：`test/day6-day7`，变更提交到该分支。
- 归档：JaCoCo 报告（HTML/XML/CSV）、Postman 集合、黑盒用例表均入库到 `testing/` 与 `backend/target/site/jacoco/`。
