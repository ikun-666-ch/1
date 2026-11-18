# Java/MySQL 订单接口

全部 `/api/**`（开发模拟登录除外）要求 `Authorization: Bearer <token>`。所有请求字段为 snake_case；未知字段、错误类型或范围返回422，未登录401，无权限403/404，状态或版本冲突409。Swagger `/docs` 可直接查看请求结构并执行，OpenAPI `/v3/api-docs`。支付、退款均为模拟记账，不产生真实资金交易。

## 启动及数据

正常启动采用真实西安欧亚学院 OSM 快照，驿站入口待核实，因此默认不能发布有效取送订单。先由管理员通过 `PUT /api/admin/pois` 新建/核准 pickup 和 delivery 点位：WGS84 坐标、来源、人工核验声明、`routing_enabled=true`、版本号（新增0，修改为当前版本）。距离路网节点超过100米或与其他已启用点不互通会拒绝；有未取消/未完成订单关联的点位不能修改。启用的 POI 在启动时预热两两最短路，管理员可读取距离矩阵。

示例联调需单独的 MySQL 数据库，首次启动前显式设置：

```bash
export APP_DATASET=example
export ALLOW_EXAMPLE_DATA=true
export MOCK_LOGIN_ENABLED=true
# ADMIN_BOOTSTRAP_CODE 使用自行生成、至少16位的随机开发 code
# MYSQL_URL / MYSQL_USER / MYSQL_PASSWORD 指向专门的测试数据库
java -Xms128m -Xmx384m -jar backend/target/campus-parcel-0.4.0.jar
```

示例点 P1/P2 为快递站、D1至D4为送达点，其余两个为参考点；这些数据完全虚构，不属于西安欧亚学院。业务响应含 `example` 标记，`/health` 返回 `data_mode`。不允许在已有图指纹的数据库中直接切换路网/数据模式；真实图更新需要迁移已有节点快照与路线，不能简单覆盖 GraphML。

服务只读取打包的本地路网，不调用在线路径规划。更改仓库路网或配置后需重新构建 JAR。价格和容量首次由对应 YAML 初始化，以后修改 MySQL 配置 API；不会在重启时覆盖管理员设置。

## 接口清单

