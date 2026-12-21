# Day7 测试报告：黑盒执行 + Web 自动化 + 性能测试 + 缺陷管理与汇总

> 执行日期：2026-12-20　执行分支：`ych/day6-day7-complete`　被测版本：`campus-parcel 0.4.0`（测试标记 `v0.4.0-day6-day7-test`）
> 环境：隔离测试栈（MySQL 8.0.42:3307、Redis 7.2.5:6380 db15/db0、S3 兼容存储 s3rver:9000、应用 :8000，`CACHE_BACKEND=redis`），详见 `DAY6-REPORT.md` 与 `testing/README.md`。

## 1. 黑盒测试执行（30 条，逐条回填）

- 用例来源：`testing/blackbox/blackbox-cases.csv`（30 条，Day6 设计）；执行器：`testing/blackbox/run_blackbox.mjs`（Node 20 内置 `fetch/FormData`，按 CSV 顺序调用真实服务并回填「实际结果 / 执行状态 / 缺陷编号」）。
- 执行命令：`node testing/blackbox/run_blackbox.mjs --base http://127.0.0.1:8000 --admin-code <ADMIN_BOOTSTRAP_CODE>`
- **结果：30 条全部执行，通过 29 条、偏差 1 条、失败 0 条；通过率 100%（含偏差）/ 严格通过率 96.7%。** 汇总见 `testing/blackbox/blackbox-summary.json`。

| 重点关注项 | 用例 | 实测结果 |
|---|---|---|
| 游客/未登录访问 | BB-006、BB-009 | 401「请先登录」（无 token 访问 `/api/me`、他人订单详情） |
| 失效 token | BB-007 | 401「登录已失效」 |
| 普通用户越权访问管理员接口 | BB-008 | 403「需要管理员权限」 |
| 他人文件/订单不可见 | BB-018、BB-027 | 均返回 404「文件不存在」/「订单不存在」，不泄露存在性 |
| 非法的文件 id | BB-019 | 404「文件不存在」 |
| 文件类型与用途限制 | BB-010~013 | txt 附件 201（`content_type=text/plain`）；头像传 pdf 422「头像仅支持…」；exe 422「不支持的文件类型…」；路径穿越 422「文件名格式无效」 |
| 文件大小边界 | BB-014、BB-015 | 空文件 422「…非空文件」；1,048,577 字节文件被拦截，但返回 **413** 而非 422 → 偏差，登记 **DEF-001** |
| 缓存一致性 | BB-016、BB-017、BB-030 | 元数据两次响应完全一致（首次回源、二次命中 Redis）；删除 204 后 GET 404（缓存同步失效）；统计接口二次 `cache_hit=true` |
| 并发/限流/幂等 | BB-022、BB-028、BB-029 | 同一用户第 21 次上传 429「操作过于频繁，请稍后再试」；重复支付 200 且 `version`/`paid_at` 不变、扣款流水仅 1 条；余额不足 409「钱包余额不足，请先充值」 |
| 参数校验 | BB-004、BB-005、BB-021、BB-023、BB-024 | 空参/超长密码 422；预览链接 10s 被 422 拦截（30–900s）；`limit=0`、`offset=-1` 均 422 |

- 说明：首次执行时 BB-010 用例脚本误用 `README.md`（`.md` 不在白名单，服务正确返回 422）导致 BB-016/017 连锁失败；已将用例输入修正为 `readme.txt` 并补全失败时 detail 输出后重跑，服务端行为无需调整。

## 2. Web 自动化（Selenium）

- 脚本：`testing/selenium/web_flow.py`（Selenium 4.55 + Chrome 158.0.8127.110 / chromedriver 158.0.8127.107，无头模式），针对真实前端 `/files`（`admin/files.html` + `files-app.js`），不使用假页面。
- 特性：测试账号由脚本自动注册；每步失败自动截图到 `testing/selenium/screenshots/`；结果输出 `selenium-report.md/.json` 与逐步 txt；退出码区分成功/失败，可重复回归。脚本内置两处环境兼容处理（`localhost`→`127.0.0.1`、Chrome `--remote-debugging-pipe`）。
- **结果：12/12 通过**（`testing/reports/selenium-report.md`、`selenium-report.json`，最终截图 `testing/selenium/screenshots/20261220-193916-final.png`）：

