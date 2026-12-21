# Day6 测试报告：测试环境 + 单元测试 + 覆盖率 + 接口测试 + 黑盒用例

> 执行日期：2026-12-20　执行分支：`ych/day6-day7-complete`　被测版本：`campus-parcel 0.4.0`（测试标记 `v0.4.0-day6-day7-test`）
> 所有数据均来自真实执行：JaCoCo/PIT 报告归档于 `testing/reports/jacoco/`、`testing/reports/pit/`，接口报告见 `testing/reports/postman-report.*`。

## 1. 测试环境准备

| 组件 | 隔离测试环境 | 说明 |
|---|---|---|
| MySQL | 8.0.42，`127.0.0.1:3307`，库 `qinghe_test`（单测）、`qinghe_wallet_test`、`qinghe_e2e`（联调） | 独立数据目录与 socket，排序规则 `utf8mb4_0900_ai_ci`；账号 `qinghe_test/testpass123` |
| Redis | 7.2.5，`127.0.0.1:6380`，测试 db `15`、联调应用 db `0` | 与开发实例完全隔离 |
| 对象存储 | S3 兼容服务 s3rver，`127.0.0.1:9000`，桶 `campus-files-test` / `campus-files-e2e` | 应用通过 MinIO SDK 的 S3 协议访问；因社区版 MinIO 需授权，改用同协议 S3 兼容服务，上传/预签名/删除行为一致 |
| 被测应用 | `java -Xmx384m -jar backend/target/campus-parcel-0.4.0.jar`，端口 `8000` | `APP_DATASET=example ALLOW_EXAMPLE_DATA=true WALLET_ENABLED=true MOCK_LOGIN_ENABLED=true CACHE_BACKEND=redis FILE_RATE_LIMIT_PER_MINUTE=20 FILE_CACHE_TTL_SECONDS=60`，管理员引导码 `ADMIN_BOOTSTRAP_CODE` |
| 测试配置 | `backend/src/main/resources/application-test.yml`（profile=test） | 数据源指向 `MYSQL_TEST_URL`、Redis 测试库、Flyway `clean-disabled:false` 每次重建；集成测试用 `@EnabledIfEnvironmentVariable` 门控，未配外部实例时自动跳过，不污染开发环境 |

- **测试数据初始化**：单测由 Flyway 迁移建表 + 各用例自建/自清数据；联调实例加载 `example` 数据集（含 POI `P1`/`D1`、管理员、钱包）；黑盒/Web/性能脚本动态注册带时间戳前缀的用户（`bb_*`、`sel_*`、`perf_*`），不依赖固定账号，可重复执行。
- **复现方式**：本地隔离栈脚本与命令见 `testing/README.md`（`.test-env/` 为本地环境目录，不入库）。

## 2. 单元测试（JUnit5 + Mockito）

- 新增/扩充测试类：
  - `Day6CoverageTest`（9 个）与 `Day6MutationKillTest`（10 个）：业务校验、权限归属、缓存 TTL 抖动、双检锁、降级与边界值；
  - `FileControllerTest`（6 个）：MockMvc 覆盖 upload/list/metadata/preview-url/download/delete 的正常与异常分支（含 `Content-Disposition: attachment`、`X-Content-Type-Options: nosniff`、`Cache-Control: private, no-store`）；
  - `MinioStorageTest`（2 个）：存储未启用降级 503、启用但缺端点/凭据快速失败。
- **全量 `mvn verify` 结果：136 个用例，0 失败，0 错误，0 跳过**（49 个依赖外置 MySQL/Redis/S3 的集成用例在测试栈就绪后亦全部真实执行）：

| 测试类 | 用例数 | 失败/错误/跳过 |
|---|---:|---|
| IdentityMysqlTest / OrdersMysqlTest / StudentVerificationMysqlTest / ProfileMysqlTest | 19 / 27 / 2 / 1 | 0 / 0 / 0 |
| FileStorageMysqlTest / WalletMysqlTest | 3 / 1 | 0 / 0 / 0 |
| Day6CoverageTest / Day6MutationKillTest / FileModuleUnitTest / PricingTest / FileControllerTest / MinioStorageTest | 9 / 10 / 10 / 2 / 6 / 2 | 0 / 0 / 0 |
| 其余（Planner/Geo/Cli/Amap/BusinessDataset/IdentityRules） | 44 | 0 / 0 / 0 |
| **合计** | **136** | **0 / 0 / 0** |

## 3. 覆盖率统计（JaCoCo 0.8.13）

- `backend/pom.xml` 集成 `jacoco-maven-plugin`：`prepare-agent` + `report`（test 阶段）+ `check-95`（verify 阶段按类门禁 LINE/BRANCH ≥ 95%）。
- **Day6 目标类覆盖率（真实 `mvn verify` 生成，报告在 `backend/target/site/jacoco/`，归档至 `testing/reports/jacoco/jacoco.{csv,xml}`）：**

| 类 | 行覆盖 | 分支覆盖 | 门禁 |
|---|---|---:|---|
| FilePolicy | 100.0% (17/17) | 100.0% (28/28) | PASS |
| FileService | 100.0% (52/52) | 100.0% (30/30) | PASS |
| FileMetaCache | 100.0% (29/29) | 100.0% (14/14) | PASS |
| FileRateLimiter | 100.0% (19/19) | 100.0% (10/10) | PASS |
| RedisTool | 100.0% (19/19) | 100.0% (2/2) | PASS |
| AggregateCache | 100.0% (15/15) | 100.0% (24/24) | PASS |
| Pricing | 100.0% (9/9) | 100.0% (20/20) | PASS |

