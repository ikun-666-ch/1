# 本校学生认证、号码保护与 Redis

## 已实现的认证规则

学号按用户指定规则为 **14 位 ASCII 数字字符串**，不转换成整数，保留前导零。服务端 Pydantic、领域校验和 SQLite CHECK 都拒绝位数错误、字母、全角数字及数值类型输入；不擅自推断学校学号前缀编码。

格式合格只能提交申请，不能证明本校在读。申请同时填写本人姓名、学院、材料类型与材料引用编号。当前通过管理员线下/人工核对西安欧亚学院学生证或在读证明，再明确勾选确认后批准；没有接入学校学籍接口或 SSO，不会自动认证。

材料引用是用于对照线下/私有材料的编号，不是“已上传并验真”的证明。本轮未提供证件上传、OCR、人脸或学信网查询，不能把任意引用编号当作真实证明。

已认证学号在 `student_identities.student_id` 上有数据库唯一约束；不同账号可以先提交同学号申请，但第二次审批会因唯一约束失败并回滚，不会被恶意的未审核申请永久占用学号。列表掩码显示学号，管理员详情与申请人自己的详情才返回完整值。

审核同时写入审批结果、审核人、时间、当时版本和理由。每次审核必须提供 `expected_version`，通过条件更新拒绝并发重复审核，拒绝过期页面覆盖新结果。驳回后允许原账号更新材料重提，历史审核记录保留。

认证资格和账号停用状态始终查询数据库，不从 Redis 或浏览器存储授予权限。模拟管理员由环境中的随机启动码预置，客户端不能通过 `role=admin` 提权。

## 本地启动 API

```bash
uv sync --python 3.11 --extra test --extra redis

# 以下仅供开发。先生成自己的随机码，不把码写进源码或前端。
export MOCK_LOGIN_ENABLED=true
export ADMIN_BOOTSTRAP_CODE="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
export DATABASE_URL=sqlite:///data/application.db
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
```

API 文档：http://127.0.0.1:8000/docs 。默认关闭模拟登录；未配置真实登录时返回 503，不开放默认管理员口令。启动码属于开发模拟微信 code，不是真实微信授权码，也不验证学校身份。管理员使用启动时的随机码模拟登录，普通用户用自己的开发 code 登录，后续请求携带 `Authorization: Bearer <access_token>`。

Session token 随机生成，数据库只保存哈希与过期时间；登出删除 session。正式微信登录仍待接入。

| API | 权限与用途 |
| --- | --- |
| POST `/api/auth/mock-login` | 仅显式启用的开发模拟登录，不接受角色参数 |
| POST `/api/auth/logout` | 使当前 token 失效 |
| GET `/api/me` | 本人角色与脱敏学生认证状态 |
| POST `/api/courier-applications` | 本人提交/驳回后重提，严格 14 位学号 |
| GET `/api/courier-applications/me` | 仅本人申请 |
| GET `/api/couriers/me/verification` | 仅已认证的本校学生可访问 |
| GET `/api/admin/courier-applications` | 管理员分页列表，学号脱敏 |
| GET `/api/admin/courier-applications/{id}` | 管理员完整资料与审核历史 |
| POST `/api/admin/courier-applications/{id}/review` | 管理员核验、版本检查、唯一学号与事务审计 |
| GET `/api/admin/stats` | 管理员统计，支持 Redis 缓存 |
| GET `/api/admin/capabilities` | 当前已配置能力，明确标识号码服务未启用 |

申请示例（JSON 字符串学号，非真实个人信息）：

```json
{
  "student_id": "00000000000001",
  "full_name": "测试同学",
  "college": "测试学院",
  "evidence_type": "enrollment_record",
  "evidence_reference": "private-reference-001"
}
```

审核示例：`{"decision":"approved","expected_version":1,"campus_student_verified":true}`。该布尔值只表示管理员已经核对，不是自动查验结论。

## Redis 的实际使用范围

设置 `CACHE_BACKEND=redis` 和后端 `REDIS_URL` 后启用；未启用时使用线程安全的进程内 TTL 缓存。不要把 Redis 地址、认证凭据或管理员启动码放到前端。