| 步骤 | 结果 | 关键断言 |
|---|---|---|
| 打开 `/files` 展示登录表单 | PASS | 未登录渲染 `#files-login` |
| 错误密码登录被拒绝 | PASS | toast「账号或密码错误」，仍停留登录表单 |
| 正确账号登录进入文件管理 | PASS | 上传表单可见，token 写入 sessionStorage，空列表「没有文件」 |
| 上传合法 txt 文件成功 | PASS | toast「上传成功」，列表新增 32 位 id，展示文件名/用途/类型 |
| 不支持扩展名在上传前被拦截 | PASS | 前端校验 toast「仅支持 png、jpg、jpeg、webp、pdf、txt」，列表条数不变 |
| 头像用途上传 txt 被拦截 | PASS | toast「头像仅支持图片格式」 |
| 按用途筛选文件列表 | PASS | avatar 筛选为空，切回 attachment 恢复 1 条 |
| 生成签名预览链接 | PASS | toast「预览链接已生成」，捕获到带签名参数的预签名 URL |
| 下载文件内容完整 | PASS | 下载 Blob 大小与上传字节数一致（37 字节） |
| 刷新后会话与列表保持一致 | PASS | sessionStorage 会话保持，列表 id 不变 |
| 缓存一致性与下载安全头校验 | PASS | 两次元数据响应完全一致（二次命中 Redis）；下载 200、含 `attachment` 与 `nosniff` |
| 删除文件后列表与缓存同步失效 | PASS | 确认删除后 toast「已删除」→ 列表为空 → 刷新仍为空 → 元数据请求 404 |

- 浏览器控制台仅出现预期内的 401（错误密码步骤）与 404（删除后验证缓存失效步骤）两类业务日志。

## 3. 性能测试（JMeter 5.6.3 非 GUI）

- 脚本：`testing/jmeter/perf_plan.py`：自动注册压测用户、上传样本文件并预热缓存 → 生成 4 个 `.jmx`（`testing/jmeter/plans/`）→ 调用 JMeter 执行（JTL 在 `testing/jmeter/results/`）→ 解析输出 `testing/reports/performance-report.md`、`performance-summary.json`。
- 配置：login / list / upload 各 **20 线程 × 10 次**（ramp-up 2s），cache-hit **40 线程 × 10 次**；上传场景通过 CSV 为 20 个线程分配 20 个用户令牌（每个用户 10 次 < 20 次/分钟限流），总样本 1000 次。
- 数据库慢日志：压测期间开启 `slow_query_log=ON`、`long_query_time=0.05s`、`log_output=TABLE`，压测后 `mysql.slow_log` 记录数 **0 条**。

| 场景 | 并发与循环 | 样本 | 平均(ms) | P50 | P95 | P99 | 最大 | 吞吐(req/s) | 错误率 | Redis hits 增量 | MySQL Com_select 增量 |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| POST /api/auth/login（登录） | 20 × 10 | 200 | 4299.8 | 4261 | 6129 | 6347 | 6474 | 4.3 | **5.5% (11/200, 500)** | 0 | 190 |
| GET /api/files?limit=10&offset=0（列表） | 20 × 10 | 200 | 3.8 | 3.0 | 5.0 | 9.0 | 70 | 110.9 | 0.0% | 0 | 601 |
| POST /api/files（multipart 上传） | 20 × 10 | 200 | 272.4 | 278 | 440 | 454 | 465 | 47.3 | 0.0% | 200 | 401 |
| GET /api/files/{id}（缓存命中） | 40 × 10 | 400 | 4.3 | 3.0 | 12.0 | 35.0 | 70 | 216.3 | 0.0% | 399（misses 5） | 801 |

### 瓶颈定位与结论

1. **登录（最主要瓶颈，已登记 DEF-002）**：20 并发下平均 4.3s、P95 6.1s、吞吐仅 4.3 req/s。日志显示 11 个请求报 `HikariPool-1 - Connection is not available, request timed out after 5006ms (total=4, active=4, idle=0, waiting=15)`。根因：`IdentityService.passwordLogin` 为 `@Transactional`，在持有连接（`SELECT … FOR SHARE`）期间执行 `AccountPasswords.derive` 的 **PBKDF2WithHmacSHA256 600,000 次迭代**（CPU 密集，单次约 0.7–1s），而 Hikari `maximum-pool-size=4`、`connection-timeout=5000ms`，连接被长期占满后等待超时。同配置此前 2 次压测为 0 错误（avg≈3.8s、P95≈5.2s、4.9 req/s），本次在慢日志开启下复现 11 个 500，说明问题处于连接池边界、具间歇性。**优化建议**：密码校验移出事务（先查用户并校验密码，通过后再开启事务写 `login_sessions`）；按 CPU 核数评估扩大连接池；对登录接口做限流/排队；不建议降低 PBKDF2 迭代次数。
2. **列表（MySQL 路径）**：P95 5ms、110.9 req/s、0 错误；每请求 3 次 SELECT（鉴权 `login_sessions JOIN users`、`stored_files` 分页、总数统计），命中 `stored_files_owner_idx(owner_id, created_at)` 与 `stored_files_category_idx(owner_id, category, created_at)`，压测期间无慢查询。
3. **上传**：平均 272ms、P95 440ms、47.3 req/s、0 错误（20 用户各 10 次未触发 429）；耗时主要在 S3 兼容存储写入（测试环境为单进程 s3rver，弱于生产 MinIO 集群），限流检查命中 Redis（+200 hits）。
4. **缓存命中**：Redis `keyspace_hits` 增量 399/400（99.75%），元数据不再回源 MySQL；吞吐 216 req/s（40 线程）、P95 12ms。与列表接口 P95（5ms）接近，说明在当前数据量下主键/索引点查本身已足够快，缓存的主要收益是降低数据库负载与削峰；剩余每请求约 2 次 SELECT 为鉴权等固定开销，**下一步可将会话鉴权结果做短 TTL 缓存**、对不存在文件 id 增加短 TTL 负缓存防穿透。
5. **慢 SQL 结论**：压测全程 `mysql.slow_log`（阈值 50ms）0 条，`Slow_queries` 增量 0，未发现慢 SQL；系统瓶颈集中在登录的 CPU/连接池配置与上传的外部存储 I/O。