- **门禁结果：BUILD SUCCESS**，7 个目标类行/分支覆盖率均为 **100%**，高于 ≥95% 要求。
- 全仓库参考口径：行覆盖 **93.1%**（1855/1993）、分支覆盖 **74.5%**（1356/1819）、方法覆盖 94.9%（540/569）；未达标部分主要是 CLI/地图/规划算法等非本次重点类与框架胶水代码，门禁按任务要求聚焦 7 个重点类。

## 4. 变异测试（PIT 1.19.1）

- 配置：`pitest-maven` + `pitest-junit5-plugin 1.2.2` + HTML/XML/CSV 报告；目标为上述 7 个类；门禁 `mutationThreshold=90`、`coverageThreshold=95`。
- **结果：127 个变异体，KILLED 123、TIMED_OUT 1、SURVIVED 3 → 杀死率 97.6%（124/127），门禁 BUILD SUCCESS（≥90%）。**
- 3 个存活变异位于 `FilePolicy.extension`（第 27 行边界）与 `AggregateCache.get/put`（第 31、39 行降级/内存清理分支），人工评估为等价变异或影响可忽略（异常降级路径行为不变），明细见 `testing/reports/pit/mutations.csv`。
- 补测手段（`Day6MutationKillTest`）：上传大小边界（1、1048576、1048577 字节）、文件名长度 116/117 边界与扩展名边界、列表分页极限（limit=1/50、offset）、缓存键 `file:meta:<owner>:<id>` 与 TTL 抖动区间、锁释放、限流窗口跨分钟切换、`writeValueAsString` 抛异常时 Redis 可用性标记等。

## 5. 接口测试（Postman + Newman）

- 集合：`testing/postman/campus-parcel.postman_collection.json`（Collection v2.1，可导入 Postman），夹具 `testing/postman/fixtures/`（`qa-upload.txt`、`payload.exe`、`empty.txt`）。
- **3 个分组共 45 个请求，45 条断言全部通过（0 失败），Newman 执行耗时 5.8s、平均 111ms。** 报告：`testing/reports/postman-report.json` / `postman-report.xml`。
- 覆盖内容：

| 分组 | 请求数 | 覆盖点 |
|---|---:|---|
| 01 注册登录与鉴权 | 15 | 注册 201、重复注册 409、非法用户名/超长密码 422、登录成功/密码错误 401、未登录 401「请先登录」、失效 token 401「登录已失效」、普通用户越权 403「需要管理员权限」、`/api/me`、登出、管理员 mock 登录 |
| 02 文件管理 | 17 | 上传 txt 正例、头像传 txt 422、exe 422、空文件 422、未登录 401、列表分页与反向参数（limit=0、offset=-1）、元数据首次读库+二次缓存命中、预览链接 300s 与 10s 拦截、下载响应头（attachment + nosniff + private no-store）、删除 204 及删除后 404 |
| 03 订单与钱包 | 13 | 报价、缺 `Idempotency-Key` 422、同键同内容幂等、同键异内容 409、支付/重复支付幂等、取消退款、余额不足 409、管理员统计 `cache_hit` |

- 复现命令：`newman run testing/postman/campus-parcel.postman_collection.json --env-var baseUrl=http://127.0.0.1:8000 --env-var adminBootstrapCode=<ADMIN_BOOTSTRAP_CODE> --reporters cli,json --reporter-json-export testing/reports/postman-report.json`。

## 6. 黑盒用例设计

- 用例表：`testing/blackbox/blackbox-cases.csv`，**30 条**，字段含用例编号/模块/标题/前置条件/步骤/输入/预期/优先级/类型/实际结果/执行状态/缺陷编号。
- 设计维度：
  - **正向主链路**（BB-001、010、016、020、025、026、028、030）：注册→登录→上传→元数据缓存→订单创建/列表/支付→管理员统计；
  - **权限与访问控制**（BB-006~009、018、019、027）：游客/失效 token/越权/他人文件与他人订单；
  - **文件校验与拦截**（BB-010~015）：类型白名单、头像限制、路径穿越、1 MiB 边界、空文件；
  - **缓存一致性**（BB-016、017、030）：首次回源、二次命中、删除后失效、统计缓存命中；
  - **并发与幂等边界**（BB-022、028、029）：上传限流第 21 次 429、支付幂等、余额不足；
  - **参数校验**（BB-004、005、021、023、024）：空参、超长、预览时长、分页边界。
- 执行结果与回填见 `testing/blackbox/blackbox-cases.csv` 与 `testing/blackbox/blackbox-summary.json`（Day7 报告第 1 节）。

## 7. 当日收尾

- 全部新增/修改文件提交到 `ych/day6-day7-complete` 分支并合并至 `dev`（见 `testing/reports/DAY7-REPORT.md` 归档说明）。
- 归档物：JaCoCo 报告（`testing/reports/jacoco/`）、PIT 报告（`testing/reports/pit/`）、Postman 集合与报告（`testing/postman/`、`testing/reports/postman-report.*`）、黑盒用例与执行器（`testing/blackbox/`）。
