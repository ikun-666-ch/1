# Java 路网与规划核心设计

## 类图

```mermaid
classDiagram
  class WalkingGraph {
    +nodes
    +edges
    +metadata
    +distance(start,end)
    +nodePath(start,end)
    +coordinates(start,end)
    +components()
  }
  class PoiNetwork {
    +graph
    +pois
    +matrix
    +loadPois(path,limit)
    +precompute(cache,fingerprint)
    +distance(start,end)
  }
  class Planner {
    +orders
    +couriers
    +submit(order)
    +cancel(order_id)
    +complete(courierId,orderId,kind,now)
    +setOnline(courierId,online)
    +planRoute(courierId)
  }
  class Courier {
    +id
    +currentNode
    +capacity
    +online
    +route
    +carried
  }
  class Order {
    +id
    +pickup
    +delivery
    +status
    +courierId
    +createdAt
    +pickedAt
    +deliveredAt
  }
  class Stop {
    +orderId
    +kind
    +node
  }
  Planner --> PoiNetwork : 路网距离
  PoiNetwork --> WalkingGraph : 本地最短路
  Planner "1" --> "*" Courier
  Planner "1" --> "*" Order
  Courier "1" --> "*" Stop
  Stop --> Order
```

## 动态插单时序

```mermaid
sequenceDiagram
  participant E as 新订单/业务事件
  participant P as Planner
  participant I as 最小代价插入
  participant N as PoiNetwork / WalkingGraph
  participant L as 受约束局部搜索
  E->>P: submit(order)
  loop 每名在线代取人
    P->>I: 当前路线、当前持单、新取送点
    loop 每个先取后送的插入位置
      I->>I: 检查容量与配对
      I->>N: 查询路网距离
      N-->>I: 缓存或Dijkstra距离
    end
    I-->>P: 最低合法增量或不可行
  end
  alt 有合法方案
    P->>P: 选择最低增量代取人
    P->>L: or-opt重定位
    L->>L: 每次变更检查全路线约束
    L-->>P: 可行优化路线
    P-->>E: 分配结果与路线
  else 无合法方案
    P-->>E: 保留待分配，事件触发重试
  end
```

## 仿真在途模型

```mermaid
stateDiagram-v2
  [*] --> 空闲节点
  空闲节点 --> 行走当前边: 有下一个停靠点
  行走当前边 --> 行走当前边: 新订单重排下一节点之后的路线
  行走当前边 --> 到达下一节点: 累加完整边长和耗时
  到达下一节点 --> 完成停靠: 正好到达当前首站
  完成停靠 --> 空闲节点: 更新持单与状态后重规划
  到达下一节点 --> 空闲节点: 继续选择下一条边
```

实例中的 `currentNode` 在仿真行走期间表示“已锁定边的下一节点规划锚点”，不是实时 GPS 坐标。行走未完成时不确认停靠，不重置已承诺的边长。HTTP 位置上报阶段需区分规划锚点与真实位置。
