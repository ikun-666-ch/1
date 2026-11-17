# Java 21 + Spring Boot + MySQL

已有学生认证、14 位学号、会话鉴权、事务审核、唯一学号、审计、可选 Redis 聚合统计已迁移为 Java。完整订单业务尚未完成。模拟登录默认关闭，不存在默认管理员密码；学校 SSO 与号码服务未接入。

```bash
mvn -f backend/pom.xml package
# 由运行环境设置 MYSQL_URL、MYSQL_USER、MYSQL_PASSWORD
java -Xms128m -Xmx384m -jar backend/target/campus-parcel-0.4.0.jar
```

Flyway 自动应用 `src/main/resources/db/migration/` 的 MySQL 建表版本。开发时显式开启 `MOCK_LOGIN_ENABLED=true` 并提供至少 16 位的随机 `ADMIN_BOOTSTRAP_CODE`。模拟微信 code 不能证明学校身份。Swagger UI 在 `/docs`，OpenAPI 在 `/v3/api-docs`，健康接口为 `/health`。

```bash
# 需要 Docker，只创建/清理本脚本命名的临时 MySQL、Redis 容器
node scripts/java-check.mjs
```

脚本使用真实 MySQL 8.4，不用 H2/SQLite 替代。普通 `mvn test` 在未指定 `MYSQL_TEST_URL` 时跳过数据库集成类；脚本提供隔离的真实服务，校验重复审批、并发竞争、事务回滚与缓存版本。

保留了旧 API 的 snake_case 字段与路径，学号仍为字符串。只有管理员能读取完整申请材料，列表脱敏；缓存中不存权限或学生材料。号码服务只保留禁用的 Java 协议，未发起付费调用。
