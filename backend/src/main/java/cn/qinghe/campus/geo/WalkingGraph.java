package cn.qinghe.campus.geo;

import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import static cn.qinghe.campus.geo.Geo.Point;

public class WalkingGraph {
    public record Edge(String from,String to,double length,List<Point> geometry) {
        public Edge {if(!Double.isFinite(length)||length<=0)throw new IllegalArgumentException("Positive edge length required");geometry=List.copyOf(geometry);}
    }
    public record Snap(String node,double distanceM) {}
    private record QueueNode(String node,double distance,long serial) {}
    private record Paths(Map<String,Double> distances,Map<String,String> previous) {}
    public final LinkedHashMap<String,Point> nodes=new LinkedHashMap<>();
    public final Map<String,String> metadata=new LinkedHashMap<>();
    public final List<Edge> edges=new ArrayList<>();
    private final Map<String,List<Edge>> outgoing=new LinkedHashMap<>();
    private final Map<String,Paths> cache=new ConcurrentHashMap<>();
    public void addNode(String id,Point p){nodes.put(id,p);outgoing.putIfAbsent(id,new ArrayList<>());cache.clear();}
    public void addEdge(Edge e){if(!nodes.containsKey(e.from)||!nodes.containsKey(e.to))throw new IllegalArgumentException("Missing node");edges.add(e);outgoing.get(e.from).add(e);cache.clear();}
    public Snap nearest(Point p,double limit){
        String best=null;double distance=Double.POSITIVE_INFINITY;
        for(var e:nodes.entrySet()){double d=Geo.meters(p,e.getValue());if(d<distance){distance=d;best=e.getKey();}}
        if(best==null||distance>limit)throw new IllegalArgumentException("Point exceeds nearest-node snapping limit: "+distance+" m");return new Snap(best,distance);
    }
    public Edge edge(String from,String to){return outgoing.getOrDefault(from,List.of()).stream().filter(e->e.to.equals(to)).min(Comparator.comparingDouble(Edge::length)).orElseThrow(()->new IllegalArgumentException("No edge"));}
    private Paths dijkstra(String source){
        if(!nodes.containsKey(source))throw new IllegalArgumentException("Missing source node");
        var distances=new HashMap<String,Double>();var previous=new HashMap<String,String>();
        var queue=new PriorityQueue<QueueNode>(Comparator.comparingDouble(QueueNode::distance).thenComparingLong(QueueNode::serial));long serial=0;
        distances.put(source,0.);queue.add(new QueueNode(source,0,serial++));
        while(!queue.isEmpty()){
            var current=queue.poll();if(current.distance>distances.get(current.node))continue;
            for(var edge:outgoing.get(current.node)){
                double value=current.distance+edge.length;
                if(value<distances.getOrDefault(edge.to,Double.POSITIVE_INFINITY)){distances.put(edge.to,value);previous.put(edge.to,current.node);queue.add(new QueueNode(edge.to,value,serial++));}
            }
        }
        return new Paths(distances,previous);
    }
    public double distance(String from,String to){if(!nodes.containsKey(to))throw new IllegalArgumentException("Missing destination");return cache.computeIfAbsent(from,this::dijkstra).distances.getOrDefault(to,Double.POSITIVE_INFINITY);}
    public List<String> nodePath(String from,String to){
        if(!Double.isFinite(distance(from,to)))throw new IllegalArgumentException("Disconnected nodes");
        var result=new ArrayList<String>();var previous=cache.get(from).previous;String node=to;
        while(true){result.add(node);if(node.equals(from))break;node=previous.get(node);}
        Collections.reverse(result);return result;
    }
    public List<Point> coordinates(String from,String to){
        var path=nodePath(from,to);if(path.size()==1)return List.of(nodes.get(from));
        var result=new ArrayList<Point>();
        for(int i=1;i<path.size();i++){
            var edge=edge(path.get(i-1),path.get(i));var coords=new ArrayList<>(edge.geometry);
            var origin=nodes.get(edge.from);
            if(Geo.meters(origin,coords.getFirst())>Geo.meters(origin,coords.getLast()))Collections.reverse(coords);
            if(!result.isEmpty()&&result.getLast().equals(coords.getFirst()))coords.removeFirst();result.addAll(coords);
        }
        return result;
    }
    public int components(){
        var neighbors=new HashMap<String,Set<String>>();for(var n:nodes.keySet())neighbors.put(n,new HashSet<>());
        for(var e:edges){neighbors.get(e.from).add(e.to);neighbors.get(e.to).add(e.from);}
        var seen=new HashSet<String>();int count=0;
        for(var node:nodes.keySet())if(seen.add(node)){count++;var q=new ArrayDeque<String>();q.add(node);while(!q.isEmpty())for(var next:neighbors.get(q.remove()))if(seen.add(next))q.add(next);}
        return count;
    }
}
