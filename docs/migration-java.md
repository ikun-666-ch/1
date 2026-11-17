# Java/MySQL 迁移记录

## 对应替换

| 原实现 | 当前实现 |
| --- | --- |
| Python / FastAPI | Java 21 / Spring Boot |
| SQLAlchemy / SQLite | Spring JDBC / MySQL 8.4 / Flyway |
| NetworkX Dijkstra | Java 优先队列 Dijkstra、完整道路几何 |
| OSMnx 下载与 GraphML | Java HTTP Overpass、原始 OSM/GraphML XML 解析 |
| Shapely/pyproj 手绘建图 | JTS 交点切分、局部米制投影 |
| NumPy 仿真随机数 | Java SplittableRandom |
| Matplotlib | Java2D PNG 图表 |
| Redis Python 客户端 | Spring Data Redis / Lettuce |
| pytest | JUnit 5 + 真实 MySQL/Redis 集成测试 |

保留 HTML/JS 前端和 Node 前端构建/测试编排。Java 路由、仿真、建图、图表不调用外部解释器，也不依赖旧运行环境。旧代码可在 Git 历史的 `2041352` 等提交查看。

## 兼容与对照

- 保留认证相关 API 路径、snake_case 字段、状态码、14 位字符串学号、人工核验与禁用号码服务。
- MySQL 下使用条件更新、唯一索引与 InnoDB 事务，验证重复学号回滚及并发审核单赢家。
- 冻结旧路网与订单流/结果，仅作为 JSON/GraphML 测试数据。Java 重放 3 种子 × 3 策略的 9 组记录，距离、平均/最大送达与 CV 在 `1e-6` 容差内一致。
- 新 Java 随机生成器和新的手绘建图生成不同实验输入。相同种子不等于相同订单流，不能据新旧聚合值差异断言算法变好或变坏。
- 新手绘网为 25 个节点，去除了旧投影下近重合边界点造成的多余节点；真实 OSM 快照仍保持 360/1,078，不编造或猜测驿站坐标。

## 数据与部署边界

本仓库未发现真实已部署业务库，未删除或导入真实用户数据库。MySQL Flyway 创建结构不是历史数据迁移工具；若另有旧数据，需另外备份、映射和验证。

Java JAR 能提供静态管理页、认证与完整模拟订单业务 API，根地址管理端已接入同源业务API，浏览器示例通过独立模式保留。Sites 只发布静态预览，不运行 Java/MySQL。用户服务器尚未连接或部署。
