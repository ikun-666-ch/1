package cn.qinghe.campus;

import cn.qinghe.campus.geo.*;
import cn.qinghe.campus.planner.*;
import cn.qinghe.campus.planner.Models.Order;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.*;
import java.util.*;
import static cn.qinghe.campus.planner.Models.*;
import static org.junit.jupiter.api.Assertions.*;

class PlannerTest {
    static PoiNetwork line(){var g=new WalkingGraph();for(int i=0;i<5;i++)g.addNode(""+i,new Geo.Point(120+i*.0001,30));for(int i=0;i<4;i++){var a=""+i;var b=""+(i+1);g.addEdge(new WalkingGraph.Edge(a,b,10,List.of(g.nodes.get(a),g.nodes.get(b))));g.addEdge(new WalkingGraph.Edge(b,a,10,List.of(g.nodes.get(b),g.nodes.get(a))));}return new PoiNetwork(g);}
    static List<Stop> pair(String id,String a,String b){return List.of(new Stop(id,Kind.PICKUP,a),new Stop(id,Kind.DELIVERY,b));}
    static Planner planner(PoiNetwork n,Courier...couriers){return new Planner(n,List.of(couriers),1.2,Planner.Strategy.DYNAMIC,20);}
    @Test void precedenceUniquenessAndCapacity(){var a=pair("A","1","4");var b=pair("B","2","3");assertTrue(Insertion.feasible(List.of(a.get(0),a.get(1),b.get(0),b.get(1)),1,Set.of()));assertFalse(Insertion.feasible(List.of(a.get(1),a.get(0)),1,Set.of()));assertFalse(Insertion.feasible(List.of(a.get(0),b.get(0),a.get(1),b.get(1)),1,Set.of()));assertTrue(Insertion.feasible(List.of(a.get(0),b.get(0),a.get(1),b.get(1)),2,Set.of()));assertFalse(Insertion.feasible(List.of(a.get(0),a.get(0),a.get(1)),2,Set.of()));assertTrue(Insertion.feasible(List.of(a.get(1)),1,Set.of("A")));assertFalse(Insertion.feasible(List.of(),1,Set.of("A")));}
    static void permutations(List<Stop> remaining,List<Stop> prefix,List<List<Stop>> out){if(remaining.isEmpty()){out.add(List.copyOf(prefix));return;}for(int i=0;i<remaining.size();i++){var next=new ArrayList<>(remaining);var p=new ArrayList<>(prefix);p.add(next.remove(i));permutations(next,p,out);}}
    @ParameterizedTest @ValueSource(ints={1,2,3}) void cheapestMatchesIndependentBruteForce(int capacity){
        var old=new ArrayList<>(pair("A","3","0"));old.addAll(pair("B","2","4"));var added=pair("NEW","1","3");var all=new ArrayList<>(old);all.addAll(added);var candidates=new ArrayList<List<Stop>>();permutations(all,List.of(),candidates);
        for(String start:List.of("0","2","4")){
            double exact=Double.POSITIVE_INFINITY;
            for(var route:candidates){if(!route.stream().filter(s->!s.orderId().equals("NEW")).toList().equals(old))continue;var onboard=new HashSet<String>();boolean legal=true;double cost=0;int previous=Integer.parseInt(start);
                for(var s:route){if(s.kind()==Kind.PICKUP){if(!onboard.add(s.orderId())||onboard.size()>capacity){legal=false;break;}}else if(!onboard.remove(s.orderId())){legal=false;break;}cost+=Math.abs(Integer.parseInt(s.node())-previous)*10;previous=Integer.parseInt(s.node());}
                if(legal&&onboard.isEmpty())exact=Math.min(exact,cost);
            }
            assertEquals(exact,Insertion.cheapest(start,old,added.get(0),added.get(1),capacity,Set.of(),line()::distance).distanceM(),1e-9);
        }
    }
    @Test void localSearchPreservesConstraintsAndImproves(){var n=line();var route=new ArrayList<>(pair("A","4","0"));route.addAll(pair("B","3","1"));route.addAll(pair("C","2","4"));var best=Insertion.improve("0",route,2,Set.of(),n::distance,20);assertTrue(Insertion.feasible(best,2,Set.of()));assertEquals(new HashSet<>(route),new HashSet<>(best));assertTrue(Insertion.cost("0",best,n::distance)<Insertion.cost("0",route,n::distance));}
    @Test void globalAssignmentAndTinyGlobalOptimum(){var n=line();var p=planner(n,new Courier("far","0",5),new Courier("near","3",5));assertEquals("near",p.submit(new Order("A","3","4",0)));p=planner(n,new Courier("C","0",2));p.submit(new Order("A","3","0",0));p.submit(new Order("B","2","4",1));assertEquals(80.,p.planRoute("C").get("total_distance_m"));}
    @Test void queueOfflinePickedOwnershipAndCancellation(){var n=line();var a=new Courier("A","0",1);a.online=false;var b=new Courier("B","4",1);b.online=false;var p=planner(n,a,b);assertNull(p.submit(new Order("O1","1","4",0)));p.setOnline("A",true);assertEquals("A",p.orders.get("O1").courierId);p.setOnline("A",false);assertEquals(Status.PENDING,p.orders.get("O1").status);p.setOnline("B",true);b.currentNode="1";p.complete("B","O1",Kind.PICKUP,10);assertThrows(IllegalArgumentException.class,()->p.setOnline("B",false));assertThrows(IllegalArgumentException.class,()->p.cancel("O1"));p.setOnline("A",true);p.submit(new Order("O2","0","1",11));assertEquals("B",p.orders.get("O1").courierId);p.cancel("O2");assertEquals(Status.CANCELLED,p.orders.get("O2").status);}
    @Test void completionMustFollowStopAndLocation(){var c=new Courier("C","0",5);var p=planner(line(),c);p.submit(new Order("A","1","4",0));assertThrows(IllegalArgumentException.class,()->p.complete("C","A",Kind.DELIVERY,0));assertThrows(IllegalArgumentException.class,()->p.complete("C","A",Kind.PICKUP,0));c.currentNode="1";p.complete("C","A",Kind.PICKUP,10);c.currentNode="4";p.complete("C","A",Kind.DELIVERY,40);assertEquals(Status.DELIVERED,p.orders.get("A").status);assertTrue(c.carried.isEmpty());}
    @Test void routeSegmentsAndCoordinates(){var p=planner(line(),new Courier("C","0",5));p.submit(new Order("A","1","4",0));var plan=p.planRoute("C");assertEquals(40.,plan.get("total_distance_m"));assertEquals(40/1.2,(double)plan.get("estimated_duration_s"));assertEquals(5,((List<?>)plan.get("coordinates")).size());assertEquals("WGS84",plan.get("coordinate_system"));}
    @Test void midEdgeInsertionDoesNotTeleportAndFcfsIncludesQueue(){var scenario=new Simulator.Scenario(List.of(new Simulator.InputOrder("A","2","4",0),new Simulator.InputOrder("B","2","4",15)),List.of("0"),42);var n=line();var a=Simulator.run(n,scenario,Planner.Strategy.DYNAMIC,2,1,20);var b=Simulator.run(n,scenario,Planner.Strategy.FCFS,2,1,20);assertEquals(40.,a.get("total_distance_m"));assertEquals(Map.of("A",40.,"B",25.),a.get("delivery_times_s"));assertEquals(80.,b.get("total_distance_m"));assertEquals(Map.of("A",40.,"B",65.),b.get("delivery_times_s"));}
    @Test void stateMachineRejectsSkipsAndTerminalChanges(){assertEquals(Status.ACCEPTED,Models.transition(Status.PENDING,Status.ACCEPTED));for(var from:List.of(Status.PICKED,Status.DELIVERING,Status.DELIVERED,Status.COMPLETED,Status.CANCELLED))assertThrows(IllegalArgumentException.class,()->Models.transition(from,Status.CANCELLED));assertThrows(IllegalArgumentException.class,()->Models.transition(Status.PENDING,Status.DELIVERED));}
    @Test void replaysAllPreMigrationScenariosWithoutPython() throws Exception {
        var root=Path.of("..").toAbsolutePath().normalize();var n=new PoiNetwork(GraphFormats.readGraphml(Path.of(getClass().getResource("/reference-graph.graphml").toURI())));var json=new ObjectMapper().readTree(getClass().getResourceAsStream("/reference-simulation.json"));
        for(var input:json.path("scenarios")){
            var orders=new ArrayList<Simulator.InputOrder>();for(var o:input.path("orders"))orders.add(new Simulator.InputOrder(o.get(0).asText(),o.get(1).asText(),o.get(2).asText(),o.get(3).asDouble()));var nodes=new ArrayList<String>();input.path("courier_nodes").forEach(v->nodes.add(v.asText()));long seed=input.path("seed").asLong();var scenario=new Simulator.Scenario(orders,nodes,seed);
            for(var strategy:Planner.Strategy.values()){
                var actual=Simulator.run(n,scenario,strategy,5,1.2,20);
                for(var expected:json.path("results"))if(expected.path("seed").asLong()==seed&&expected.path("strategy").asText().equals(strategy.name().toLowerCase(Locale.ROOT))){for(String metric:List.of("total_distance_m","average_delivery_s","maximum_delivery_s","load_cv"))assertEquals(expected.path(metric).asDouble(),((Number)actual.get(metric)).doubleValue(),1e-6,"seed="+seed+" strategy="+strategy+" metric="+metric);}
            }
        }
    }
    @Test void excludesOwnerAndCouriersNotAcceptingNewTasks(){
        var own=new Courier("owner","0",5);var stale=new Courier("stale","0",5);stale.acceptingNewOrders=false;
        var p=planner(line(),own,stale);var order=new Order("A","0","1",0);order.ownerUserId="owner";
        assertNull(p.submit(order));stale.acceptingNewOrders=true;p.retryQueue();assertEquals("stale",order.courierId);
    }

}
