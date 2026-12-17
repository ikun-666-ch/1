# 个人作业：文件模块 + Redis 业务增强（frx/file-cache）

对应作业二要求：个人负责模块的分析、设计、开发与单元测试（前端与后端），使用 Redis、MinIO，代码提交到小组仓库。
本分支基于 `origin/dev`，复用队友 ych 已经落地的私有 MinIO 上传/下载基础，再补全文件业务与 Redis 场景。

## 1. 模块边界与数据流

- 业务表：`stored_files`（V13 建表，V14 增加 `content_type`、`category` 与索引）。记录只保存 `owner_id` 与
  对象键；对象键不出现在任何 API 响应中。
- 存储：MinIO 私有桶，单对象上传使用服务端流式写入，禁止预签名上传；对象删除在数据库记录删除后执行。
- 访问：所有 `/api/files/**` 均经过现有 `Security` 拦截器，游客 401；每个查询带 `owner_id` 条件，越权返回 404。
- 预览：所有者请求短期预签名 GET URL（30–900 秒），链接可由所有者主动分享给游客；链接到期自动失效，
  不授予任何应用会话或权限。登录用户也可直接走带 Bearer 的下载接口。
- 文件类型：白名单 `png/jpg/jpeg/webp/pdf/txt`；`avatar` 用途额外限制为图片；拒绝路径字符、控制字符、
  未知扩展名和超大文件。服务端大小默认 1 MiB，可用 `FILE_MAX_BYTES` 调整（最大 10 MiB）。

```text
浏览器(/files) ──Bearer──> FileController ──> FileService ──> MinIO 私有桶
                                │               │
                                │               ├─> FileMapper（MySQL，所有者条件）
                                │               └─> FileMetaCache（Redis/DB 回退）
                                └─> FileRateLimiter（Redis 计数，本地降级）
```

## 2. 接口（Swagger `/docs` 可调试）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/files` | multipart 上传，`file` 必填，`category` 可选（默认 `attachment`） |
| GET | `/api/files?category=&limit=&offset=` | 本人文件分页列表（limit 1–50） |
| GET | `/api/files/{id}` | 本人文件元数据 |
| GET | `/api/files/{id}/preview-url?seconds=300` | 生成 30–900 秒的私有桶预签名预览链接 |
| GET | `/api/files/{id}/download` | 带 Bearer 的流式下载，响应 `private, no-store` |
| DELETE | `/api/files/{id}` | 删除本人文件记录与对象 |

返回体沿用 `ApiResult` 包装；错误沿用 `ApiException` 的 `{detail}` 结构（401/403/404/422/429/503）。

## 3. Redis 业务落地

不是只加连接，而是把 Redis 用在有业务价值的两个点，且都允许 Redis 不可用时降级：

1. **文件元数据热点缓存**（`FileMetaCache`）：缓存键 `file:meta:{owner}:{id}`，值 `Entry{file,missing}`。
   - 空结果写入短期 `missing` 标记，防缓存穿透；
   - TTL 增加 0–25% 抖动，防缓存雪崩；
   - 每个 key 的单飞锁（single-flight）合并并发回源，防缓存击穿；
   - 上传/删除后按 key 失效；身份、权限、所有者关系始终查 MySQL，不进缓存。
2. **接口限流**（`FileRateLimiter`）：上传和生成链接按用户、按分钟固定窗口计数，默认 20 次/分钟。
   Redis 使用 `INCR` + `EXPIRE` 原子化；Redis 不可用时退化为进程内计数，超出返回 429。

序列化：`RedisConfig` 提供 `jsonRedisTemplate`，key 用字符串序列化，value 用 `GenericJackson2JsonRedisSerializer`；
`RedisTool` 统一封装读取、写入、失效、计数，捕获 Redis 异常并返回安全默认值。

配置（`.env` / 环境变量）：

```text
MINIO_ENABLED=false
MINIO_ENDPOINT=
MINIO_ACCESS_KEY=
MINIO_SECRET_KEY=
MINIO_BUCKET=campus-files
MINIO_CREATE_BUCKET=false
FILE_MAX_BYTES=1048576
FILE_RATE_LIMIT_PER_MINUTE=20
FILE_CACHE_TTL_SECONDS=60
CACHE_BACKEND=redis
REDIS_URL=redis://127.0.0.1:6379/0
```

## 4. 前端

`/files`（由 `WebPages` 转发到 `files.html`）是移动端优先的个人文件管理页：
登录口令只经 `ApiClient` 进入当前标签页 `sessionStorage`（键 `qinghe-files-session-v1`），不写 `localStorage`；
上传前用相同的白名单做客户端校验；列表不显示 `object_key`；预览只展示短期链接，下载走带 Bearer 的同源请求。

## 5. 测试与验证

```bash
mvn -f backend/pom.xml test          # Java 单测；数据库集成类按环境变量跳过
npm ci && npm test                   # 前端 DOM/API 单测
mvn -f backend/pom.xml -DskipTests package
```

离线新增 `FileModuleUnitTest`（8 项）：文件类型/用途校验、上传写对象与元数据、缓存回源与空值标记、
JSON 序列化往返、限流阈值与 Redis 降级、删除所有者隔离与缓存失效、分页校验、RedisTool 异常降级。
前端新增 `tests/files-ui.test.js`（5 项）：上传校验、登录态、列表与筛选、预览链接/删除确认、下载鉴权。

真实服务联调需具备 MySQL/Redis/MinIO 的运行环境，设置
`MYSQL_TEST_URL`、`MINIO_TEST_ENDPOINT` 等变量后运行 `FileStorageMysqlTest`：
覆盖私有上传/下载、跨账号 404、CORS 预检、分类上传、分页、预览链接有效期、非法类型拦截与删除。
未设置这些变量时该集成类自动跳过，避免把“未验证”误报为“通过”。

## 6. 分支与合并

```bash
git fetch origin
git checkout -b frx/file-cache origin/dev
# 开发、测试、git diff --check
git add . && git commit -m "feat(files): add categorized private files and Redis cache/rate limit"
# 推送个人分支并向 dev 发起 PR；由仓库管理员合并
```
