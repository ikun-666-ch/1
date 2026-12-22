# 微信小程序用户端：技术栈与接口对接说明

负责模块：**用户端页面与接口对接，包括下单、查看配送进度、确认收货**（对应任务书分工）。
仓库目录：本分支 `che732/miniprogram-user` 下的 `miniprogram-user/`（可独立用微信开发者工具打开的原生小程序工程）。

## 1. 一句话定位

微信小程序原生前端 + 前后端分离的 RESTful 接口对接。小程序不实现路径规划算法、不存储业务数据、不计算价格，只负责**用户交互、接口编排、状态展示**；订单、计价、骑手调度、路网距离均由课程项目后端 `https://eurasia.help`（Spring Boot 3.5 / Java 21 / MySQL 8.4）提供。

## 2. 技术栈

| 层次 | 技术 |
| --- | --- |
| 框架 | 微信原生 MINA 框架：`WXML` 模板 / `WXSS` 样式 / `JS` 逻辑 / `JSON` 配置四件套，`App` 与 `Page` 生命周期，`tabBar` |
| 语言与模块化 | JavaScript (ES6+)，CommonJS `module.exports` / `require`；页面与工具层分离 |
| UI 组件 | `picker`（取送点选择）、`map` + `markers` / `polyline`（骑手位置与参考路径）、`onPullDownRefresh` 下拉刷新、错误态/加载态 |
| 网络 | `wx.request` 封装为 `utils/api.js`；Bearer token（JWT）鉴权、`Idempotency-Key` 幂等键、统一 `{data, error, message, action}` 错误包装、401/403 可行动引导 |
| 本地存储 | `wx.setStorageSync` 仅保存会话 token，不存业务数据 |
| 业务数据层 | `utils/store.js`：调用后端接口，把 snake_case 订单装饰成页面字段 |
| 纯逻辑层 | `utils/logic.js`：状态机映射、事件翻译、`wgs84ToGcj02` 坐标转换、载荷规范化，无 `wx` 依赖，可脱离小程序做单测 |
| 后端契约 | OpenAPI `/v3/api-docs`；Jackson 全局 `SNAKE_CASE`（请求体为 `pickup_poi_id` 等下划线字段）；HTTP + JSON |
| 工程化 | Node 单元测试、官方 `miniprogram-compiler` (wcc) 编译校验、真实接口链路校验 |

**分层原则**：页面 → `store.js`（业务数据）→ `api.js`（网络）；`logic.js` 为纯函数被页面与 store 共用。页面不直接发请求，换后端只改数据层。

## 3. 接口清单（真实线上服务）

| 功能 | 接口 |
| --- | --- |
| 登录 / 注册 / 会话 | `POST /api/auth/login`、`POST /api/auth/register`、`GET /api/me`、`GET /api/profile` |
| 账号门槛 | `PUT /api/profile/student-number`、`POST /api/profile/phone/challenge`、`POST /api/profile/phone/code` |
| 点位 | `GET /api/pois`（59 个真实点位；取件点固定 EU-CN 菜鸟驿站 / EU-SF 顺丰 / EU-JD 京东，送达点过滤后 50 个） |
| 下单 | `POST /api/customer/orders/quote`（服务端按路网距离计价）、`POST /api/customer/orders`（幂等键 + `pickup_poi_id` / `delivery_poi_id` / `pickup_code` / `note`） |
| 查看配送进度 | `GET /api/customer/orders`、`GET /api/customer/orders/{id}`（`order_events` 事件流）、`GET /api/customer/orders/{id}/tracking`（骑手位置、参考路径坐标、距离） |
| 确认收货 | `POST /api/customer/orders/{id}/confirm`；辅助：`.../pay`（钱包支付）、`.../cancel`、`GET /api/customer/summary` |

## 4. 三个核心功能的数据链路

1. **下单**：`GET /api/pois` 加载真实点位 → `picker` 选择取送点 → `POST .../quote` 由服务端计价（前端只展示，不传金额）→ `logic.orderPayload` 生成 snake_case 载荷 + 幂等键 → `POST .../orders`；未达账号门槛时 403 被翻译成「去账号设置」引导。
2. **查看配送进度**：`GET .../orders/{id}` 取 `order_events`，`eventLabel` 翻译成中文时间轴，`progressStage` 映射到六阶段进度条；`GET .../tracking` 取骑手位置与路径，因后端为 WGS84、微信 `map` 为 GCJ-02，用 `wgs84ToGcj02` 转换后以 `markers` / `polyline` 渲染；`onShow` + 下拉刷新重新拉取（拉模式，非 WebSocket 推送）。
3. **确认收货**：状态机 `canConfirm` 仅在 `delivered` 为真时显示按钮 → `POST .../confirm` → 订单进入已完成 → `/api/customer/summary` 统计刷新，形成下单 → 配送 → 确认的闭环。

## 5. 关键设计与难点

- **字段解耦**：后端 Jackson 全局 `SNAKE_CASE`，页面使用驼峰/短字段，由 `store.decorate()` 统一装饰，后端字段变动不影响页面。
- **一致性**：`Idempotency-Key` 防网络重试重复建单；`canConfirm` / `canCancel` 约束状态流转（已退款订单不可重复取消）；金额一律由服务端计算。
- **真实进度**：进度来自 `order_events` 事件流与 `/tracking`，不是本地模拟动画；叠加坐标系转换避免约 500 米偏移。
- **错误可行动**：401/403 统一包装成 `action`（student / phone），弹窗直达账号设置页，完成 14 位学号 + 手机滑块/短信验证门槛。

## 6. 验证

- `node tests/miniprogram-user-logic.test.js`：纯逻辑层 9 组断言。
- 官方 wcc 编译 7 个 WXML、JS 语法、事件绑定与配置：25/25 通过。
- 用 curl 模拟 `wx.request` 驱动真实 `api.js` / `store.js` 打线上后端：21/21 通过（登录、59 点位、三家取件点、报价、订单分页、下单门槛、滑块挑战、坐标转换等）。
