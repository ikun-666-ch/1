package cn.qinghe.campus.planner;

import java.util.*;
import java.util.function.ToDoubleBiFunction;
import static cn.qinghe.campus.planner.Models.*;

public final class Insertion {
    private Insertion() {}
    public record Result(List<Stop> route,double distanceM,double incrementalDistanceM,int pickupIndex,int deliveryIndex) {}
    public static boolean feasible(List<Stop> route,int capacity,Set<String> carried){
        var onboard=new HashSet<>(carried);var picked=new HashSet<>(carried);var delivered=new HashSet<String>();if(onboard.size()>capacity)return false;
        for(var stop:route){if(stop.kind()==Kind.PICKUP){if(picked.contains(stop.orderId())||delivered.contains(stop.orderId()))return false;picked.add(stop.orderId());onboard.add(stop.orderId());if(onboard.size()>capacity)return false;}else{if(!onboard.remove(stop.orderId())||!delivered.add(stop.orderId()))return false;}}
        return onboard.isEmpty();
    }
    public static double cost(String start,List<Stop> route,ToDoubleBiFunction<String,String> distance){double sum=0;for(var s:route){sum+=distance.applyAsDouble(start,s.node());start=s.node();}return sum;}
    public static Result cheapest(String start,List<Stop> route,Stop pickup,Stop delivery,int capacity,Set<String> carried,ToDoubleBiFunction<String,String> distance){
        if(!pickup.orderId().equals(delivery.orderId())||pickup.kind()!=Kind.PICKUP||delivery.kind()!=Kind.DELIVERY)throw new IllegalArgumentException("Matching pickup/delivery pair required");
        double baseline=cost(start,route,distance);if(!Double.isFinite(baseline)||!feasible(route,capacity,carried))throw new IllegalArgumentException("Existing route invalid");Result best=null;
        for(int i=0;i<=route.size();i++)for(int j=i+1;j<=route.size()+1;j++){
            var next=new ArrayList<>(route);next.add(i,pickup);next.add(j,delivery);if(!feasible(next,capacity,carried))continue;double value=cost(start,next,distance);
            if(Double.isFinite(value)&&(best==null||value<best.distanceM-1e-8))best=new Result(next,value,value-baseline,i,j);
        }
        return best;
    }
    public static List<Stop> improve(String start,List<Stop> route,int capacity,Set<String> carried,ToDoubleBiFunction<String,String> distance,int maxPasses){
        if(!feasible(route,capacity,carried))throw new IllegalArgumentException("Cannot optimize invalid route");var result=new ArrayList<>(route);
        for(int pass=0;pass<maxPasses;pass++){
            double best=cost(start,result,distance);List<Stop> improved=null;
            for(int i=0;i<result.size();i++)for(int j=0;j<result.size();j++){
                if(i==j)continue;var next=new ArrayList<>(result);var stop=next.remove(i);next.add(j,stop);if(!feasible(next,capacity,carried))continue;double value=cost(start,next,distance);if(value<best-1e-8){best=value;improved=next;}
            }
            if(improved==null)break;result=new ArrayList<>(improved);
        }
        return result;
    }
    public static List<Stop> nearest(String start,List<Stop> stops,int capacity,Set<String> carried,ToDoubleBiFunction<String,String> distance){
        var remaining=new ArrayList<>(stops);var onboard=new HashSet<>(carried);var result=new ArrayList<Stop>();
        while(!remaining.isEmpty()){
            String from=start;var legal=remaining.stream().filter(s->s.kind()==Kind.DELIVERY?onboard.contains(s.orderId()):!onboard.contains(s.orderId())&&onboard.size()<capacity).toList();
            var next=legal.stream().min(Comparator.comparingDouble((Stop s)->distance.applyAsDouble(from,s.node())).thenComparing(Stop::orderId).thenComparing(s->s.kind().name())).orElseThrow(()->new IllegalArgumentException("No legal next stop"));
            remaining.remove(next);result.add(next);if(next.kind()==Kind.PICKUP)onboard.add(next.orderId());else onboard.remove(next.orderId());start=next.node();
        }
        if(!feasible(result,capacity,carried))throw new IllegalArgumentException("Nearest neighbor violated constraints");return result;
    }
}
