# 性能测试结果（JMeter 5.6.3 非 GUI 模式）

- 执行时间：2026-12-20T19:49:41
- 目标服务：http://127.0.0.1:8000
- 压测配置：login/list/upload 各 20 线程、cache-hit 40 线程，每线程循环 10 次，ramp-up 2s
- 样本文件 id：`9fea0c541f5844e29980f387334abfbd`

| 场景 | 并发与循环 | 样本数 | 平均(ms) | P50(ms) | P95(ms) | P99(ms) | 最大(ms) | 吞吐量(req/s) | 错误率 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| POST /api/auth/login（登录，JSON） | 20 线程 × 10 次 | 200 | 4299.8 | 4261.0 | 6129.0 | 6347.0 | 6474.0 | 4.3 | 5.5% (11/200) |
| GET /api/files?limit=10&offset=0（文件列表，走 MySQL） | 20 线程 × 10 次 | 200 | 3.8 | 3.0 | 5.0 | 9.0 | 70.0 | 110.9 | 0.0% (0/200) |
| POST /api/files（multipart 上传，多用户轮转令牌） | 20 线程 × 10 次 | 200 | 272.4 | 278.0 | 440.0 | 454.0 | 465.0 | 47.3 | 0.0% (0/200) |
| GET /api/files/{id}（文件元数据，命中 Redis 缓存） | 40 线程 × 10 次 | 400 | 4.3 | 3.0 | 12.0 | 35.0 | 70.0 | 216.3 | 0.0% (0/400) |

## 资源与缓存观测

- **login**：Redis keyspace_hits 增量 0、misses 增量 0；MySQL Com_select 增量 190、Slow_queries 增量 0；错误分布 500×11
- **list**：Redis keyspace_hits 增量 0、misses 增量 0；MySQL Com_select 增量 601、Slow_queries 增量 0
- **upload**：Redis keyspace_hits 增量 200、misses 增量 0；MySQL Com_select 增量 401、Slow_queries 增量 0
- **cache-hit**：Redis keyspace_hits 增量 399、misses 增量 5；MySQL Com_select 增量 801、Slow_queries 增量 0