| 接口 | 权限 / 行为 |
| --- | --- |
| POST `/api/orders/quote` | 登录用户；提供 pickup_poi_id、delivery_poi_id，服务端报价 |
| POST `/api/orders` | 登录用户；相同取送字段，可附 pickup_code、note；请求头 Idempotency-Key 必填 |
| GET `/api/orders?status=&q=&limit=20&offset=0` | 用户自己的订单，管理员全部；列表不含取件码 |
| GET `/api/orders/{id}` | 下单用户、当前分配骑手或管理员；含事件、双方评价 |
| POST `/api/orders/{id}/mock-pay` | 仅下单用户；一次模拟扣款并触发派单，重试不重复记账 |
| POST `/api/orders/{id}/cancel` | 下单用户或管理员；JSON `{ "reason": "..." }`，管理员取消他人订单须有原因 |
| POST `/api/orders/{id}/pickup` | 认证且当前接单骑手；必须是下一停靠点并在取件入口80米内 |
| POST `/api/orders/{id}/start-delivery` | 当前接单骑手；仅 picked→delivering |
| POST `/api/orders/{id}/deliver` | 当前接单骑手；仅 delivering→delivered，检查下一停靠点、位置 |
| POST `/api/orders/{id}/confirm` | 下单用户；仅 delivered→completed，重复确认返回当前订单 |
| POST `/api/orders/{id}/reviews` | 完成订单的双方；score 1至5，comment可选500字，双方各一次 |
| POST `/api/couriers/me/location` | 认证骑手；longitude、latitude、递增整数sequence，WGS84 |
| POST `/api/couriers/me/availability` | 认证骑手；`{ "online": true/false }`；上线前先上报位置 |
| GET `/api/couriers/me/dashboard` | 认证骑手本人；同一数据库快照的任务、路线、位置和容量 |
| GET `/api/couriers/me/history?status=all&limit=10&offset=0` | 认证骑手本人；待确认/已完成历史与本人评价状态 |
| GET `/api/couriers/me/tasks` | 认证骑手自己的未送达任务，含取件码 |
| GET `/api/couriers/me/route?coordinate_system=wgs84` | 认证骑手；停靠顺序、分段米数/时间、累计ETA、完整道路坐标与版本 |
| GET `/api/pois?coordinate_system=wgs84` | 登录用户；点位、启用状态、来源、版本；也支持gcj02 |
| GET `/api/graph` | 登录用户；当前路网GeoJSON，WGS84、图指纹与数据归属 |
| GET/PUT `/api/admin/pois` | 管理员；核准和维护业务点位 |
| GET `/api/admin/pois/distance-matrix` | 管理员；已启用POI有序ID和对应米制矩阵 |
| GET/PUT `/api/admin/settings` | 管理员；完整版本化配置，更新须提交expected_version |
| GET `/api/admin/couriers` | 管理员；骑手位置、在线状态与路线版本 |
| GET `/api/admin/couriers/{id}/route` | 管理员；指定骑手路线，支持坐标系统选项 |
| GET `/api/admin/dispatch/routes` | 管理员；同一数据库快照下的全部骑手路线 |
| POST `/api/admin/couriers/{id}/offline` | 管理员；原因必填，持有包裹时拒绝下线 |
| GET `/api/admin/users?q=&limit=20&offset=0` | 管理员；脱敏用户列表 |
| GET `/api/admin/users/{id}` | 管理员；用户状态与操作审计 |
| PUT `/api/admin/users/{id}/state` | 管理员；disabled布尔值、reason必填；拒绝停用当前管理员及持有包裹骑手 |
| POST `/api/admin/dispatch/replan` | 管理员；优化当前路线并重新尝试派队列 |
| GET `/api/admin/stats` | 管理员；认证、订单状态、在线骑手、模拟净收款统计，版本缓存 |
| GET `/api/admin/simulation-results` | 管理员；打包的离线实验参数及结果，保持合成路网标签 |

已有认证接口见 [identity-cache.md](identity-cache.md)。管理员不能代替用户付款、确认完成或评价；只有明确列出的管理权限能操作他人订单。

## 最短联调流程

1. 管理员与两个普通用户分别调用 `/api/auth/mock-login`，保存各自的 token。普通用户不能在登录请求中指定角色；只有 bootstrap code 对应管理员。管理员审核流程见认证文档。
2. 骑手提交14位字符串学号、姓名、学院、材料引用；管理员核对并批准。示例学号不证明真实在读。
3. 骑手上报示例 P1 位置 `{ "longitude": 120.004, "latitude": 30.002, "sequence": 1 }`，再上线。
4. 下单用户发布 `{ "pickup_poi_id": "P1", "delivery_poi_id": "D1", "pickup_code": "示例取件码" }`，请求头携带自己的 `Idempotency-Key`，例如 `demo-order-0001`。
5. 下单用户调用 mock-pay。在线且位置新鲜的骑手会被分配；都不可行则保持 pending。自己不能接自己发布的订单。通过任务和路线接口查看结果。
6. 骑手在下一取件停靠点调用 pickup，再调用 start-delivery。更新 D1 位置 `{ "longitude": 120.001, "latitude": 30.004, "sequence": 2 }` 后调用 deliver。
7. 下单用户调用 confirm，双方分别提交评价。到此订单为 completed，取送路线已移除该单。

多单时必须以最新路线的下一停靠点为准，不能按创建时间直接取送。前端可用 route_version、dispatch_revision 判断数据版本，并定期重新请求；本阶段没有 WebSocket 推送。路线坐标数组为 `[longitude, latitude]`，Leaflet 绘线时需转换成 `[latitude, longitude]`。

