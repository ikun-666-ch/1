# 测试套件说明（Day6 / Day7）

本目录包含校园快递代取系统的测试脚本、用例、压测计划与测试报告。所有脚本均可重复执行，报告中的数字均来自真实运行。

## 目录结构

```
testing/
├── README.md                     # 本说明
├── blackbox/
│   ├── blackbox-cases.csv        # 30 条黑盒用例（含实际结果/状态/缺陷编号回填）
│   ├── run_blackbox.mjs          # 黑盒用例执行器（Node 20+ 内置 fetch/FormData）
│   └── blackbox-summary.json     # 最近一次执行汇总
├── postman/
│   ├── campus-parcel.postman_collection.json  # Collection v2.1，45 个请求
│   └── fixtures/                 # qa-upload.txt / payload.exe / empty.txt
├── selenium/
│   ├── web_flow.py               # 真实文件管理页 /files 的 Web 自动化回归
│   └── screenshots/              # 最终截图 + 失败自动截图 + 逐步 txt
├── jmeter/
│   ├── perf_plan.py              # 生成 4 个场景 .jmx 并调用 JMeter 执行、解析 JTL
│   ├── plans/                    # login / list / upload / cache-hit 计划
│   └── results/                  # .jtl 原始结果、upload-tokens.csv（不入库）
└── reports/
    ├── DAY6-REPORT.md            # 环境、单测、覆盖率、PIT、接口、黑盒设计
    ├── DAY7-REPORT.md            # 黑盒执行、Web 自动化、性能、缺陷、汇总
    ├── DEFECTS.csv               # 缺陷登记与分级
    ├── jacoco/                   # jacoco.csv / jacoco.xml
    ├── pit/                      # mutations.csv / index.html
    ├── postman-report.{json,xml}
    ├── selenium-report.{md,json}
    └── performance-report.md / performance-summary.json
```

## 被测环境（隔离测试栈）

| 组件 | 地址 / 库 | 备注 |
|---|---|---|
| MySQL 8 | `127.0.0.1:3307`，库 `qinghe_test`、`qinghe_wallet_test`、`qinghe_e2e` | 账号 `qinghe_test/testpass123`，排序规则用默认 `utf8mb4_0900_ai_ci`；root 无密码（仅本地） |
| Redis 7 | `127.0.0.1:6380` | 单测 db `15`，联调应用 db `0` |
| 对象存储 | `127.0.0.1:9000`，桶 `campus-files-test` / `campus-files-e2e` | S3 兼容服务（s3rver），凭据 `S3RVER/S3RVER`；应用通过 MinIO SDK 走 S3 协议 |
| 应用 | `http://127.0.0.1:8000` | `java -Xmx384m -jar backend/target/campus-parcel-0.4.0.jar` |

应用联调实例所需环境变量：

```bash
export MYSQL_URL='jdbc:mysql://127.0.0.1:3307/qinghe_e2e?allowPublicKeyRetrieval=true&useSSL=false&serverTimezone=UTC&characterEncoding=UTF-8'
export MYSQL_USER='qinghe_test' MYSQL_PASSWORD='testpass123'
export REDIS_URL='redis://127.0.0.1:6380/0' CACHE_BACKEND='redis'
export MINIO_ENABLED='true' MINIO_ENDPOINT='http://127.0.0.1:9000' MINIO_ACCESS_KEY='S3RVER' MINIO_SECRET_KEY='S3RVER'
export MINIO_BUCKET='campus-files-e2e' MINIO_CREATE_BUCKET='true'
export WALLET_ENABLED='true' MOCK_LOGIN_ENABLED='true' ADMIN_BOOTSTRAP_CODE='day6-admin-bootstrap-2026-xyz'
export APP_DATASET='example' ALLOW_EXAMPLE_DATA='true' PORT='8000'
export FILE_RATE_LIMIT_PER_MINUTE='20' FILE_CACHE_TTL_SECONDS='60' FILE_MAX_BYTES='1048576'
```

（以上为本地测试栈环境，`.test-env/` 目录不入库；可用任意 MySQL/Redis/S3 兼容服务按相同端口与库名搭建。）

## 1. 单元测试、覆盖率与变异测试

```bash
source .test-env/env.sh        # 指向隔离 MySQL/Redis/S3 测试实例
cd repo/backend
mvn -B verify                  # 136 用例；JaCoCo report + check-95 门禁
mvn -B org.pitest:pitest-maven:mutationCoverage   # PIT 变异测试，门禁 ≥90%
```

- 报告：`backend/target/site/jacoco/`、`backend/target/pit-reports/`；归档在 `testing/reports/jacoco/`、`testing/reports/pit/`。
- 未配置外部实例时，依赖 MySQL/Redis/S3 的集成用例自动跳过，纯单测仍可离线通过。

## 2. 接口测试（Postman / Newman）

```bash
npm i -g newman
newman run testing/postman/campus-parcel.postman_collection.json \
  --env-var baseUrl=http://127.0.0.1:8000 \
  --env-var adminBootstrapCode=day6-admin-bootstrap-2026-xyz \
  --reporters cli,json --reporter-json-export testing/reports/postman-report.json
```

也可直接把集合导入 Postman 运行；集合内含 45 个请求，变量由集合/环境变量管理。

## 3. 黑盒用例执行

```bash
node testing/blackbox/run_blackbox.mjs \
  --base http://127.0.0.1:8000 --admin-code day6-admin-bootstrap-2026-xyz
```

- 逐条执行 `blackbox-cases.csv` 的 30 条用例，并把实际结果、执行状态、缺陷编号回填到 CSV 第 10–12 列，同时写出 `blackbox-summary.json`。
- 需在应用运行且测试栈就绪时执行；BB-022 会在分钟末自动等待以避开限流窗口翻转。

## 4. Web 自动化（Selenium）

```bash
python3 -m pip install selenium     # 需本机 Chrome 与对应 chromedriver（Selenium Manager 自动匹配）
python3 testing/selenium/web_flow.py --base http://127.0.0.1:8000 --headless
```

- 针对真实页面 `/files` 执行 12 步回归（登录、上传、前端拦截、筛选、预览、下载、刷新一致性、缓存与安全头、删除后缓存失效）。
- 每步失败自动截图至 `testing/selenium/screenshots/`，结果写入 `testing/reports/selenium-report.{md,json}`；退出码非 0 表示有失败。

## 5. 性能测试（JMeter）

```bash
JMETER_HOME=/path/to/apache-jmeter-5.6.3
python3 testing/jmeter/perf_plan.py --base http://127.0.0.1:8000 \
  --jmeter "$JMETER_HOME/bin/jmeter" --threads 20 --loops 10
```

- 脚本自动完成：注册压测用户 → 上传样本并预热缓存 → 生成 4 个场景计划（login/list/upload/cache-hit）→ 调用 JMeter 非 GUI 执行 → 解析 JTL 输出指标（样本数、平均/P50/P95/P99/最大、吞吐量、错误率、Redis keyspace hits 增量、MySQL Com_select 增量）。
- 产物：`testing/jmeter/plans/*.jmx`、`testing/jmeter/results/*.jtl`、`testing/reports/performance-report.md`、`performance-summary.json`。
- 可选：`--no-run` 只生成计划；用 `redis-cli`、`mysql` 客户端存在时自动采集资源增量。