## 4. 缺陷管理与回归

- 登记表：`testing/reports/DEFECTS.csv`；分级：Blocker / Critical / Major / Minor。流程：Blocker/Critical 立即修复并回归；Major 记录根因、影响与修复方案排期；Minor 标记「待优化」不阻塞交付，同时同步用例与接口文档。

| 编号 | 级别 | 模块 | 问题 | 状态 | 回归结果 |
|---|---|---|---|---|---|
| DEF-001 | Minor | 文件管理 | 超过 1 MiB 上传返回 413 而非接口约定的 422（拦截本身生效） | 待优化 | 未修复；黑盒 BB-014 记为「偏差」 |
| DEF-002 | Major | 登录鉴权 | 高并发登录时 Hikari 连接池耗尽，11/200 请求 5s 超时返回 500（根因：事务内 PBKDF2 60 万次迭代 + 连接池 4 连接） | 待优化 | 未修复；已记录于 JTL/log 与性能报告 |

- 本轮无 Blocker / Critical 缺陷；其余 29 条黑盒用例、45 条接口断言、12 步 Web 自动化、136 个自动化测试（含覆盖率与变异门禁）全部通过。

## 5. 测试报告汇总与硬指标达成

| 指标 | 要求 | 实测 | 结论 |
|---|---|---|---:|
| JaCoCo 行/分支覆盖率（7 个重点类） | ≥ 95% | 7 个类行、分支均 **100%** | 达成 |
| 全仓库行覆盖率（参考） | — | 93.1%（1855/1993） | 参考 |
| PIT 变异杀死率 | ≥ 90% | **97.6%**（124/127：KILLED 123 + TIMED_OUT 1，SURVIVED 3） | 达成 |
| 接口自动化（Postman/Newman） | 全通过 | 45 请求 / 45 断言通过，0 失败（5.8s，平均 111ms） | 达成 |
| 黑盒用例执行 | 逐条回填 | 30 条：通过 29、偏差 1、失败 0（含偏差通过率 100%） | 达成 |
| Web 自动化（Selenium） | 可重复回归、失败截图 | 12/12 通过，失败自动截图机制已验证 | 达成 |
| 性能测试（JMeter） | 4 场景指标完整 | 4 场景 1000 样本完成；3 场景 0 错误，登录 5.5% 错误 → DEF-002 | 已定位瓶颈 |
| 缺陷分级管理 | 分级 + 回归 | 2 项：Major 1、Minor 1，均含根因/建议/回归说明 | 达成 |

## 6. 脚本与报告归档、版本标记

- 脚本：`testing/blackbox/run_blackbox.mjs`、`testing/selenium/web_flow.py`、`testing/jmeter/perf_plan.py`、`testing/postman/campus-parcel.postman_collection.json`（+ `fixtures/`）。
- 报告与证据：`testing/reports/{DAY6-REPORT.md,DAY7-REPORT.md,DEFECTS.csv,postman-report.json,postman-report.xml,selenium-report.md,selenium-report.json,performance-report.md,performance-summary.json}`、`testing/reports/jacoco/`、`testing/reports/pit/`、`testing/jmeter/plans/`、`testing/jmeter/results/*.jtl`、`testing/selenium/screenshots/`。
- 分支与版本：变更提交至 `ych/day6-day7-complete`，PR 合并到 `dev`；测试版本标记 **`v0.4.0-day6-day7-test`**。
- 复现说明：`testing/README.md`（环境准备、各套件执行命令、结果查看位置）。
