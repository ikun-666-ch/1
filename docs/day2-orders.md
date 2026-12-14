# Day 2 校园代取核心业务与 Swagger 联调

## 分层与约束

用户端订单入口在 `CustomerController`。本人订单列表和总数通过 `CustomerOrderMapper` 查询，输出 `CustomerOrderPage` 和 `CustomerOrderItem`。归属条件来自已鉴权会话，对任何角色均限制到本人的订单。筛选值先由业务层校验，再由 MyBatis 绑定参数。列表保持原有 JSON 字段，省略取件码、备注及其他订单信息。

下单、付款、认领、取送、取消和确认由 `DispatchService` 保持现有事务与状态机约束。并发调度先取 MySQL 的调度行锁，随后根据最新数据保存订单、路线、事件和统计版本。订单取消保留审计状态及退款流水。

## Swagger 调试顺序

使用独立的示例测试库，配置 `APP_DATASET=example`、`ALLOW_EXAMPLE_DATA=true`。开发中如需临时身份，另配置 `MOCK_LOGIN_ENABLED=true` 和独立的 `ADMIN_BOOTSTRAP_CODE`。启动后打开 `/docs`，使用 **Authorize** 填写相应账号的 Bearer 会话。请求路径、模型和状态码也可从 `/v3/api-docs` 查看。

| 场景 | 接口 | 校验 |
| --- | --- | --- |
| 登录 | POST `/api/auth/login` | 正式验证使用现有账号；临时身份只在独立测试库启用。 |
| 报价 | POST `/api/customer/orders/quote` | 传入合法取送点，如示例 `P1`、`D1`，核对距离、费用与版本。 |
| 下单 | POST `/api/customer/orders` | 携带 `Idempotency-Key`。首次返回订单，重发同键同内容获得原订单，异内容返回 409。 |
| 本人查询 | GET `/api/customer/orders?filter=all&limit=10&offset=0`；GET `/api/customer/orders/{id}` | 校验分页、总数与字段。其他用户查询详情返回 404。 |
| 付款 | POST `/api/customer/orders/{id}/mock-pay` | 使用模拟记账的独立环境；重复付款不重复扣款。 |
| 骑手审核 | POST `/api/courier-applications`；POST `/api/admin/courier-applications/{id}/review` | 骑手提交保留前导零的学号，管理员核对材料及申请版本。 |
| 骑手上线与认领 | POST `/api/couriers/me/location`、`/api/couriers/me/availability`、`/api/couriers/me/offers/{id}/claim`；GET `/api/couriers/me/route` | 使用已认证骑手与有效位置；付款后默认待认领；并发认领只允许一方成功。 |
| 取送与确认 | POST `/api/orders/{id}/pickup`、`/api/orders/{id}/start-delivery`、`/api/orders/{id}/deliver`；POST `/api/customer/orders/{id}/confirm` | 按路线下一停靠点执行；送达后由本人确认。 |
| 取消与退款 | POST `/api/customer/orders/{id}/cancel` | 取件前取消，对已付款订单执行一次退款；取件后返回 409。 |
| 双方评价 | POST `/api/customer/orders/{id}/reviews`；POST `/api/orders/{id}/reviews` | 订单确认完成后，用户和骑手各可评价一次。 |

请求参数不合法时返回 422，未知订单或不具备资源可见性时返回 404，状态或并发冲突时返回 409。接口联调中既核对 HTTP 响应，也核对测试库中的订单、路线与资金结果。完整参数见[订单业务 API](orders-api.md)。

## 回归验证

- `OrdersMysqlTest` 通过真实 HTTP 与独立 MySQL 运行完整状态链、越权、分页、订单字段、归属、并发、退款与故障回滚。
- 新增用例检查 `/v3/api-docs` 是否发布关键下单、认领和取送路径，并验证两页订单和跨账号隔离。
- 本轮按现有同源前端契约保留字段、过滤语义和状态返回。
