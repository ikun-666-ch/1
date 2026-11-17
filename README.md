# 青禾速递 · 西安欧亚学院校园快递代取系统

后端、路网处理、动态规划与仿真现已统一为 **Java 21**，业务数据库使用 **MySQL 8.4**，可选 Redis 缓存。已移除原服务代码及相关运行依赖。前端保留原生 HTML / CSS / JavaScript，兼容手机和电脑。

当前已完成：响应式管理员真实业务页面与独立示例、学生认证与会话鉴权、MySQL 事务审核与审计、Redis 统计缓存、真实校园 OSM 地图、Java 动态规划与三策略仿真，以及订单报价、幂等下单、模拟支付/退款、事务自动派单、骑手位置与路线、取件配送、送达确认及互评 API。管理端已接入同源业务API；用户/骑手Web页面、小程序、真实支付与微信登录仍待完成。

## 环境与构建

需要 **JDK 21、Maven 3.9+**。Node.js 20+ 仅用于前端构建/测试和本地 Docker 测试编排，服务器运行打包后的 JAR 不需要 Node 或编译器。

```bash
mvn -f backend/pom.xml package
npm ci
npm test
npm run build
```

JAR：`backend/target/campus-parcel-0.4.0.jar`。Java 编译依赖与版本见 `backend/pom.xml`。JAR 包含管理端静态页面及本次实验 JSON/图片，普通 Node 构建产物位于 `dist/`，用于 Sites 静态预览。

## 启动 Java + MySQL

先准备 MySQL 数据库 `qinghe` 和专用用户，再设置环境变量：

```bash
export MYSQL_URL='jdbc:mysql://127.0.0.1:3306/qinghe?serverTimezone=UTC&characterEncoding=UTF-8'
export MYSQL_USER=qinghe
export MYSQL_PASSWORD='替换为自己的数据库密码'
java -Xms128m -Xmx384m -jar backend/target/campus-parcel-0.4.0.jar
```

默认端口 8000，可用 `PORT` 修改。管理页 `/`，Swagger UI `/docs`，OpenAPI `/v3/api-docs`，健康接口 `/health`。Flyway 自动应用 `backend/src/main/resources/db/migration/`，不再创建或使用旧数据库。

模拟登录默认关闭。仅在开发时显式设置 `MOCK_LOGIN_ENABLED=true`，并设置至少 16 位的随机 `ADMIN_BOOTSTRAP_CODE` 创建演示管理员。普通用户通过开发 mock code 登录，权限由服务端决定；真实微信与学校 SSO 尚未接入。

在 Java 服务根地址 `/` 打开已连接的管理端。仅管理员可以登录；开发环境显式启用 mock 登录后使用 bootstrap code，或使用已有管理员访问令牌。`?mode=demo` 是独立浏览器示例，`?mode=live` 强制连接模式。静态 Sites 预览不运行 Java/MySQL。完整步骤见 [管理端使用说明](docs/admin-web.md) 和 [订单接口文档](docs/orders-api.md)。

## Docker Compose 与小服务器配置

```bash
# 先打包，再准备自己的随机密码；.env 不提交版本控制
mvn -f backend/pom.xml -DskipTests package
cp .env.example .env
# 填写 MYSQL_ROOT_PASSWORD、MYSQL_PASSWORD、REDIS_PASSWORD
# Redis 密码使用随机 URL-safe 字符，以便构成连接 URL
 docker compose up -d --build
```

Compose 使用 MySQL 8.4、Redis 7 和只含 JRE 的后端镜像；MySQL/Redis 没有宿主机公开端口，管理/API 默认绑定 `127.0.0.1:8000`，之后可由反向代理提供 HTTPS。

按 2 核 2GB 试用环境设置：Java 堆上限 384MB、MySQL buffer pool 128MB、连接池 4、Tomcat 最多 24 工作线程、Redis 数据上限 64MB。容器内存上限分别为后端 768MB、MySQL 512MB、Redis 128MB。JRE 镜像已构建，整组 Compose 验收受本次测试环境磁盘不足限制，尚未完成。这些配置用于小规模试用，不保证生产并发能力；还需为系统、宝塔等既有进程预留内存。OSM 下载和仿真建议在开发机器执行，不在订单高峰运行。

## 自动测试

