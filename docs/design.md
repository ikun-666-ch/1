# 管理端设计与接口接入计划

## 本阶段

无框架 HTML / CSS / ES Modules，统一事件委托；`model.js` 提供可测试的业务校验，`app.js` 实现视图和浏览器持久化。已连接模式由 `entry.js`、`api.js`、`live-app.js` 驱动，只读取同源 Java API；权限与状态机由 MySQL 事务校验。原 `app.js` 保留独立示例，不与真实数据混用。地图已加载真实 OSM 快照；仿真页已加载 Java 实际计算结果，实验数据类型另行标注。

电脑采用固定侧边栏、两列图表和表格；760px 以下采用抽屉导航、订单卡片与全屏详情；430px 以下采用单列代取人卡片与设置表单。图表使用响应式 SVG。

## 当前后端接口（管理页已联调）

| 方法与路径 | 用途 |
| --- | --- |
| POST /api/auth/mock-login | 模拟登录，由后端授予账号权限 |
| GET /api/admin/stats | 当前业务统计 |
| GET /api/orders?status=&limit=&offset= | 角色及数据归属过滤后的订单 |
| GET /api/orders/{id} | 订单详情及进度 |
| POST /api/orders/{id}/cancel | 验证取件前取消，事务更新路线 |
| GET /api/admin/courier-applications | 待审核申请 |
| POST /api/admin/courier-applications/{id}/review | 审核与原因记录 |
| GET /api/admin/couriers | 运力和在线状态 |
| GET /api/admin/couriers/{id}/route | 路线、分段距离、耗时、WGS84 坐标 |
| GET /api/graph | 实际路网 GeoJSON |
| GET /api/pois | 实际配置 POI 与数据来源 |
| GET /api/admin/simulation-results | 真实仿真结果及实验参数 |
| GET/PUT /api/admin/settings | 版本化系统配置 |

所有权限、状态机、取消退款、任务释放和持单上限都必须在后端重新校验，不能依赖前端检查。

## 用例图

```mermaid
flowchart LR
  Student[下单用户] --> Publish((发布订单与模拟付款))
  Student --> Confirm((确认送达与评价))
  Rider[认证代取人] --> Online((上报位置与上下线))
  Rider --> Tasks((查看路线与取送))
  Rider --> Apply((提交本校学生认证))
  Admin[系统管理员] --> Overview((查看运营总览))
  Admin --> Orders((查询与处理订单))
  Admin --> Review((审核代取人))
  Admin --> Users((管理用户))
  Admin --> Routes((查看配送路线))
  Admin --> Sim((比较仿真结果))
  Admin --> Settings((配置系统规则))
```

## 类图

```mermaid
classDiagram
  class User {
    +string id
    +string name
    +bool disabled
  }
  class Courier {
    +string certification
    +bool online
    +int load
  }
  class Order {
    +string id
    +string status
    +string pickup
    +string delivery
    +float price
  }
  class Settings {
    +int capacity
    +float speed
    +float basePrice
    +float stepPrice
  }
  User "1" --> "*" Order : 发布
  Courier "0..1" --> "*" Order : 配送
  Settings --> Courier : 持单约束
```

## 订单状态图

```mermaid
stateDiagram-v2
  [*] --> 待分配
  待分配 --> 已接单
  待分配 --> 已取消
  已接单 --> 已取消
  已接单 --> 已取件
  已取件 --> 配送中
  配送中 --> 已送达
  已送达 --> 已确认完成
  已取消 --> [*]
  已确认完成 --> [*]
```

## 派单时序（Java/MySQL 已实现）

```mermaid
sequenceDiagram
  participant U as 用户
  participant A as Java Spring Boot
  participant D as MySQL
  participant P as 动态规划器
  participant C as 代取人
  U->>A: 发布并模拟支付
  A->>D: 保存未付款订单
  U->>A: 模拟付款
  A->>D: 锁定派单状态并读取当前路线
  A->>D: 写入唯一模拟扣款
  A->>P: 新订单事件
  P->>P: 枚举合法取送插入位置
  P->>P: 比较增量距离并局部优化
  P-->>A: 分配结果与新路线 / 排队
  A->>D: 事务保存订单和路线
  Note over A,D: 订单、流水、路线与事件同一事务；失败整体回滚
  C->>A: 查询任务路线
  A-->>C: 停靠点、距离、ETA、坐标
```

完整请求字段、权限、幂等与位置规则见 [orders-api.md](orders-api.md)。Java服务根地址管理端调用这些接口；Sites默认静态示例仍不代表后台数据。

已连接管理端的八个页面为：工作台、订单、代取人、用户、调度、点位、仿真、设置。会话过期返回登录，读取失败显示重试，409保留编辑内容，旧响应由请求序号隔离。模式与验收见 [admin-web.md](admin-web.md)。

## 手机骑手工作台

独立入口`/rider.html`，专为手机使用，不增加桌面侧栏布局。底部导航为任务/路线/我的，使用独立骑手会话键。本人任务和路线来自同一快照，只有下一停靠点显示确认动作。上线先定位，取送先定位/回读路线，再由骑手确认；服务端状态机仍是最终边界。前台watch、后台暂停与只读静态预览见 [rider-web.md](rider-web.md)。

## 手机优先用户工作台

入口`/customer.html`，首页/订单/我的三项底部导航。后台核准POI和预估报价驱动下单，创建后单独核对实际金额并模拟付款。恢复记录按本人绑定，未知结果先查询、显式重试原键；进度和互评均使用服务端状态。用户端专用API不继承管理或骑手的跨订单权限；地图只显示本单参考和必要的进行中骑手位置。细节见 [customer-web.md](customer-web.md)。
