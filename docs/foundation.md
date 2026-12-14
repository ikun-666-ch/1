# 基础环境、文件存储与连通检查

现有 Spring Boot Web、MySQL、Flyway 与 Redis 配置继续使用。新模块使用 MyBatis 保存文件元数据，MinIO 存放对象，默认关闭，已有站点可以直接升级。Flyway V13 创建 `stored_files`，沿用现有 `users`，历史送达照片保留原存储方式。

## 启用私有桶

生产环境先创建私有桶，为应用账号授权指定桶和 `uploads/` 前缀的必要访问。配置 `MINIO_ENABLED=true`、`MINIO_ENDPOINT`、`MINIO_ACCESS_KEY`、`MINIO_SECRET_KEY`、`MINIO_BUCKET`，保持 `MINIO_CREATE_BUCKET=false`。启用后启动会校验桶可访问。应用只在明确开启自动建桶时创建缺失的桶，并保持桶的默认私有访问策略。

联调可使用容器覆盖配置。把 MinIO 测试凭据写入本机 `.env`，显式设定 `MINIO_CREATE_BUCKET=true` 后运行：

```sh
mvn -f backend/pom.xml package
docker compose -f compose.yaml -f compose.minio.yaml config --quiet
docker compose -f compose.yaml -f compose.minio.yaml up -d --build
```

MinIO 默认使用内部网络，Compose 联调账号使用容器初始化凭据。独立生产 MinIO 使用专用应用账号。Redis/MinIO 连接状态由管理员访问 `GET /api/admin/platform/status` 查看，返回 `up`、`down` 或 `disabled`。

## 基础接口与兼容

- `POST /api/files` 使用 multipart `file` 字段上传，不超过 1 MiB。
- `GET /api/files/{id}` 查询本人的文件元数据。
- `GET /api/files/{id}/download` 以附件方式读取本人的文件，其他账号返回 404。
- 新 JSON 成功接口使用 `{"data": ...}`；全局异常沿用 `{"detail": "..."}`。现有用户、骑手和管理页面的业务返回结构不变。
- 同源部署无需跨域配置。独立预览端可通过 `CORS_ALLOWED_ORIGINS` 登记明确的来源，逗号分隔。跨域只允许预检放行，请求接口仍要求 Bearer 和服务端权限校验。

## 验证

`FileStorageMysqlTest` 需要隔离服务：`MYSQL_TEST_URL`、`MYSQL_TEST_USER`、`MYSQL_TEST_PASSWORD`、`REDIS_TEST_URL`，以及 `MINIO_TEST_ENDPOINT`、`MINIO_TEST_ACCESS_KEY`、`MINIO_TEST_SECRET_KEY`。测试连接真实 MySQL、Redis 和 MinIO，验证建桶、上传下载、归属权限与来源白名单。