```bash
# 地理、规划、CLI、身份规则等单测；未提供 MySQL 测试环境时会跳过数据库集成类
mvn -f backend/pom.xml test

# 使用临时真实 MySQL 8.4 与 Redis，不用替代数据库；测试后清理本脚本容器
node scripts/java-check.mjs

# 额外检查实际打包 JAR：MySQL、静态页、OpenAPI、鉴权和默认关闭模拟登录
CHECK_PACKAGED_JAR=1 node scripts/java-check.mjs

# 检查实际 Compose 镜像和内存限制下的三服务启动；仅临时命名资源
node scripts/compose-check.mjs

npm test
```

Java 测试包含先取后送、逐站容量、独立暴力枚举、状态机、坐标转换、交点建图、曲线与 GraphML、缓存、不可达、在途插单、真实 MySQL 并发审核，以及冻结历史订单流的迁移对照。详细记录见 `docs/validation.md`。

## 两套数据严格区分

| 配置 | 数据 | 用途 |
| --- | --- | --- |
| `config/campus.yaml` | 真实 OSM：`data/campus_graph.graphml` | 西安欧亚学院及周边地图、参考点和站点核验 |
| `config/example.yaml` | 合成道路与 8 个带“示例”标记的 POI | 离线算法测试与可复现实验 |

真实路网快照有 360 个节点、1,078 条有向边，77 个节点位于 OSM 校园边界内，保留 5 个不连通分量。现有 GraphML 继续使用，格式不要求原采集工具存在；Java 直接解析文件并计算最短路。

校方指南确认：菜鸟在健康服务中心（门诊楼）一楼，京东和顺丰在北区 4 号公寓楼附近。精确取件入口仍未验证。`config/stations.json` 保留这些品牌记录和公开来源，坐标为 `null`、`routing_enabled=false`。

校外按学校周边约 1 公里初筛，目前有姜溪花都 5 号楼菜鸟候选的公开地址资料，当前营业、入口和实际步行距离尚待核实；另列校方提到的西门外拼多多驿站，保持其原品牌。不会为凑数添加站点。

管理员可在真实地图上标点、导出核验资料。人工标点也不自动成为已核实可派单站点。`config/pois.json` 当前只存校园/公交参考点，不冒充取送入口。详情与 OSM 归属见 `docs/campus-data.md`。

## Java 路网工具

先打包 JAR，随后所有命令均由 Java 执行，不启动 Web 服务或要求 MySQL：

```bash
# 重新下载真实校园边界与 OSM 步行路网；需要联网，公开接口可能限流
./scripts/campus import-campus

# 只下载路网，或重新导出管理页地图
./scripts/campus build-graph --config config/campus.yaml --source osm
./scripts/campus export-map

# 合成手绘道路：JTS 在同平面交点切分建图，保存 GraphML 和 POI 距离缓存
./scripts/campus build-graph --config config/example.yaml --source geojson
```

`osm.bbox` 为 `[west,south,east,north]`，或使用 `center: [longitude,latitude]` 和 `radius_m`，两者不能同时设置。Java 从 Overpass 取得原始 OSM，道路按共享节点连接，保留立交不相连的原始拓扑；只有手绘 GeoJSON 才按同平面交点切分。

真实校园手绘备用文件需自行提供 `data/eurasia/roads.manual.geojson`，不会静默使用示例道路替代真实校园。`OVERPASS_URL` 可在开发环境指定自建或可用数据端点；没有使用在线导航服务。

## 动态规划与 Java 仿真

核心在 `backend/src/main/java/cn/qinghe/campus/planner/`：Dijkstra 距离、对所有在线代取人枚举合法取送插入位置、最低增量派单、受约束 or-opt(1)，以及新单、取消、完成停靠点、上下线重规划。

`Planner.planRoute(courierId)` 返回停靠点顺序、分段距离、预计耗时、累计 ETA、完整 WGS84 道路坐标。距离矩阵在 POI 加载时计算/读取，JSON 缓存用图与 POI 文件指纹隔离；非 POI 节点按需 Dijkstra。

```bash
./scripts/campus build-graph --config config/example.yaml
./scripts/campus demo-route --config config/example.yaml
./scripts/campus simulate --config config/example.yaml --orders 100 --couriers 4 --rate 1 --seeds 42 43 44
npm run build
# 要将更新后的图表嵌入 JAR，再打包一次
mvn -f backend/pom.xml -DskipTests package
```