## 状态、资金与一致性

订单状态为 pending→accepted→picked→delivering→delivered→completed；仅 pending/accepted 可取消。创建后 payment_status=unpaid 且 pending，不参与派单；模拟付款后 paid，取消已付订单退款一次并变为 refunded。下线释放未取件分配属于 accepted→pending 的调度操作，会记事件；它不是允许用户任意修改状态的入口。已取件归属保持不变。

下单键按用户隔离，8至64位字母/数字/下划线/短横线。同键同内容返回原订单，同键异内容409。重复付款和已取消订单的重复取消不增加流水，重复评价409。价格为人民币两位小数，使用 BigDecimal；订单保留报价距离、规则版本、点位名称/坐标/节点快照。配置改变不会重定价历史订单。

事务顺序：锁定 dispatch_state→重新检查账号→读取订单和路线→算法插入/优化→保存订单、路线、事件与统计版本→提交。实例之间共用 MySQL 行锁；Redis不保存权限或规划状态。新建规划器从数据库还原所有已付款在途任务，实际JAR进程重启后保留会话、订单和路线。无需启动时重新派单，也不会重复扣款。

## 位置与当前边界

- 位置序号必须递增；同序号同坐标幂等，同序号不同坐标/旧序号409。客户端重启先读取 route 的 location_sequence 再递增。相同位置的新上报也要增加序号才能刷新时间。
- 5分钟未更新位置不接新单；既有已接单任务不会自动超时改派。重新上报、上下线、支付、取消、停靠完成或管理员重规划会重试队列；没有后台定时改派。请求失败时保留序号重试相同坐标。
- 上线即同意自动接单，容量是已取未送的包裹数，默认5，不是未来任务总量上限；持有包裹时不能下线。为简化安全切换，修改容量需先完成所有当前路线。
- 来自客户端的GPS不保证真实性，尚无反作弊、签名轨迹或学校定位服务。位置吸附最近节点，取送用入口80米范围校验；通过校验后将规划锚点设为停靠节点。真实骑手位置没有仿真器的边内连续运动锁定。
- 内部及入参只用WGS84。小程序定位应请求WGS84，上图时通过 `coordinate_system=gcj02` 获取 POI/路线显示坐标；在线业务接口不提供GCJ→WGS逆转换；离线点位准备可用`import-amap-pois`的本地近似转换，见[高德导入说明](amap-pois.md)。订单快照经纬度仍为WGS84。
- ETA只包含路网步行，未含取件排队和服务时间；节点吸附接近距离不收费。未取件排队优先按订单创建时间及ID，不按付款时间；不设承诺配送时限。
- 全局派单写锁和当前逐单加载适合小规模试用，尚未做生产高并发验收。未来大量在线订单需要限制批量优化范围、异步调度或分区，不能用Redis统计缓存代替这些工作。
- Java服务根地址的管理端已经完成同源API联调；静态预览与显式demo仍独立使用浏览器示例。真实微信、支付、隐私号码、原始证件上传和小程序尚未接入。

管理页面登录、部署模式、响应式与会话策略见 [admin-web.md](admin-web.md)。管理员停用账号不删除历史订单；未取件任务释放，持有包裹的骑手拒绝停用，恢复账号后需骑手自行上线。账号停用会立即阻止已有会话访问，恢复后尚未到期的既有会话可再次使用。

手机骑手页面已接入上述业务，入口 `/rider.html`。定位、任务顺序、个人会话与后台运行限制见 [rider-web.md](rider-web.md)。

用户手机专用入口为 `/customer.html`。严格本人权限、幂等请求查询、分类订单、进度参考地图和用户动作使用新的 `/api/customer/` 命名空间；接口完整清单及恢复策略见 [customer-web.md](customer-web.md)。即使管理员使用用户端也不能通过该命名空间读取其他人的订单。