```bash
export CACHE_BACKEND=redis
export REDIS_URL=redis://127.0.0.1:6379/0
export CACHE_TTL_SECONDS=15
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
```

- 当前缓存管理员统计（人数和申请状态计数），TTL 默认 15 秒；不缓存 token、完整学号、证件材料、真实电话或认证权限。
- 统计 key 包含数据库标识哈希和数据库内的递增版本号，避免不同环境互串。申请、审核与版本递增在同一事务内，旧版统计不会作为新版读取。
- Redis 连接/读取/写入失败时回退数据库，短连接超时不阻断认证事务；配置能力接口区分“配置 Redis”与“实际可用”，不会伪称连接成功。
- Redis 用于减少高并发重复统计聚合，不是派单数据源或锁的替代品。重复认证由数据库唯一约束和条件更新保证。
- SQLite 当前仍为单进程演示数据库，使用 WAL 与 busy timeout；Redis 不能解决 SQLite 大量并发写入瓶颈。后续完整订单高并发需按真实负载评估数据库，不声称生产 QPS。

`compose.yaml` 提供 Redis 与后端启动配置，Redis 不向宿主机发布端口，密码由 `REDIS_PASSWORD` 注入。使用随机 URL-safe 密码以避免 Redis URL 特殊字符问题；该文件及 Dockerfile 已做配置解析，但当前环境未做 Docker 镜像构建与 Compose 启动验收。

```bash
export REDIS_PASSWORD="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
# 模拟登录默认仍关闭；本地开发时按上文显式设置环境变量
 docker compose up --build
```

## 号码保护接入结论

公开资料能确认服务商存在号码保护 API（包括 AXB/700 模式），但“有 API”不代表本项目已取得可用号码。项目尚无服务商账号、开通资源或相关密钥，因此不发起收费 API，也不生成假的可拨打号码。

阿里云传统号码隐私保护公开说明仍涉及资源申请及审核暂停；OpenAPI 目录已有 `BindAxb700` 等接口。实际可开通模式、资源和资质以服务商为准，不能仅凭旧教程承诺能申请 AXB 号码。

- https://help.aliyun.com/zh/pnp/support/faq
- https://api.aliyun.com/product/Dyplsapi
- https://www.miit.gov.cn/jgsj/xgj/wjfb/art/2025/art_ec866a5d25304fcf8c82382c88dd68c2.html

`app/infrastructure/privacy_numbers.py` 提供订单级 `bind` / `release` 协议和未开通适配器；未开通时明确拒绝，不返回假号码。供应商适配、号码资源、回调验签、订单授权和到期释放需要后续在服务开通后实现。本轮不开放可收费的号码绑定接口，也不收集真实通话双方电话。

## 已验证与未上线部分

- Python 全套 75 项通过（使用临时真实 Redis，含 64 次请求、8 个线程的缓存读取与数据库版本失效验证）；这不是吞吐压测或生产容量承诺。
- 前端 32 项通过，包括学号位数、保留前导零、审核核验确认和旧示例学号迁移。
- 线上 Sites 仍是静态管理演示，新审核规则已进入预览；不会把浏览器里的演示审核同步成真实后台认证。
- 后端认证与 Redis 已可本地运行，但尚未部署公开 API，也未与在线管理页联调。订单、支付、小程序和真实学校身份接口继续按阶段实现。

## 认证时序

```mermaid
sequenceDiagram
  participant S as 申请人
  participant A as FastAPI
  participant D as SQLite
  participant M as 管理员
  participant R as Redis
  S->>A: 14位学号、姓名、学院、材料编号
  A->>A: 严格字符串/格式校验
  A->>D: 保存待审核申请
  M->>M: 人工核对本人和本校在读证明
  M->>A: 审核确认与expected_version
  A->>D: 条件更新申请、唯一学号、审计、统计版本（同事务）
  alt 重复学号或过期审核
    D-->>A: 冲突
    A-->>M: 409，整体回滚
  else 成功
    D-->>A: 提交
    A-->>M: 认证结果
    M->>A: 查看统计
    A->>R: 读取新数据库版本的统计缓存
    alt 缓存未命中或不可用
      A->>D: 聚合统计
      A->>R: 设置15秒TTL（失败不阻断）
    end
    A-->>M: 统计数据
  end
```