输出 `docs/results/simulation.csv`、完整参数/订单流/逐单结果 JSON 和 `docs/figures/` Java2D PNG 图。三策略共享同一订单流和初始位置，送达时间包含排队，全部订单送达后才结束。当前实验使用明确标记的合成道路，不能当作真实校园配送结论。

Java 的 `SplittableRandom` 与原实现的随机序列不同。为检查迁移没有改变算法，已把原始路网、订单流和输出保存为测试数据，Java 重放全部 9 组历史实验，四项主要指标误差在 `1e-6` 内。新实验结果与局限见 `docs/experiments.md`。

## 学生认证、Redis 与号码保护

- 学号严格为 14 位 ASCII 数字字符串，保留前导零；前端、Java Validation/Jackson 和 MySQL CHECK 均校验。
- 格式合格不证明本校在读，管理员必须人工核对材料并确认；没有学校 SSO 或自动学籍验证。
- 已认证学号唯一绑定；审批结果、审计和统计版本在 InnoDB 事务内提交。并发/过期审核返回 409，冲突整体回滚。
- Redis 可选缓存统计，默认 TTL 15 秒；权限与学生资格始终查 MySQL，Redis 故障回退数据库。
- 号码服务只有禁用的 Java `bind/release` 协议；没有服务商号码资源，不返回假的可拨打号码。

接口与开通说明见 `docs/identity-cache.md`。

## 默认假设与边界

1. 后端、算法、数据准备、图表均为 Java。HTML/JS 前端和 Node 构建/测试编排不属于后端运行时。
2. 真实路网和合成实验严格分开，页面初始订单、学生名字、日期和金额是演示数据；后台订单来自 API 请求；学号示例不代表实际学籍。
3. 校方位置描述不等于入口坐标，未核实站点不参与派单；校门通行时段和缺路需要现场确认。
4. 周边约 1 公里是发现候选的范围，不保证 bbox 内所有地址都满足步行 1 公里。
5. POI 默认吸附最近节点，阈值 100 米；超限或 POI 不可达时明确报错。POI 到节点的接近距离不计入路线，保留吸附距离供核验。
6. 内部坐标统一 WGS84；几何处理临时投影为局部米制坐标，距离使用 WGS84 Vincenty，极少数反向不收敛点采用球面回退。现有路网边长和曲线均完整读取。
7. 手绘线默认为同平面互通，约 1 毫米节点容差，不自动推断桥隧；OSM 路网按原始共享节点连接，排除禁止步行或 private/no access 的道路。新 OSM 导入器不做路段简化，节点数量可能多于旧快照。
8. 容量默认 5，指已取件未送达包裹数；不限制未来已接受的任务总数。已取件不可改派或取消，持有包裹时拒绝下线。
9. 上线视为同意自动派单。资格由业务端校验，独立算法仿真不表示真实用户已通过认证。
10. FCFS 最近空闲代取人一次一单；最近邻先派距取件点近的人，再选合法最近停靠点；动态方案按增量距离后局部优化。同分按 ID 与稳定位置顺序打破平局。
11. 路线不要求回出发点；步行默认 1.2 m/s，取送服务时间 0，暂不模拟天气、拥堵或配送时窗。
12. 离线仿真在途锁定当前边，当前节点字段表示下一节点规划锚点；未到达前不能确认停靠，已承诺的路程与时间不会被重排清零。
13. CV 为每人累计步行距离的总体标准差/均值，包含零负载者；图表误差线为种子间总体标准差，最大送达汇总列为各次最大值的均值。
14. 最小代价插入是局部启发式，不保证全局最优；以距离为目标可能牺牲时效和均衡，实验如实保留较差结果。
15. 初始合成网由 Java 重新建图后为 25 个节点，消除了旧投影造成的边界近重复节点；历史对照固定使用原图，不能将两种拓扑与不同随机生成器的结果混同。
16. 图表和路网在本地计算。地图瓦片由客户端联网请求 OSM，Leaflet 使用 WGS84；POI/路线接口可用 `coordinate_system=gcj02` 获取小程序显示坐标。
17. 原始证件上传、OCR、学校 SSO、真实微信和真实支付均未接入；材料引用编号不等于已上传并验真。
18. 线上 Sites 默认独立静态示例，不会同步成真实 MySQL 业务。Java JAR 根地址自动进入同源真实管理端；会话、权限和业务写入由 API 验证。断网不自动切换成示例。
19. 模拟登录默认关闭，只有明确开发配置才预置管理员；会话 token 只存哈希。缓存中不存权限、完整学号或证件材料。
20. 基础价默认前 500 米 2 元，超出每 500 米加 0.5 元，不足进位；业务 API 已使用 BigDecimal 记账并保留订单报价版本；支付/退款只模拟，不涉及真实资金。
21. 未发现本仓库存在已部署的旧业务数据库，本轮没有导入或删除真实用户数据。若另有历史数据，需单独备份和映射导入，Flyway 建表不等于数据搬迁。
22. JVM/MySQL/Redis 配置适合小规模试用，实际并发与 3Mbps 带宽需部署后压测。现有 64 请求测试只验证一致性，不是生产容量承诺。
23. GCJ-02 为常见近似显示变换，不能作为测绘精度或地理边界定义。
24. 响应式页面有 DOM 测试，真实浏览器、手机触控和地图瓦片视觉验收仍待完成。

