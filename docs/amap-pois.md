# 高德点位采集与离线导入

高德可以作为楼栋和校内设施的位置来源。国内高德坐标是GCJ-02，项目的路网、业务入参和Leaflet坐标仍统一为WGS84。新的Java工具只处理地点坐标，不调用在线路径规划接口，也不改变线上API的WGS84入参约定。

## 已成功读取的分享地点

2026-11-17实际访问用户提供的[库迪咖啡（西安欧亚学院店）分享链接](https://surl.amap.com/3RED4m6i19X)，跟随正常跳转读取到：

- POI编号：`B0JDG4N12H`。
- 地点：库迪咖啡（西安欧亚学院店）。
- 地址：东仪路8号西安欧亚学院南客厅2层。
- GCJ-02：经度`108.92204046249388`、纬度`34.17508695375311`。

分享链接最终URL中的`p`参数格式为`POI编号,纬度,经度,名称,地址`，与官方POI接口的`location=经度,纬度`顺序不同。导入器已分别处理并测试顺序，不从名称或示意图估算坐标。保留的规范化原始记录在`data/eurasia/amap_source_pois.json`，转换结果在`data/eurasia/amap_candidates.geojson`。

这是一处室内店铺点位，作为南客厅定位参考；它不能证明南客厅楼下可交付点就在该坐标，也不据此给南区某一栋公寓填写坐标。候选点不直接进入`config/pois.json`或业务数据库，`building_id`为空、`coordinates_verified=false`、`dropoff_verified=false`、`routing_enabled=false`。

实际打包后的Java CLI已运行该原始记录，WGS84近似结果为经度`108.91744442728434`、纬度`34.1767350933017`。现有路网最近节点`2385843869`距该点约69.22米，在100米吸附限制内；该距离仅是点到节点距离，不能当成已确认的步行连接。转换、分享URL顺序、异常输入、候选禁用派单及CLI保护等25项相关测试通过。

## 不需要Key的分享链接方式

当前分享链接可经普通HTTPS跳转获得最终URL，无需先申请Key。先将已解析的最终URL原样保存为本地UTF-8文本文件，例如`/tmp/amap-resolved-url.txt`，再运行：

```bash
mvn -f backend/pom.xml -DskipTests package
scripts/campus import-amap-pois \
  --resolved-url-file /tmp/amap-resolved-url.txt \
  --output /tmp/amap-share-candidates.geojson
```

该命令只在本地读取文本，不自动访问短链接或网页、不执行网页脚本。支持已观察到的HTTPS高德`p`参数格式；仅有短链接、格式变化或参数歧义会拒绝，不猜测点位。抓取到地图HTML框架而没有坐标时，不能声称已取得坐标。

## POI JSON方式

也可以把自行导出的高德POI或规范化分享点位保存成以下格式；示例字段结构使用本仓库实际读取的库迪点位：

```bash
scripts/campus import-amap-pois \
  --input data/eurasia/amap_source_pois.json \
  --output /tmp/amap-poi-candidates.geojson
```

输入须为含`coordinate_system: "GCJ-02"`和非空`pois`数组的JSON对象。每条须有字符串`id`、`name`、`location`（经度,纬度）；`address`可选。官方搜索响应可在保留`pois`的同时明确补充坐标系；带`status`时必须成功。空值、重复ID、中国大陆这类经纬值颠倒、非有限数值、BD-09及未标明坐标系的输入均拒绝。工具不会使用响应中自带的`routing_enabled`绕过核准。

候选输出保留源GCJ-02坐标、来源POI链接、源地址和转换后的WGS84坐标。坐标转换采用对项目现有正向公式的数值逆解，**属于近似处理，不是高德官方逆转换服务**；测试中的数值往返误差不代表实地测量精度。高德官方仅提供其他坐标转高德坐标的转换服务。

工具针对当前路网计算最近节点及距离，默认吸附限制100米。没有近邻时保留点位并明确标记`within_snap_limit=false`；有近邻也不代表确认道路可走、没有围墙或已核准楼下交付位置。为避免覆盖原始数据，输出须为新的`.geojson`文件，已有文件会拒绝覆盖。

## 接入楼栋配送

1. 从楼栋分享点或其内设施的地址资料，确认对应楼栋；春山里分别对应春上、山南。
2. 在楼下选一个可实际交付、与步行道路相连的室外点。只做到楼下，不要求楼层、房间或逐个门口。
3. 核对近似转换点与路网的实际相对位置；道路缺失时补充核实的手绘道路，而非直接连穿建筑。
4. 通过已有管理员POI核准流程保存并启用，继续校验吸附、两两可达性和真实路线。

商铺点和楼栋点分开保存；不会把同一南客厅内不同商铺当作多栋楼，也不会因地址写了某栋公寓而把商铺坐标当作该楼的已验证交付点。

## 批量检索

本次未调用高德批量搜索接口，也没有新增常驻高德请求。若后续采用官方地点搜索API，需要自行申请Web服务Key并按账号权限/配额调用；单个已成功解析的分享链接不依赖此Key。当前导入器不读取或保存Key，不复用高德网页自身的第三方凭据。

依据：

- [高德坐标系说明](https://lbs.amap.com/faq/advisory/others/39838)。
- [高德URI API入门与坐标拾取说明](https://lbs.amap.com/api/uri-api/gettingstarted)。
- [高德地点搜索2.0](https://lbs.amap.com/api/webservice/guide/api-advanced/newpoisearch)。
- [高德对转GPS接口的说明](https://lbs.amap.com/faq/basis/location/1060046657)。
