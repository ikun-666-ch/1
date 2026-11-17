package cn.qinghe.campus.planner;

import cn.qinghe.campus.geo.PoiNetwork;
import java.util.*;
import static cn.qinghe.campus.planner.Models.*;

public final class Simulator {
    private Simulator() {}
    public record InputOrder(String id,String pickup,String delivery,double createdAt) {}
    public record Scenario(List<InputOrder> orders,List<String> courierNodes,long seed) {}
    private record Event(double time,int priority,long serial,InputOrder order,String courierId,double length) {}
    public static Scenario generate(PoiNetwork network,int orders,int couriers,double rate,long seed){
        if(orders<1||couriers<1||!Double.isFinite(rate)||rate<=0)throw new IllegalArgumentException("Positive orders/couriers/arrival rate required");
        var pickups=network.pois.values().stream().filter(p->p.type().equals("pickup")).toList();var deliveries=network.pois.values().stream().filter(p->p.type().equals("delivery")).toList();if(pickups.isEmpty()||deliveries.isEmpty())throw new IllegalArgumentException("No verified pickup/delivery POIs. Use config/example.yaml for synthetic experiments.");
        var rng=new SplittableRandom(seed);var nodes=new ArrayList<>(network.graph.nodes.keySet());var initial=new ArrayList<String>();for(int i=0;i<couriers;i++)initial.add(nodes.get(rng.nextInt(nodes.size())));
        var records=new ArrayList<InputOrder>();double t=0;for(int i=0;i<orders;i++){t+=-Math.log(1-rng.nextDouble())*60/rate;records.add(new InputOrder("O%05d".formatted(i+1),pickups.get(rng.nextInt(pickups.size())).node(),deliveries.get(rng.nextInt(deliveries.size())).node(),t));}return new Scenario(List.copyOf(records),List.copyOf(initial),seed);
    }
    public static Map<String,Object> run(PoiNetwork network,Scenario scenario,Planner.Strategy strategy,int capacity,double speed,int maxPasses){
        var couriers=new ArrayList<Courier>();for(int i=0;i<scenario.courierNodes.size();i++)couriers.add(new Courier("C%03d".formatted(i+1),scenario.courierNodes.get(i),capacity));
        var planner=new Planner(network,couriers,speed,strategy,maxPasses);var events=new PriorityQueue<Event>(Comparator.comparingDouble(Event::time).thenComparingInt(Event::priority).thenComparingLong(Event::serial));long serial=0;
        for(var o:scenario.orders)events.add(new Event(o.createdAt,1,serial++,o,null,0));var moving=new HashSet<String>();var walked=new LinkedHashMap<String,Double>();for(var c:couriers)walked.put(c.id,0.);double now=0;
        while(!events.isEmpty()){
            var event=events.poll();now=event.time;
            if(event.order!=null){var o=event.order;planner.submit(new Order(o.id,o.pickup,o.delivery,o.createdAt));}
            else {moving.remove(event.courierId);walked.merge(event.courierId,event.length,Double::sum);}
            for(var c:couriers)while(!c.route.isEmpty()&&!moving.contains(c.id)){
                var stop=c.route.getFirst();if(c.currentNode.equals(stop.node())){planner.complete(c.id,stop.orderId(),stop.kind(),now);continue;}
                var path=network.graph.nodePath(c.currentNode,stop.node());var next=path.get(1);double length=network.graph.edge(c.currentNode,next).length();
                // currentNode is the committed edge's next-node planning anchor.
                // The edge still consumes its complete distance and travel time.
                c.currentNode=next;moving.add(c.id);events.add(new Event(now+length/speed,0,serial++,null,c.id,length));
            }
        }
        if(planner.orders.size()!=scenario.orders.size()||planner.orders.values().stream().anyMatch(o->o.status!=Status.DELIVERED))throw new IllegalStateException("Simulation ended with unserved orders");
        var delays=new LinkedHashMap<String,Double>();for(var o:planner.orders.values())delays.put(o.id,o.deliveredAt-o.createdAt);double[] loads=walked.values().stream().mapToDouble(Double::doubleValue).toArray();double mean=Arrays.stream(loads).average().orElse(0);double variance=Arrays.stream(loads).map(v->(v-mean)*(v-mean)).average().orElse(0);
        var result=new LinkedHashMap<String,Object>();result.put("strategy",strategy.name().toLowerCase(Locale.ROOT));result.put("seed",scenario.seed);result.put("order_count",scenario.orders.size());result.put("courier_count",couriers.size());result.put("total_distance_m",Arrays.stream(loads).sum());result.put("average_delivery_s",delays.values().stream().mapToDouble(Double::doubleValue).average().orElse(0));result.put("maximum_delivery_s",delays.values().stream().mapToDouble(Double::doubleValue).max().orElse(0));result.put("load_cv",mean==0?0:Math.sqrt(variance)/mean);result.put("completion_rate",1.0);result.put("finished_at_s",now);result.put("courier_distances_m",walked);result.put("delivery_times_s",delays);return result;
    }
}