## 后续工作

补齐用户与骑手 Web 页面、微信登录/支付和小程序。核实真实驿站、宿舍与校门后再跑真实校园实验，随后接入微信小程序。用户指定服务器部署暂未执行。

`docs/design.md`、`docs/planning.md` 包含 Mermaid 用例、类、状态和派单时序。

### 订单业务阶段1：MySQL 数据层

Flyway V2 增加订单、模拟收付款、骑手位置、路线停靠点、评价和事件记录。服务启动读取打包的本地 GraphML，并预热已启用 POI 的最短路；不会请求在线规划接口。计价规则首次从 `config/campus.yaml` 初始化到 MySQL，后续配置版本不改变既有订单报价。默认 `APP_DATASET=real`；示例业务测试必须同时显式设置 `APP_DATASET=example` 和 `ALLOW_EXAMPLE_DATA=true`。路网指纹不匹配时拒绝启动，避免数据库中的节点编号被错误解释；更新路网需要另行迁移数据。真实驿站坐标仍待核准，默认不能下单。

本阶段验证：49 项 Java 测试通过，包括真实 MySQL 8.4 / Redis、Flyway V1、V2 建表、初始化、计价边界及原有规划测试。测试容器的数据目录使用临时内存盘，退出即销毁，避免开发环境 Docker VFS 占满磁盘。


### 订单业务阶段2：事务派单与接口

已将动态规划器接入 MySQL 订单与路线事务。下单未付款时不派单；模拟付款后进入队列。已取件不可取消或下线、不可改派；先取后送、逐站容量及路线下一停靠点均由服务端校验。位置为 WGS84，序号递增；5分钟未更新不接新单，取送要求最近位置距入口80米以内。GPS由客户端上报，不构成防作弊证明。

同一用户的下单请求须携带8至64位 `Idempotency-Key`，同键同内容返回原订单，异内容拒绝。模拟扣款与退款各有数据库唯一约束；管理员取消他人未取件订单必须写原因。评分仅在用户确认完成后，由订单双方各提交一次。管理员可通过 API 核准点位和修改版本化计价配置；容量修改需先清空现有路线，既有订单价格保持不变。

并发策略：所有派单写操作先锁定 MySQL `dispatch_state` 单行，再加载数据库快照，统一保存订单、停靠点、事件与统计版本。规划器不跨事务持有订单状态，失败回滚后不会残留内存分配。该方案适合小规模试用，会串行化写入，尚无生产吞吐承诺；Redis只缓存统计，不承担派单锁或权限判断。节点吸附误差不额外收费，报价按取送路网节点距离计算；ETA只含步行、不含等候和取件服务时间。骑手禁止接自己的订单。

本阶段验证：63项 Java 测试通过，包含真实 MySQL/Redis 上的全流程、并发付款/取件、一次退款、事务故障回滚、数据库重建规划器、七单路线容量、越权、位置过期、真实点位待核准和配置快照测试。故障回滚测试故意触发一次HTTP500，断言金额、路线与版本均未写入。


