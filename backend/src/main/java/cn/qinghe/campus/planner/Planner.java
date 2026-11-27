package cn.qinghe.campus.planner;

import cn.qinghe.campus.geo.PoiNetwork;
import cn.qinghe.campus.geo.Geo.Point;
import java.util.*;
import static cn.qinghe.campus.planner.Models.*;

/** Independent dynamic routing engine: HTTP and MySQL are deliberately outside it. */
public class Planner {
    public enum Strategy {FCFS,NEAREST,DYNAMIC}
    public final PoiNetwork network;public final LinkedHashMap<String,Courier> couriers=new LinkedHashMap<>();public final LinkedHashMap<String,Order> orders=new LinkedHashMap<>();
    public final double speed;public final Strategy strategy;public final int maxPasses;
    public boolean automaticAssignment=true;
    private record Candidate(double score,Courier courier,List<Stop> route) {}
    public Planner(PoiNetwork network,List<Courier> couriers,double speed,Strategy strategy,int maxPasses){
        if(!Double.isFinite(speed)||speed<=0)throw new IllegalArgumentException("Speed must be positive");
        for(var c:couriers)if(this.couriers.put(c.id,c)!=null)throw new IllegalArgumentException("Duplicate courier");this.network=network;this.speed=speed;this.strategy=strategy;this.maxPasses=maxPasses;
    }
    public String submit(Order order){
        if(orders.containsKey(order.id)||order.status!=Status.PENDING||order.courierId!=null)throw new IllegalArgumentException("Duplicate/invalid order");
        if(!Double.isFinite(network.distance(order.pickup,order.delivery)))throw new IllegalArgumentException("Unreachable order");orders.put(order.id,order);retryQueue();return order.courierId;
    }
    public void retryQueue(){if(!automaticAssignment)return;orders.values().stream().filter(o->o.status==Status.PENDING).sorted(Comparator.comparingDouble((Order o)->o.createdAt).thenComparing(o->o.id)).toList().forEach(this::assign);}
    private void assign(Order order){
        if(order.status!=Status.PENDING)return;var pickup=new Stop(order.id,Kind.PICKUP,order.pickup);var delivery=new Stop(order.id,Kind.DELIVERY,order.delivery);var candidates=new ArrayList<Candidate>();
        for(var c:couriers.values().stream().sorted(Comparator.comparing(c->c.id)).toList()){
            if(!c.online||!c.acceptingNewOrders||c.id.equals(order.ownerUserId)||(strategy==Strategy.FCFS&&(!c.route.isEmpty()||!c.carried.isEmpty())))continue;
            if(strategy==Strategy.DYNAMIC){var result=Insertion.cheapest(c.currentNode,c.route,pickup,delivery,c.capacity,c.carried,network::distance);if(result!=null)candidates.add(new Candidate(result.incrementalDistanceM(),c,result.route()));}
            else {var route=new ArrayList<>(c.route);route.add(pickup);route.add(delivery);if(Insertion.feasible(route,c.capacity,c.carried)&&Double.isFinite(Insertion.cost(c.currentNode,route,network::distance))){List<Stop> planned=strategy==Strategy.NEAREST?Insertion.nearest(c.currentNode,route,c.capacity,c.carried,network::distance):route;candidates.add(new Candidate(network.distance(c.currentNode,order.pickup),c,planned));}}
        }
        if(candidates.isEmpty())return;var best=candidates.stream().min(Comparator.comparingDouble(Candidate::score).thenComparing(s->s.courier.id)).orElseThrow();var c=best.courier;
        accept(order,c,best.route);
    }
    public boolean claim(String orderId,String courierId){
        var order=orders.get(orderId);var courier=couriers.get(courierId);
        if(order==null||order.status!=Status.PENDING||order.courierId!=null||courier==null||
           !courier.online||!courier.acceptingNewOrders||courier.id.equals(order.ownerUserId))return false;
        var pickup=new Stop(order.id,Kind.PICKUP,order.pickup);
        var delivery=new Stop(order.id,Kind.DELIVERY,order.delivery);
        var insertion=Insertion.cheapest(courier.currentNode,courier.route,pickup,delivery,courier.capacity,courier.carried,network::distance);
        if(insertion==null)return false;
        accept(order,courier,insertion.route());
        return true;
    }
    private void accept(Order order,Courier courier,List<Stop> route){
        courier.route=new ArrayList<>(route);
        optimize(courier);
        order.courierId=courier.id;
        order.status=transition(order.status,Status.ACCEPTED);
    }
    private void optimize(Courier c){if(strategy==Strategy.DYNAMIC)c.route=Insertion.improve(c.currentNode,c.route,c.capacity,c.carried,network::distance,maxPasses);else if(strategy==Strategy.NEAREST)c.route=Insertion.nearest(c.currentNode,c.route,c.capacity,c.carried,network::distance);}
    public void cancel(String id){var o=orders.get(id);if(o==null)throw new IllegalArgumentException("Missing order");var target=transition(o.status,Status.CANCELLED);if(o.courierId!=null){var c=couriers.get(o.courierId);c.route.removeIf(s->s.orderId().equals(id));optimize(c);}o.status=target;o.courierId=null;retryQueue();}
    public void setOnline(String id,boolean online){var c=couriers.get(id);if(!online&&!c.carried.isEmpty())throw new IllegalArgumentException("Cannot go offline with picked parcels");c.online=online;if(!online){for(var o:orders.values())if(id.equals(o.courierId)&&o.status==Status.ACCEPTED){o.status=Status.PENDING;o.courierId=null;}c.route.clear();}couriers.values().stream().filter(v->v.online).forEach(this::optimize);retryQueue();}
    public void complete(String courierId,String orderId,Kind kind,double now){
        complete(courierId,orderId,kind,now,false);
    }
    public void complete(String courierId,String orderId,Kind kind,double now,boolean confirmedOutsideRadius){
        var c=couriers.get(courierId);if(c.route.isEmpty())throw new IllegalArgumentException("No stop");var stop=c.route.getFirst();
        if(!stop.orderId().equals(orderId)||stop.kind()!=kind||(!confirmedOutsideRadius&&!stop.node().equals(c.currentNode)))throw new IllegalArgumentException("Must complete next stop at its node");var o=orders.get(orderId);if(!courierId.equals(o.courierId))throw new IllegalArgumentException("Wrong courier");
        if(kind==Kind.PICKUP){var status=transition(o.status,Status.PICKED);if(c.carried.size()>=c.capacity)throw new IllegalArgumentException("Capacity exceeded");o.status=status;c.carried.add(orderId);o.pickedAt=now;}
        else {if(!c.carried.contains(orderId))throw new IllegalArgumentException("Order not picked");var current=o.status==Status.PICKED?transition(o.status,Status.DELIVERING):o.status;o.status=transition(current,Status.DELIVERED);c.carried.remove(orderId);o.deliveredAt=now;}
        c.route.removeFirst();optimize(c);retryQueue();
    }
    public Map<String,Object> planRoute(String id){
        var c=couriers.get(id);if(!Insertion.feasible(c.route,c.capacity,c.carried))throw new IllegalArgumentException("Infeasible route");var stops=new ArrayList<Map<String,Object>>();var coords=new ArrayList<Point>();String start=c.currentNode;double total=0;
        for(var stop:c.route){double d=network.distance(start,stop.node());if(!Double.isFinite(d))throw new IllegalArgumentException("Unreachable stop");var points=new ArrayList<>(network.graph.coordinates(start,stop.node()));if(!coords.isEmpty()&&coords.getLast().equals(points.getFirst()))points.removeFirst();coords.addAll(points);total+=d;stops.add(Map.of("order_id",stop.orderId(),"kind",stop.kind().name().toLowerCase(Locale.ROOT),"node",stop.node(),"segment_distance_m",d,"segment_duration_s",d/speed,"eta_s",total/speed));start=stop.node();}
        if(coords.isEmpty())coords.add(network.graph.nodes.get(start));return Map.of("courier_id",id,"stops",stops,"total_distance_m",total,"estimated_duration_s",total/speed,"walking_speed_mps",speed,"coordinate_system","WGS84","coordinates",coords.stream().map(p->List.of(p.longitude(),p.latitude())).toList());
    }
}
