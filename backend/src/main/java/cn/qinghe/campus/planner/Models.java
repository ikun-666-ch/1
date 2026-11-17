package cn.qinghe.campus.planner;

import java.util.*;

public final class Models {
    private Models() {}
    public enum Status {PENDING,ACCEPTED,PICKED,DELIVERING,DELIVERED,COMPLETED,CANCELLED}
    public enum Kind {PICKUP,DELIVERY}
    public record Stop(String orderId,Kind kind,String node) {}
    public static class Order {
        public final String id,pickup,delivery;public final double createdAt;
        public Status status=Status.PENDING;public String courierId;public String ownerUserId;public Double pickedAt,deliveredAt;
        public Order(String id,String pickup,String delivery,double createdAt){if(!Double.isFinite(createdAt))throw new IllegalArgumentException("Invalid creation time");this.id=id;this.pickup=pickup;this.delivery=delivery;this.createdAt=createdAt;}
    }
    public static class Courier {
        public final String id;public String currentNode;public final int capacity;public boolean online=true;public boolean acceptingNewOrders=true;
        public List<Stop> route=new ArrayList<>();public final Set<String> carried=new HashSet<>();
        public Courier(String id,String currentNode,int capacity){if(capacity<1)throw new IllegalArgumentException("Capacity must be positive");this.id=id;this.currentNode=currentNode;this.capacity=capacity;}
    }
    public static Status transition(Status from,Status to){
        boolean allowed=switch(from){case PENDING->to==Status.ACCEPTED||to==Status.CANCELLED;case ACCEPTED->to==Status.PICKED||to==Status.CANCELLED;case PICKED->to==Status.DELIVERING;case DELIVERING->to==Status.DELIVERED;case DELIVERED->to==Status.COMPLETED;default->false;};
        if(!allowed)throw new IllegalArgumentException("Illegal transition: "+from+" → "+to);return to;
    }
}