订单接口清单、示例联调、并发与位置约束见 [docs/orders-api.md](docs/orders-api.md)。默认真实模式不启用未核准入口；示例模式只能用于独立开发数据库。


### 订单业务阶段3：打包验收与交付

65项Java测试及33项前端测试全部通过；前端构建、Compose配置校验和Git空白检查通过。真实JAR分别以默认真实路网和显式示例库启动，在384MB堆配置下通过进程停止/重启后的会话、订单、完整路线恢复与最终送达确认。就绪接口在数据初始化完成前返回503，完成后返回200，含真实/示例模式。

新增受鉴权保护的路网GeoJSON、POI距离矩阵、离线实验结果接口。完整API与联调步骤见 [docs/orders-api.md](docs/orders-api.md)，证据和验收边界见 [docs/validation.md](docs/validation.md)。管理页面仍为浏览器示例，真实站点核准、前后端联调与服务器部署后续进行。

### 管理端联调阶段1：管理接口

增加管理员用户列表/详情、停用/恢复与原因审计、骑手强制下线和全部实时路线快照。已认证但尚未上报位置的骑手也会出现在列表，位置留空。停用或下线释放未取件任务，持有包裹则拒绝操作；不能停用当前管理员。恢复账号不自动上线。用户列表不返回openid、会话或完整学号。订单搜索与用户搜索使用参数绑定，按字面子串匹配。

运营统计增加北京时间最近7天的真实订单数量，累计指标不冒充“今日”指标。本阶段69项Java测试通过，覆盖真实MySQL/Redis、用户权限与审计、释放任务、在途保护、无GPS列表、搜索及实际日统计。

### 管理端联调阶段2：响应式真实业务页面

`/` 自动识别同源 Java 后台并显示管理员登录；`?mode=live` 明确进入连接模式，`?mode=demo` 为独立浏览器示例。静态 Sites 预览保持示例模式，不运行 Java/MySQL。已有后台会话时，接口失败不会切换成演示数据。

已接入运营统计、订单详情/取件前取消、学生认证审核、已认证骑手与下线、账号状态/审计、全部路线、POI核准、规则版本和实际仿真结果。所有写入由后端鉴权和事务处理；页面不在本地伪造成功。会话只存当前标签页 sessionStorage，不放URL或浏览器长期存储；正式登录未接入时仅支持显式开发code或已有管理员会话。

手机使用抽屉导航和订单卡片，电脑使用侧栏和表格。无底图时可显示同一份路网几何；不生成虚构驿站或骑手坐标。地图选点不会自动启用或核验。版本冲突保留编辑内容并提示刷新，过期会话清除私人视图，旧请求不会覆盖新页面。

阶段2验证：55项Node规则/API客户端/DOM交互测试通过，静态构建通过。测试含接口参数、管理员角色校验、会话失效、冲突不重试、前端注入防护、审核声明、取消原因、真实筛选、位置留空及旧响应隔离。Happy DOM对小数step的验证与浏览器存在差异，冲突测试只在DOM夹具中改为step=any；应用仍保留浏览器原生精度约束，后端另有数值校验。尚未声称实机触控或瓦片视觉已验收。


### 管理端联调阶段3：真实服务验收

69项Java测试、56项前端测试通过。打包验收使用独立MySQL/Redis，保留数据重启JAR，并让管理页面DOM通过真实HTTP完成登录验证、在读审核、订单取消/模拟退款、账号停用/恢复、点位核准、规则冲突与路线读取。`scripts/check-live-admin.mjs` 只由测试编排通过stdin接收临时会话，不把令牌写入参数、日志或项目文件；生产运行JAR仍不需要Node。详细边界见 [验证记录](docs/validation.md)。

### 手机骑手端阶段1：本人工作快照与历史

新增 `GET /api/couriers/me/dashboard`，以同一数据库快照返回本人在线状态、位置序号、持包裹数、当前任务和规划路线；未上报位置时返回空坐标与空路线，不创建虚拟位置。新增 `GET /api/couriers/me/history`，按待用户确认/已完成分页，保留骑手本人评价状态，列表不返回取件码。接口仍要求本校学生审核通过，只可读取本人记录。

阶段1：72项Java测试通过，增加未认证拒绝、无GPS空态、本人任务与路线一致、历史归属、用户确认后才能评价及历史分页校验。
