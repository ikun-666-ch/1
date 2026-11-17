# Java/MySQL 学生认证、Redis 与号码保护

## 认证与持久化

使用 Java 21、Spring Boot、Spring JDBC、MySQL 8.4（InnoDB）和 Flyway。学号为 14 位 ASCII 数字字符串，Java Validation/Jackson 拒绝数字类型、字母、全角数字和错误位数；MySQL 使用 `VARCHAR(14)`、ASCII collation 与 CHECK，保留前导零。

格式只允许提交申请，不证明本校学生身份。申请包括姓名、学院、学生证/在读证明类型与材料引用，管理员人工核对后明确确认。当前没有学校 SSO、证件上传、OCR 或自动学籍验证，材料编号不是验真凭证。

`student_identities.student_id` 唯一，申请本身不抢占已认证学号。审核使用 `status='pending' AND version=?` 条件更新，唯一学号、审核、审计和统计版本在同一事务内提交；冲突返回 409 并整体回滚。驳回后可重提，历史审计保留。

列表脱敏，只有管理员详情和申请人自己的申请可查看完整学号与材料引用。角色和账号状态逐次查 MySQL，不从 Redis 或浏览器授予权限。随机会话 token 只保存 SHA-256 哈希，支持过期与登出。

## 启动与接口

```bash
mvn -f backend/pom.xml package
# 在进程环境中设置 MYSQL_URL、MYSQL_USER、MYSQL_PASSWORD
# 开发模拟登录需显式设置 MOCK_LOGIN_ENABLED=true 和随机 ADMIN_BOOTSTRAP_CODE
java -Xms128m -Xmx384m -jar backend/target/campus-parcel-0.4.0.jar
```

默认端口 8000，`/docs` 提供 Swagger UI 的 Bearer 授权入口。模拟登录默认关闭；真实微信/学校授权未完成前，不把开发 code 当真实身份。没有默认管理员密码。

| API | 权限与用途 |
| --- | --- |
| POST `/api/auth/mock-login` | 显式启用的开发登录，不接受客户端角色参数 |
| POST `/api/auth/logout` | 当前 session 失效 |
| GET `/api/me` | 本人角色与脱敏认证状态 |
| POST `/api/courier-applications` | 本人提交/驳回后重提 |
| GET `/api/courier-applications/me` | 本人申请 |
| GET `/api/couriers/me/verification` | 仅已认证本校学生 |
| GET `/api/admin/courier-applications` | 管理员分页列表，学号脱敏 |
| GET `/api/admin/courier-applications/{id}` | 管理员完整资料与审计 |
| POST `/api/admin/courier-applications/{id}/review` | 管理员核验、版本检查、事务审批 |
| GET `/api/admin/stats` | 聚合统计，支持 Redis |
| GET `/api/admin/capabilities` | 能力状态，不暴露连接密钥 |

申请示例（仅测试）：

```json
{"student_id":"00000000000001","full_name":"测试同学","college":"测试学院","evidence_type":"enrollment_record","evidence_reference":"private-reference-001"}
```

审核：`{"decision":"approved","expected_version":1,"campus_student_verified":true}`。此标志表示管理员已完成核对，不是学校接口的验证结果。字段类型严格，不把字符串 `"true"` 当作布尔确认。

## Redis

`CACHE_BACKEND=redis` 和 `REDIS_URL` 启用；默认使用线程安全的进程内缓存。仅缓存统计计数，默认 TTL 15 秒，key 包含数据源标识哈希与 MySQL 内递增版本；业务写入与版本增加同事务。

认证权限、完整学号、材料和 token 不入缓存。Redis 读取、写入或连接失败返回缓存未命中，由业务回退 MySQL；不影响已提交的认证结果。能力接口区分“配置 Redis”和“实际可用”。本轮不把 Redis 当派单数据源或数据库唯一约束的替代品。

`compose.yaml` 中 Redis 上限 64MB、MySQL buffer pool 128MB、Hikari 连接池 4。MySQL 与 Redis 只在 Compose 内部网络，不发布宿主机端口；后端默认只绑定本机。实际高并发容量需根据业务负载压测。

## 号码保护

公开资料存在号码保护 API（含 AXB/700），但本项目没有开通号码资源或配置供应商密钥，不发起收费调用，不生成假的可拨打号码。

- https://help.aliyun.com/zh/pnp/support/faq
- https://api.aliyun.com/product/Dyplsapi
- https://help.aliyun.com/zh/pnp/product-overview/phone-number-protection-service-upgrade-notification

Java 的 `api/PrivacyNumbers.java` 提供 `bind/release` 协议与明确拒绝调用的禁用实现。服务商适配、订单授权、号码有效期、回调验签和释放需在实际开通后实现。

## 认证时序

```mermaid
sequenceDiagram
  participant S as 申请人
  participant A as Java Spring Boot
  participant D as MySQL InnoDB
  participant M as 管理员
  participant R as Redis
  S->>A: 14位字符串学号、姓名、学院、材料引用
  A->>D: 待审核申请
  M->>M: 核对本人及本校在读证明
  M->>A: 明确确认与expected_version
  A->>D: 条件更新、唯一学号、审计、统计版本（同事务）
  alt 冲突或过期审核
    A-->>M: 409，事务回滚
  else 成功
    A-->>M: 认证结果
    M->>A: 查询统计
    A->>R: 新数据库版本缓存
    alt 未命中或不可用
      A->>D: 查询聚合
      A->>R: 写入15秒缓存
    end
    A-->>M: 统计数据
  end
```

线上 Sites 仍为静态演示，未连接此 API。完整订单业务、真实登录和支付仍需后续阶段完成。
