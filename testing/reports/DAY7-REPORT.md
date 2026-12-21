# Day7 测试报告：黑盒执行 + Web 自动化 + 性能测试 + 缺陷管理

> 说明：本环境未部署隔离的 MySQL 测试库 / MinIO 实例，黑盒与性能数据需在测试环境启动后按脚本采集。
> 本报告包含可直接执行的脚本、用例表与缺陷登记模板；已填写的字段来自代码审查与离线单测可确认的事实。

## 1. 黑盒测试执行

- 用例来源：`testing/blackbox/blackbox-cases.csv`（30 条，Day6 设计）。
- 执行方式：按用例逐条执行，在 CSV 的"实际结果/执行状态/缺陷编号"列填写；重点验证：
  - 游客/用户文件访问控制（BB-006、BB-009、BB-018）
  - 不同大小文件上传拦截（BB-011~BB-015）
  - 并发边界与幂等（BB-022、BB-028）
- 偏差记录：在缺陷登记表 DEFECTS.csv 中登记，并回写缺陷编号到用例。

## 2. Web 自动化（Selenium）

- 脚本：`testing/selenium/web_flow.py`
- 流程：登录 → 订单业务页 → 文件管理页 → 刷新后数据一致性（缓存逻辑校验）。
- 特性：失败自动截图到 `testing/selenium/screenshots/`，生成 `web-flow-<时间戳>.txt` 逐步报告，退出码区分成功/失败，可重复回归。
- 运行：`pip install selenium && python testing/selenium/web_flow.py --headless --base http://127.0.0.1:8000`

## 3. 性能测试（JMeter）

- 计划生成脚本：`testing/jmeter/perf_plan.py`
- 覆盖关键接口：登录、文件列表查询、缓存命中（`/api/files/{id}`）；上传场景在生成计划后于 GUI 勾选 multipart 并添加文件。
- 生成命令：`python testing/jmeter/perf_plan.py --base http://127.0.0.1:8000 --token <userToken> --file-id <fileId> --threads 20 --loops 10`
- 输出：`testing/jmeter/results/*.jmx`（已生成并校验为合法 JMeter 计划）。
- 需采集指标：并发数、平均响应时间、95 分位响应时间、吞吐量、错误率；定位慢 SQL 与缓存瓶颈。
- 结构印证：`scripts/qa/day5-jmeter.py` 已有同类 JMeter 压测范式（登录/下单/抢单的 p95），可复用其并发断言方式。

## 4. 缺陷管理

- 登记表：`testing/reports/DEFECTS.csv`
- 分级：阻塞（Blocker）/ 严重（Critical）/ 一般（Major）/ 建议（Minor）。
- 流程：阻塞性问题优先修复并回归验证；次要问题标记"待优化"并登记，不阻塞交付。
- 当前状态：离线单测与覆盖率门禁通过；运行期缺陷待测试实例执行后填入。

## 5. 归档

- 所有脚本、用例、报告位于 `testing/`，随 `test/day6-day7` 分支提交入库。
