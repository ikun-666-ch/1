package cn.qinghe.campus.business;

import cn.qinghe.campus.api.*;
import cn.qinghe.campus.api.Security.Principal;
import cn.qinghe.campus.wallet.WalletService;
import cn.qinghe.campus.geo.Geo;
import cn.qinghe.campus.geo.Geo.Point;
import cn.qinghe.campus.planner.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.*;
import java.math.BigDecimal;
import static cn.qinghe.campus.api.Security.*;
import static cn.qinghe.campus.planner.Models.*;

/** Database is authoritative. All dispatch writes share a row mutex across JVMs.
 * A fresh planner is hydrated per transaction, so rollbacks cannot leak memory state. */
@Service
public class DispatchService {
    private static final int STOP_RADIUS_METERS = 80;
    private static final int STOP_CONFIRMATION_SECONDS = 3;
    private static final int STOP_CONFIRMATION_TTL_SECONDS = 120;
    private final JdbcTemplate db;private final BusinessDataset data;private final WalletService wallet;
    private final boolean studentVerificationRequired;
    @Value("${app.automatic-assignment:false}") private boolean automaticAssignment;
    @Value("${app.order-communication-required:false}") private boolean communicationRequired;

    private void requireCustomerPhone(Principal actor){
        if(communicationRequired&&!Boolean.TRUE.equals(db.queryForObject(
            "SELECT EXISTS(SELECT 1 FROM users WHERE id=? AND phone IS NOT NULL AND phone_verified_at IS NOT NULL)",
            Boolean.class,actor.id())))throw new ApiException(403,"请先在个人中心验证手机号");
    }
    public DispatchService(JdbcTemplate db,BusinessDataset data,WalletService wallet,
                           @Value("${app.student-verification-required}") boolean studentVerificationRequired){
        this.db=db;this.data=data;this.wallet=wallet;this.studentVerificationRequired=studentVerificationRequired;
    }
    static double number(Map<String,Object> row,String key){return ((Number)row.get(key)).doubleValue();}
    static boolean yes(Object value){return Boolean.TRUE.equals(value)||"1".equals(String.valueOf(value));}
    static String text(String value){return value==null?"":value;}
    private void lock(Principal actor){
        db.queryForMap("SELECT * FROM dispatch_state WHERE id=1 FOR UPDATE");
        var users=db.queryForList("SELECT role,disabled FROM users WHERE id=?",actor.id());
        if(users.isEmpty()||yes(users.getFirst().get("disabled")))throw new ApiException(403,"账号不可用");
        if(!Objects.equals(users.getFirst().get("role"),actor.role()))throw new ApiException(403,"账号权限已变更");
    }
    private void bump(){db.update("UPDATE dispatch_state SET revision=revision+1 WHERE id=1");db.update("UPDATE cache_revisions SET revision=revision+1 WHERE id=1");}
    private void admin(Principal actor){if(!actor.role().equals("admin"))throw new ApiException(403,"需要管理员权限");}
    private void requireCourier(Principal actor){
        if(!db.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM users u LEFT JOIN student_identities s ON s.user_id=u.id
            WHERE u.id=? AND (u.role='courier' OR s.courier_approved=TRUE)
              AND (? OR (u.student_number IS NOT NULL AND u.courier_full_name IS NOT NULL)))
            """,Boolean.class,actor.id(),!studentVerificationRequired))
            throw new ApiException(403,"需要骑手权限，请先完善骑手资料");
    }
    private Map<String,Object> row(String id){var rows=db.queryForList("SELECT * FROM delivery_orders WHERE id=?",id);if(rows.isEmpty())throw new ApiException(404,"订单不存在");return rows.getFirst();}
    private void participant(Principal actor,Map<String,Object> order){if(!actor.role().equals("admin")&&!actor.id().equals(order.get("owner_id"))&&!actor.id().equals(order.get("courier_id")))throw new ApiException(404,"订单不存在");}
    private void owner(Principal actor,Map<String,Object> order){if(!actor.id().equals(order.get("owner_id")))throw new ApiException(403,"仅下单用户可操作");}
    private Map<String,Object> profile(String id){var rows=db.queryForList("SELECT * FROM courier_profiles WHERE user_id=?",id);if(rows.isEmpty())throw new ApiException(409,"请先上报位置");return rows.getFirst();}
    private boolean fresh(Map<String,Object> profile){return profile.get("location_at")!=null&&now()-number(profile,"location_at")<=300;}
    public Map<String,Object> settings(){return db.queryForMap("SELECT * FROM business_settings WHERE id=1");}
    private Pricing pricing(Map<String,Object> rules){return new Pricing((BigDecimal)rules.get("base_price"),number(rules,"included_distance_m"),number(rules,"step_distance_m"),(BigDecimal)rules.get("step_price"));}
    private Map<String,Object> usable(String id,String type){
        var rows=db.queryForList("SELECT * FROM business_pois WHERE id=? AND type=? AND routing_enabled=TRUE",id,type);
        if(rows.isEmpty())throw new ApiException(422,"取送点未核准坐标或未启用");return rows.getFirst();
    }
    private Map<String,Object> quoteInternal(BusinessInputs.OrderInput input){
        var pickup=usable(input.pickupPoiId(),"pickup");var delivery=usable(input.deliveryPoiId(),"delivery");
        double distance=data.network.distance((String)pickup.get("node"),(String)delivery.get("node"));
        if(!Double.isFinite(distance))throw new ApiException(422,"取送点路网不连通");var rules=settings();
        return Map.of("distance_m",distance,"amount",pricing(rules).quote(distance),"currency","CNY","pricing_version",rules.get("version"),"example",data.example,"payment_provider",wallet.enabled()?"wallet":"mock","pricing",Map.of("base_price",rules.get("base_price"),"included_distance_m",rules.get("included_distance_m"),"step_distance_m",rules.get("step_distance_m"),"step_price",rules.get("step_price")));
    }
    @Transactional(readOnly=true) public Map<String,Object> quote(BusinessInputs.OrderInput input){return quoteInternal(input);}
    @Transactional public Map<String,Object> create(Principal actor,String key,BusinessInputs.OrderInput input){
        lock(actor);requireCustomerPhone(actor);if(key==null||!key.matches("[A-Za-z0-9_-]{8,64}"))throw new ApiException(422,"Idempotency-Key 须为8至64位字母、数字、下划线或短横线");
        String requestHash=hash(java.util.stream.Stream.of(input.pickupPoiId(),input.deliveryPoiId(),text(input.pickupCode()),text(input.note())).map(v->Base64.getEncoder().encodeToString(v.getBytes(java.nio.charset.StandardCharsets.UTF_8))).collect(java.util.stream.Collectors.joining(".")));
        var previous=db.queryForList("SELECT * FROM delivery_orders WHERE owner_id=? AND request_key=?",actor.id(),key);
        if(!previous.isEmpty()){
            if(!previous.getFirst().get("request_hash").equals(requestHash))throw new ApiException(409,"同一幂等键不能用于不同订单内容");
            return detail(actor,(String)previous.getFirst().get("id"));
        }
        var quote=quoteInternal(input);var pickup=usable(input.pickupPoiId(),"pickup");var delivery=usable(input.deliveryPoiId(),"delivery");String id=id();
        db.update("INSERT INTO delivery_orders(id,owner_id,pickup_poi_id,delivery_poi_id,pickup_node,delivery_node,pickup_name,delivery_name,pickup_longitude,pickup_latitude,delivery_longitude,delivery_latitude,distance_m,amount,pricing_version,pickup_code,note,created_at,request_key,request_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            id,actor.id(),input.pickupPoiId(),input.deliveryPoiId(),pickup.get("node"),delivery.get("node"),pickup.get("name"),delivery.get("name"),pickup.get("longitude"),pickup.get("latitude"),delivery.get("longitude"),delivery.get("latitude"),quote.get("distance_m"),quote.get("amount"),quote.get("pricing_version"),text(input.pickupCode()),text(input.note()),now(),key,requestHash);
        event(id,actor,"created",null,"pending",null,"");bump();return detail(actor,id);
    }
    private void event(String id,Principal actor,String kind,String from,String to,String courier,String reason){
        db.update("INSERT INTO order_events(id,order_id,actor_id,kind,from_status,to_status,courier_id,occurred_at,reason) VALUES(?,?,?,?,?,?,?,?,?)",id(),id,actor.id(),kind,from,to,courier,now(),reason);
    }
    private record Snapshot(Planner planner,Map<String,Map<String,Object>> orders) {}
    private Snapshot hydrate(){
        var rules=settings();var couriers=new ArrayList<Courier>();
        for(var p:db.queryForList("SELECT c.*,u.disabled,((u.role='courier' OR s.courier_approved=TRUE) AND (? OR (u.student_number IS NOT NULL AND u.courier_full_name IS NOT NULL))) AS can_dispatch FROM courier_profiles c JOIN users u ON u.id=c.user_id LEFT JOIN student_identities s ON s.user_id=c.user_id ORDER BY c.user_id",!studentVerificationRequired)){
            if(p.get("current_node")==null)continue;
            var c=new Courier((String)p.get("user_id"),(String)p.get("current_node"),((Number)rules.get("capacity")).intValue());
            c.online=yes(p.get("online"));c.acceptingNewOrders=c.online&&fresh(p)&&!yes(p.get("disabled"))&&yes(p.get("can_dispatch"));
            couriers.add(c);
        }
        var planner=new Planner(data.network,couriers,number(rules,"walking_speed_mps"),Planner.Strategy.DYNAMIC,20);
        planner.automaticAssignment=automaticAssignment;
        var originals=new LinkedHashMap<String,Map<String,Object>>();
        for(var row:db.queryForList("SELECT * FROM delivery_orders WHERE payment_status='paid' AND status IN ('pending','accepted','picked','delivering') ORDER BY created_at,id")){
            var o=new Order((String)row.get("id"),(String)row.get("pickup_node"),(String)row.get("delivery_node"),number(row,"created_at"));
            o.ownerUserId=(String)row.get("owner_id");o.courierId=(String)row.get("courier_id");o.status=Status.valueOf(((String)row.get("status")).toUpperCase(Locale.ROOT));
            o.pickedAt=(Double)row.get("picked_at");o.deliveredAt=(Double)row.get("delivered_at");
            planner.orders.put(o.id,o);originals.put(o.id,row);
            if(o.courierId!=null){var c=planner.couriers.get(o.courierId);if(c==null)throw new IllegalStateException("Missing assigned courier");if(o.status==Status.PICKED||o.status==Status.DELIVERING)c.carried.add(o.id);}
        }
        for(var s:db.queryForList("SELECT * FROM courier_route_stops ORDER BY courier_id,position")){
            var c=planner.couriers.get(s.get("courier_id"));if(c==null)throw new IllegalStateException("Missing route courier");
            var o=planner.orders.get(s.get("order_id"));if(o==null||!c.id.equals(o.courierId))throw new IllegalStateException("Route ownership mismatch");
            c.route.add(new Stop(o.id,Kind.valueOf(((String)s.get("kind")).toUpperCase(Locale.ROOT)),(String)s.get("node")));
        }
        for(var c:couriers)if(!Insertion.feasible(c.route,c.capacity,c.carried))throw new ApiException(409,"现有路线不满足容量，请先完成在途订单后修改容量");
        for(var o:planner.orders.values())if(o.courierId!=null){
            var stops=planner.couriers.get(o.courierId).route.stream().filter(s->s.orderId().equals(o.id)).toList();
            if(stops.size()!=(o.status==Status.ACCEPTED?2:1)||stops.stream().noneMatch(s->s.kind()==Kind.DELIVERY&&s.node().equals(o.delivery))||
               (o.status==Status.ACCEPTED&&stops.stream().noneMatch(s->s.kind()==Kind.PICKUP&&s.node().equals(o.pickup))))throw new IllegalStateException("Incomplete persisted route");
        }
        return new Snapshot(planner,originals);
    }
    private void save(Snapshot snapshot,Principal actor){
        var planner=snapshot.planner;
        for(var o:planner.orders.values()){
            var original=snapshot.orders.get(o.id);String status=o.status.name().toLowerCase(Locale.ROOT);
            if(!status.equals(original.get("status"))||!Objects.equals(o.courierId,original.get("courier_id"))){
                db.update("UPDATE delivery_orders SET status=?,courier_id=?,picked_at=?,delivered_at=?,version=version+1 WHERE id=?",status,o.courierId,o.pickedAt,o.deliveredAt,o.id);
                event(o.id,actor,"dispatch",(String)original.get("status"),status,o.courierId,"");
            }
        }
        db.update("DELETE FROM courier_route_stops");
        for(var c:planner.couriers.values()){
            db.update("UPDATE courier_profiles SET online=?,current_node=?,route_version=route_version+1 WHERE user_id=?",c.online,c.currentNode,c.id);
            int position=0;for(var stop:c.route)db.update("INSERT INTO courier_route_stops(courier_id,position,order_id,kind,node) VALUES(?,?,?,?,?)",c.id,position++,stop.orderId(),stop.kind().name().toLowerCase(Locale.ROOT),stop.node());
        }
        bump();
    }
    @Transactional public Map<String,Object> pay(Principal actor,String id){return payOrder(actor,id,false);}
    private Map<String,Object> payOrder(Principal actor,String id,boolean useWallet){
        if (useWallet) wallet.requireEnabled();
        else if (wallet.enabled()) throw new ApiException(409,"请使用钱包付款");
        lock(actor);var row=row(id);owner(actor,row);
        if(row.get("payment_status").equals("paid"))return detail(actor,id);
        requireCustomerPhone(actor);
        if(!row.get("payment_status").equals("unpaid")||!row.get("status").equals("pending"))throw new ApiException(409,"当前订单不能支付");
        if (useWallet) wallet.charge(actor.id(),id,(BigDecimal)row.get("amount"));
        else db.update("INSERT INTO mock_payments(id,order_id,kind,amount,occurred_at) VALUES(?,?,'charge',?,?)",id(),id,row.get("amount"),now());
        db.update("UPDATE delivery_orders SET payment_status='paid',paid_at=?,version=version+1 WHERE id=?",now(),id);
        event(id,actor,useWallet?"wallet_paid":"mock_paid","pending","pending",null,"");var snapshot=hydrate();snapshot.planner.retryQueue();save(snapshot,actor);return detail(actor,id);
    }
    @Transactional public Map<String,Object> cancel(Principal actor,String id,String reason){
        lock(actor);var row=row(id);if(!actor.id().equals(row.get("owner_id"))){admin(actor);if(text(reason).isBlank())throw new ApiException(422,"管理员取消需填写原因");}
        if(row.get("status").equals("cancelled"))return detail(actor,id);
        if(!Set.of("pending","accepted").contains(row.get("status")))throw new ApiException(409,"已取件订单不可取消");
        if(row.get("payment_status").equals("paid")){
            var snapshot=hydrate();snapshot.planner.cancel(id);save(snapshot,actor);
            if (!wallet.refundOrder((String)row.get("owner_id"),id))
                db.update("INSERT INTO mock_payments(id,order_id,kind,amount,occurred_at) VALUES(?,?,'refund',?,?)",id(),id,row.get("amount"),now());
            db.update("UPDATE delivery_orders SET payment_status='refunded',cancelled_at=?,version=version+1 WHERE id=?",now(),id);
        }else{db.update("UPDATE delivery_orders SET status='cancelled',cancelled_at=?,version=version+1 WHERE id=?",now(),id);bump();}
        event(id,actor,"cancelled",(String)row.get("status"),"cancelled",null,text(reason));return detail(actor,id);
    }
    @Transactional public Map<String,Object> location(Principal actor,BusinessInputs.Location input){
        lock(actor);requireCourier(actor);var snap=data.snap(input.longitude(),input.latitude());
        db.update("INSERT IGNORE INTO courier_profiles(user_id) VALUES(?)",actor.id());var p=profile(actor.id());
        long previous=((Number)p.get("location_sequence")).longValue();
        if(input.sequence()<=previous){
            if(input.sequence()==previous&&p.get("longitude")!=null&&Double.compare(input.longitude(),number(p,"longitude"))==0&&Double.compare(input.latitude(),number(p,"latitude"))==0)return p;
            throw new ApiException(409,"位置序号已过期，须递增");
        }
        // Refuse a teleport across disconnected road components while tasks are active.
        for(var node:db.queryForList("SELECT node FROM courier_route_stops WHERE courier_id=?",String.class,actor.id()))if(!Double.isFinite(data.network.distance(snap.node(),node)))throw new ApiException(422,"位置与当前路线不连通");
        db.update("UPDATE courier_profiles SET longitude=?,latitude=?,current_node=?,location_at=?,location_sequence=? WHERE user_id=?",input.longitude(),input.latitude(),snap.node(),now(),input.sequence(),actor.id());
        var snapshot=hydrate();var c=snapshot.planner.couriers.get(actor.id());
        c.route=Insertion.improve(c.currentNode,c.route,c.capacity,c.carried,data.network::distance,20);snapshot.planner.retryQueue();save(snapshot,actor);return profile(actor.id());
    }
    @Transactional public Map<String,Object> availability(Principal actor,boolean online){
        lock(actor);requireCourier(actor);var p=profile(actor.id());if(online&&!fresh(p))throw new ApiException(409,"请先上报5分钟内的位置");
        var snapshot=hydrate();var c=snapshot.planner.couriers.get(actor.id());c.acceptingNewOrders=online;
        try{snapshot.planner.setOnline(actor.id(),online);}catch(IllegalArgumentException e){throw new ApiException(409,e.getMessage());}
        save(snapshot,actor);return profile(actor.id());
    }
    private record StopContext(Map<String,Object> order, String point, String kind, double distance) {}

    private StopContext stopContext(Principal actor,String id,Kind kind){
        requireCourier(actor);
        var order=row(id);
        if(!actor.id().equals(order.get("courier_id")))throw new ApiException(403,"仅接单骑手可操作");
        if(!order.get("status").equals(kind==Kind.PICKUP?"accepted":"delivering"))throw new ApiException(409,"订单状态不允许此操作");
        var profile=profile(actor.id());
        if(!fresh(profile))throw new ApiException(409,"请先更新位置");
        String point=kind==Kind.PICKUP?"pickup":"delivery";
        var position=new Point(number(profile,"longitude"),number(profile,"latitude"));
        var entrance=new Point(number(order,point+"_longitude"),number(order,point+"_latitude"));
        return new StopContext(order,point,kind.name().toLowerCase(Locale.ROOT),Geo.meters(position,entrance));
    }

    @Transactional public Map<String,Object> checkStop(Principal actor,String id,Kind kind){
        lock(actor);
        var stop=stopContext(actor,id,kind);
        var first=db.queryForList("SELECT order_id,kind FROM courier_route_stops WHERE courier_id=? AND position=0",actor.id());
        if(first.isEmpty()||!id.equals(first.getFirst().get("order_id"))||!stop.kind().equals(first.getFirst().get("kind")))
            throw new ApiException(409,"任务已更新，请核对新的下一站");
        int wait=stop.distance()>STOP_RADIUS_METERS?STOP_CONFIRMATION_SECONDS:0;
        if(wait>0){
            double time=now();
            db.update("DELETE FROM delivery_stop_confirmations WHERE expires_at<?",time);
            db.update("DELETE FROM delivery_stop_confirmations WHERE order_id=? AND kind=?",id,stop.kind());
            db.update("""
                INSERT INTO delivery_stop_confirmations(order_id,kind,courier_id,order_version,ready_at,expires_at)
                VALUES(?,?,?,?,?,?)
                """,id,stop.kind(),actor.id(),stop.order().get("version"),time+wait,time+STOP_CONFIRMATION_TTL_SECONDS);
        }
        return Map.of("distance_m",Math.ceil(stop.distance()),"wait_seconds",wait);
    }

    @Transactional public Map<String,Object> stop(Principal actor,String id,Kind kind,BusinessInputs.StopConfirmation confirmation){
        lock(actor);
        var stop=stopContext(actor,id,kind);
        boolean outside=stop.distance()>STOP_RADIUS_METERS;
        if(outside){
            if(confirmation==null||!Boolean.TRUE.equals(confirmation.confirmOutsideRadius()))throw new ApiException(409,"距离停靠点超过80米，请重新打开确认提示");
            double time=now();
            var ready=db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM delivery_stop_confirmations
                  WHERE order_id=? AND kind=? AND courier_id=? AND order_version=? AND ready_at<=? AND expires_at>=?)
                """,Boolean.class,id,stop.kind(),actor.id(),stop.order().get("version"),time,time);
            if(!Boolean.TRUE.equals(ready))throw new ApiException(409,"请等待倒计时结束；提示已过期时请重新确认");
        }
        String image=confirmation==null?null:confirmation.deliveryPhoto();
        if(kind==Kind.DELIVERY&&communicationRequired&&image==null)throw new ApiException(422,"请先拍摄送达照片");
        byte[] photo=kind==Kind.DELIVERY&&image!=null?DeliveryPhoto.jpeg(image):null;
        var snapshot=hydrate();
        if(!outside)snapshot.planner.couriers.get(actor.id()).currentNode=(String)stop.order().get(stop.point()+"_node");
        try{snapshot.planner.complete(actor.id(),id,kind,now(),outside);}catch(IllegalArgumentException e){throw new ApiException(409,e.getMessage());}
        save(snapshot,actor);
        db.update("DELETE FROM delivery_stop_confirmations WHERE order_id=? AND kind=?",id,stop.kind());
        if(photo!=null)db.update("INSERT INTO order_delivery_photos(order_id,courier_id,jpeg,created_at) VALUES(?,?,?,?)",id,actor.id(),photo,now());
        return detail(actor,id);
    }
    @Transactional public Map<String,Object> startDelivery(Principal actor,String id){
        lock(actor);requireCourier(actor);var order=row(id);if(!actor.id().equals(order.get("courier_id")))throw new ApiException(403,"仅接单骑手可操作");
        change(actor,order,Status.DELIVERING,"start_delivery");return detail(actor,id);
    }
    @Transactional public Map<String,Object> confirm(Principal actor,String id){
        lock(actor);var order=row(id);owner(actor,order);if(order.get("status").equals("completed"))return detail(actor,id);
        change(actor,order,Status.COMPLETED,"confirmed");
        wallet.settleOrder((String)order.get("courier_id"),id);
        db.update("UPDATE delivery_orders SET completed_at=? WHERE id=?",now(),id);return detail(actor,id);
    }
    private void change(Principal actor,Map<String,Object> order,Status target,String kind){
        try{transition(Status.valueOf(((String)order.get("status")).toUpperCase(Locale.ROOT)),target);}catch(IllegalArgumentException e){throw new ApiException(409,"非法订单状态流转");}
        String to=target.name().toLowerCase(Locale.ROOT);db.update("UPDATE delivery_orders SET status=?,version=version+1 WHERE id=?",to,order.get("id"));
        event((String)order.get("id"),actor,kind,(String)order.get("status"),to,(String)order.get("courier_id"),"");bump();
    }
    @Transactional public Map<String,Object> review(Principal actor,String id,BusinessInputs.Review input){
        lock(actor);
        var order=row(id);
        String owner=(String)order.get("owner_id"), courier=(String)order.get("courier_id");
        if(!actor.id().equals(owner)&&!actor.id().equals(courier))throw new ApiException(404,"订单不存在");
        if(!reviewable(order))throw new ApiException(409,"订单完成结算后才能评价");
        if(Boolean.TRUE.equals(db.queryForObject(
            "SELECT EXISTS(SELECT 1 FROM order_reviews WHERE order_id=? AND reviewer_id=?)",Boolean.class,id,actor.id())))
            throw new ApiException(409,"已评价");
        String reviewee=actor.id().equals(owner)?courier:owner;
        db.update("INSERT INTO order_reviews(id,order_id,reviewer_id,reviewee_id,score,comment,created_at) VALUES(?,?,?,?,?,?,?)",
            id(),id,actor.id(),reviewee,input.score(),text(input.comment()),now());
        bump();
        return Map.of("order_id",id,"score",input.score(),"reviewee_id",reviewee);
    }
    private boolean reviewable(Map<String,Object> order){
        return "completed".equals(order.get("status"))&&"paid".equals(order.get("payment_status"))
            &&order.get("completed_at")!=null&&order.get("courier_id")!=null
            &&!Objects.equals(order.get("owner_id"),order.get("courier_id"));
    }
    private void putReviewState(Principal actor,Map<String,Object> order){
        String owner=(String)order.get("owner_id"),courier=(String)order.get("courier_id");
        boolean eligible=reviewable(order)&&(actor.id().equals(owner)||actor.id().equals(courier));
        List<Map<String,Object>> reviews=eligible?db.queryForList("""
            SELECT reviewer_id,reviewee_id,score,comment,created_at FROM order_reviews
            WHERE order_id=? AND ((reviewer_id=? AND reviewee_id=?) OR (reviewer_id=? AND reviewee_id=?))
            ORDER BY created_at,id
            """,order.get("id"),owner,courier,courier,owner):List.of();
        boolean reviewed=reviews.stream().anyMatch(review->actor.id().equals(review.get("reviewer_id")));
        boolean published=reviews.size()==2;
        order.put("reviewed",reviewed);
        order.put("can_review",eligible&&!reviewed);
        order.put("reviews_published",published);
        order.put("reviews",published?reviews:List.of());
    }
    @Transactional(readOnly=true) public Map<String,Object> detail(Principal actor,String id){
        var row=row(id);participant(actor,row);row.remove("request_key");row.remove("request_hash");
        row.put("payment_provider",db.queryForObject("SELECT EXISTS(SELECT 1 FROM wallet_order_charges WHERE order_id=?)",Boolean.class,id)?"wallet":"mock");
        row.put("events",db.queryForList("SELECT kind,from_status,to_status,courier_id,occurred_at,reason FROM order_events WHERE order_id=? ORDER BY occurred_at,id",id));
        putReviewState(actor,row);
        row.put("example",data.example);
        return row;
    }
    @Transactional(readOnly=true) public Map<String,Object> orders(Principal actor,int limit,int offset,String status,String query){
        if(status!=null&&!Arrays.stream(Status.values()).anyMatch(s->s.name().equalsIgnoreCase(status)))throw new ApiException(422,"未知订单状态");
        String where=actor.role().equals("admin")?" WHERE 1=1":" WHERE owner_id=?";var args=new ArrayList<Object>();if(!actor.role().equals("admin"))args.add(actor.id());
        if(status!=null){where+=" AND status=?";args.add(status.toLowerCase(Locale.ROOT));}
        if(query!=null&&!query.isBlank()){where+=" AND (LOCATE(?,id)>0 OR LOCATE(?,pickup_name)>0 OR LOCATE(?,delivery_name)>0)";for(int i=0;i<3;i++)args.add(query.strip());}
        long total=db.queryForObject("SELECT COUNT(*) FROM delivery_orders"+where,Long.class,args.toArray());args.add(limit);args.add(offset);
        return Map.of("total",total,"items",db.queryForList("SELECT id,owner_id,pickup_name,delivery_name,distance_m,amount,status,payment_status,courier_id,created_at,version FROM delivery_orders"+where+" ORDER BY created_at DESC,id LIMIT ? OFFSET ?",args.toArray()),"example",data.example);
    }
    @Transactional(readOnly=true) public Map<String,Object> tasks(Principal actor){
        requireCourier(actor);return Map.of("items",db.queryForList("SELECT id,pickup_poi_id,delivery_poi_id,pickup_name,delivery_name,status,pickup_code,note,amount FROM delivery_orders WHERE courier_id=? AND status IN ('accepted','picked','delivering') ORDER BY created_at,id",actor.id()),"example",data.example);
    }
    @Transactional(readOnly=true) public Map<String,Object> route(Principal actor,String courier,String coordinateSystem){
        if(!actor.id().equals(courier))admin(actor);else requireCourier(actor);
        if(!Set.of("wgs84","gcj02").contains(coordinateSystem))throw new ApiException(422,"coordinate_system 须为 wgs84 或 gcj02");
        var p=profile(courier);if(p.get("current_node")==null)throw new ApiException(409,"请先上报位置");
        var snapshot=hydrate();var result=new LinkedHashMap<>(snapshot.planner.planRoute(courier));
        if(coordinateSystem.equals("gcj02")){
            var coords=(List<List<Double>>)result.get("coordinates");result.put("coordinates",coords.stream().map(pair->{var point=Geo.gcj02(new Point(pair.get(0),pair.get(1)));return List.of(point.longitude(),point.latitude());}).toList());result.put("coordinate_system","GCJ-02");
        }
        result.put("route_version",p.get("route_version"));result.put("location_sequence",p.get("location_sequence"));result.put("location_stale",!fresh(p));result.put("dispatch_revision",db.queryForObject("SELECT revision FROM dispatch_state WHERE id=1",Long.class));result.put("example",data.example);return result;
    }
    @Transactional public Map<String,Object> replan(Principal actor){lock(actor);admin(actor);var snapshot=hydrate();for(var c:snapshot.planner.couriers.values())c.route=Insertion.improve(c.currentNode,c.route,c.capacity,c.carried,data.network::distance,20);snapshot.planner.retryQueue();save(snapshot,actor);return Map.of("revision",db.queryForObject("SELECT revision FROM dispatch_state WHERE id=1",Long.class));}
    @Transactional(readOnly=true) public Map<String,Object> couriers(){return Map.of("items",db.queryForList("""
        SELECT u.id AS user_id,u.display_name,u.disabled,COALESCE(c.online,FALSE) AS online,
        c.current_node,c.longitude,c.latitude,c.location_at,c.location_sequence,c.route_version,
        s.verified_at,(SELECT COUNT(*) FROM delivery_orders o WHERE o.courier_id=u.id AND o.status IN ('picked','delivering')) AS load_count,
        (SELECT COUNT(*) FROM delivery_orders o WHERE o.courier_id=u.id AND o.status IN ('accepted','picked','delivering')) AS task_count
        FROM users u LEFT JOIN student_identities s ON s.user_id=u.id LEFT JOIN courier_profiles c ON c.user_id=u.id
        WHERE u.role='courier' OR s.courier_approved=TRUE ORDER BY u.id
        """));}
    @Transactional(readOnly=true) public Map<String,Object> pois(String system){
        if(!Set.of("wgs84","gcj02").contains(system))throw new ApiException(422,"coordinate_system 须为 wgs84 或 gcj02");
        var items=db.queryForList("SELECT * FROM business_pois ORDER BY id");if(system.equals("gcj02"))for(var item:items)if(item.get("longitude")!=null){var p=Geo.gcj02(new Point(number(item,"longitude"),number(item,"latitude")));item.put("longitude",p.longitude());item.put("latitude",p.latitude());}
        return Map.of("items",items,"coordinate_system",system.equals("wgs84")?"WGS84":"GCJ-02","example",data.example);
    }
    @Transactional public Map<String,Object> savePoi(Principal actor,BusinessInputs.Poi input){
        lock(actor);admin(actor);var rows=db.queryForList("SELECT * FROM business_pois WHERE id=?",input.id());
        int previous=rows.isEmpty()?0:((Number)rows.getFirst().get("version")).intValue();if(previous!=input.expectedVersion())throw new ApiException(409,"点位版本已变化");
        if(db.queryForObject("SELECT COUNT(*) FROM delivery_orders WHERE (pickup_poi_id=? OR delivery_poi_id=?) AND status NOT IN ('cancelled','completed')",Integer.class,input.id(),input.id())>0)throw new ApiException(409,"点位有关联中的订单，暂不可修改");
        if((input.longitude()==null)!=(input.latitude()==null))throw new ApiException(422,"经纬度须同时提供");
        String node=null;Double snapDistance=null;
        if(input.routingEnabled()){
            if(!input.coordinatesVerified()||input.longitude()==null||input.type().equals("reference"))throw new ApiException(422,"启用前需人工核实取送入口坐标");
            var snap=data.snap(input.longitude(),input.latitude());node=snap.node();snapDistance=snap.distanceM();
            for(var other:db.queryForList("SELECT node FROM business_pois WHERE routing_enabled=TRUE AND id<>?",String.class,input.id()))if(!Double.isFinite(data.network.distance(node,other))||!Double.isFinite(data.network.distance(other,node)))throw new ApiException(422,"启用点位须与其他取送点双向连通");
        }
        if(rows.isEmpty())db.update("INSERT INTO business_pois(id,name,type,longitude,latitude,node,snap_distance_m,routing_enabled,example,source) VALUES(?,?,?,?,?,?,?,?,?,?)",input.id(),input.name(),input.type(),input.longitude(),input.latitude(),node,snapDistance,input.routingEnabled(),data.example,input.source());
        else db.update("UPDATE business_pois SET name=?,type=?,longitude=?,latitude=?,node=?,snap_distance_m=?,routing_enabled=?,source=?,version=version+1 WHERE id=?",input.name(),input.type(),input.longitude(),input.latitude(),node,snapDistance,input.routingEnabled(),input.source(),input.id());
        bump();return db.queryForMap("SELECT * FROM business_pois WHERE id=?",input.id());
    }
    @Transactional public Map<String,Object> saveSettings(Principal actor,BusinessInputs.Settings input){
        lock(actor);admin(actor);var old=settings();if(((Number)old.get("version")).intValue()!=input.expectedVersion())throw new ApiException(409,"配置版本已变化");
        // Keep existing feasible route and parcel capacity until active tasks finish.
        if(input.capacity()!=((Number)old.get("capacity")).intValue()&&db.queryForObject("SELECT COUNT(*) FROM courier_route_stops",Integer.class)>0)throw new ApiException(409,"修改容量前需完成当前所有任务");
        new Pricing(input.basePrice(),input.includedDistanceM(),input.stepDistanceM(),input.stepPrice());
        db.update("UPDATE business_settings SET capacity=?,walking_speed_mps=?,base_price=?,included_distance_m=?,step_distance_m=?,step_price=?,version=version+1 WHERE id=1",input.capacity(),input.walkingSpeedMps(),input.basePrice(),input.includedDistanceM(),input.stepDistanceM(),input.stepPrice());
        var snapshot=hydrate();snapshot.planner.retryQueue();save(snapshot,actor);return settings();
    }
    @Transactional(readOnly=true) public Map<String,Object> allRoutes(Principal actor){
        admin(actor);var snapshot=hydrate();var items=new ArrayList<Map<String,Object>>();
        for(var c:snapshot.planner.couriers.values()){
            var p=profile(c.id);var item=new LinkedHashMap<>(snapshot.planner.planRoute(c.id));
            item.put("route_version",p.get("route_version"));item.put("location_stale",!fresh(p));items.add(item);
        }
        return Map.of("items",items,"coordinate_system","WGS84","example",data.example,"dispatch_revision",db.queryForObject("SELECT revision FROM dispatch_state WHERE id=1",Long.class));
    }
    @Transactional public Map<String,Object> forceOffline(Principal actor,String id,String reason){
        lock(actor);admin(actor);var snapshot=hydrate();var c=snapshot.planner.couriers.get(id);
        if(c==null)throw new ApiException(404,"骑手尚未上报位置");
        try{snapshot.planner.setOnline(id,false);}catch(IllegalArgumentException e){throw new ApiException(409,"骑手仍持有包裹，不能强制下线");}
        save(snapshot,actor);
        db.update("INSERT INTO account_audits(id,user_id,actor_id,action,disabled,reason,occurred_at) VALUES(?,?,?,'offline',?,?,?)",id(),id,actor.id(),user(id).get("disabled"),reason,now());
        return profile(id);
    }
    private static final String USER_VIEW="""
        SELECT u.id,u.display_name,u.role,u.disabled,(s.user_id IS NOT NULL) AS campus_student_verified,
        s.verified_at,COALESCE(s.courier_approved,FALSE) AS courier_student_verified
        FROM users u LEFT JOIN student_identities s ON s.user_id=u.id
        """;
    @Transactional(readOnly=true) public Map<String,Object> users(int limit,int offset,String query){
        String where=" WHERE 1=1";var args=new ArrayList<Object>();
        if(query!=null&&!query.isBlank()){where+=" AND (LOCATE(?,u.id)>0 OR LOCATE(?,u.display_name)>0)";args.add(query.strip());args.add(query.strip());}
        long total=db.queryForObject("SELECT COUNT(*) FROM users u"+where,Long.class,args.toArray());args.add(limit);args.add(offset);
        return Map.of("total",total,"items",db.queryForList(USER_VIEW+where+" ORDER BY u.id LIMIT ? OFFSET ?",args.toArray()));
    }
    @Transactional(readOnly=true) public Map<String,Object> user(String id){
        var rows=db.queryForList(USER_VIEW+" WHERE u.id=?",id);if(rows.isEmpty())throw new ApiException(404,"用户不存在");
        var user=rows.getFirst();user.put("audits",db.queryForList("SELECT action,disabled,reason,occurred_at,actor_id FROM account_audits WHERE user_id=? ORDER BY occurred_at DESC,id",id));return user;
    }
    @Transactional public Map<String,Object> setAccountState(Principal actor,String id,boolean disabled,String reason){
        lock(actor);admin(actor);var user=user(id);
        if(disabled&&id.equals(actor.id()))throw new ApiException(409,"不能停用当前管理员账号");
        if(disabled&&user.get("role").equals("admin")&&db.queryForObject("SELECT COUNT(*) FROM users WHERE role='admin' AND disabled=FALSE",Integer.class)<=1)throw new ApiException(409,"须保留至少一个可用管理员");
        if(yes(user.get("disabled"))==disabled)return user;
        var snapshot=hydrate();var c=snapshot.planner.couriers.get(id);
        if(disabled&&c!=null){try{snapshot.planner.setOnline(id,false);}catch(IllegalArgumentException e){throw new ApiException(409,"该骑手仍持有包裹，暂不可停用");}}
        db.update("UPDATE users SET disabled=? WHERE id=?",disabled,id);save(snapshot,actor);
        db.update("INSERT INTO account_audits(id,user_id,actor_id,disabled,reason,occurred_at) VALUES(?,?,?,?,?,?)",id(),id,actor.id(),disabled,reason,now());return user(id);
    }

    @Transactional
    public Map<String,Object> claim(Principal actor,String id){
        lock(actor);
        requireCourier(actor);
        var order=row(id);
        if(actor.id().equals(order.get("courier_id"))&&Set.of("accepted","picked","delivering").contains(order.get("status")))
            return Map.of("id",id);
        if(actor.id().equals(order.get("owner_id")))throw new ApiException(403,"不能接自己的订单");
        if(!"pending".equals(order.get("status"))||!"paid".equals(order.get("payment_status"))||order.get("courier_id")!=null)
            throw new ApiException(409,"订单已被接走或已不可接");
        var profile=profile(actor.id());
        if(!yes(profile.get("online"))||!fresh(profile))throw new ApiException(409,"请上线并更新位置后再接单");
        var snapshot=hydrate();
        if(!snapshot.planner.claim(id,actor.id()))throw new ApiException(409,"当前路线无法加入该订单，请先完成手上的任务");
        save(snapshot,actor);
        return Map.of("id",id);
    }

    /** One repeatable-read snapshot for the mobile rider; no profile is created by a read. */
    @Transactional(readOnly=true) public Map<String,Object> riderDashboard(Principal actor){
        requireCourier(actor);var profiles=db.queryForList("SELECT * FROM courier_profiles WHERE user_id=?",actor.id());
        var profile=new LinkedHashMap<String,Object>();
        profile.put("user_id",actor.id());profile.put("online",false);profile.put("location_sequence",-1L);
        profile.put("longitude",null);profile.put("latitude",null);profile.put("location_at",null);profile.put("route_version",0L);
        if(!profiles.isEmpty())profile.putAll(profiles.getFirst());
        var tasks=db.queryForList("""
            SELECT id,pickup_poi_id,delivery_poi_id,pickup_name,delivery_name,pickup_longitude,pickup_latitude,
            delivery_longitude,delivery_latitude,status,pickup_code,note,amount,created_at,version
            FROM delivery_orders WHERE courier_id=? AND status IN ('accepted','picked','delivering') ORDER BY created_at,id
            """,actor.id());
        Object route=null;if(profile.get("current_node")!=null){var snapshot=hydrate();route=snapshot.planner.planRoute(actor.id());}
        var result=new LinkedHashMap<String,Object>();result.put("profile",profile);result.put("tasks",tasks);result.put("route",route);
        result.put("carried_count",tasks.stream().filter(t->Set.of("picked","delivering").contains(t.get("status"))).count());
        result.put("manual_claim",!automaticAssignment);
        result.put("available_orders",!automaticAssignment&&yes(profile.get("online"))&&fresh(profile)?db.queryForList("""
            SELECT id,pickup_name,delivery_name,distance_m,amount
            FROM delivery_orders WHERE payment_status='paid' AND status='pending' AND courier_id IS NULL AND owner_id<>?
            ORDER BY created_at,id LIMIT 50
            """,actor.id()):List.of());
        result.put("location_stale",!fresh(profile));result.put("dispatch_revision",db.queryForObject("SELECT revision FROM dispatch_state WHERE id=1",Long.class));
        result.put("capacity",settings().get("capacity"));result.put("example",data.example);result.put("coordinate_system","WGS84");return result;
    }
    @Transactional(readOnly=true) public Map<String,Object> riderHistory(Principal actor,int limit,int offset,String status){
        requireCourier(actor);if(!Set.of("all","delivered","completed").contains(status))throw new ApiException(422,"历史仅支持待确认或已完成订单");
        String where=" WHERE o.courier_id=? AND o.status IN ('delivered','completed')";var args=new ArrayList<Object>();args.add(actor.id());
        if(!status.equals("all")){where+=" AND o.status=?";args.add(status);}
        long total=db.queryForObject("SELECT COUNT(*) FROM delivery_orders o"+where,Long.class,args.toArray());
        args.add(limit);args.add(offset);
        var items=db.queryForList("""
            SELECT o.id,o.pickup_name,o.delivery_name,o.status,o.amount,o.delivered_at,o.completed_at,
            EXISTS(SELECT 1 FROM order_reviews r WHERE r.order_id=o.id AND r.reviewer_id=o.courier_id) AS reviewed
            FROM delivery_orders o
            """+where+" ORDER BY o.delivered_at DESC,o.id LIMIT ? OFFSET ?",args.toArray());
        for(var item:items)item.put("reviewed",yes(item.get("reviewed")));
        return Map.of("items",items,"total",total,"example",data.example);
    }

    private Map<String,Object> customerRow(Principal actor,String id){
        var order=row(id);if(!actor.id().equals(order.get("owner_id")))throw new ApiException(404,"订单不存在");return order;
    }
    @Transactional(readOnly=true) public Map<String,Object> customerSummary(Principal actor){
        var counts=db.queryForMap("""
            SELECT COUNT(*) AS total,
            COALESCE(SUM(status='pending' AND payment_status='unpaid'),0) AS unpaid,
            COALESCE(SUM((status='pending' AND payment_status='paid') OR status IN ('accepted','picked','delivering')),0) AS active,
            COALESCE(SUM(status='delivered'),0) AS delivered,COALESCE(SUM(status='completed'),0) AS completed,
            COALESCE(SUM(status='cancelled'),0) AS cancelled FROM delivery_orders WHERE owner_id=?
            """,actor.id());return Map.of("counts",counts,"example",data.example);
    }
    @Transactional(readOnly=true) public Map<String,Object> customerOrders(Principal actor,int limit,int offset,String filter){
        String condition=switch(filter){case "all"->"1=1";case "unpaid"->"o.status='pending' AND o.payment_status='unpaid'";
            case "active"->"((o.status='pending' AND o.payment_status='paid') OR o.status IN ('accepted','picked','delivering'))";
            case "delivered","completed","cancelled"->"o.status='"+filter+"'";default->throw new ApiException(422,"未知用户订单筛选");};
        String where=" WHERE o.owner_id=? AND ("+condition+")";
        long total=db.queryForObject("SELECT COUNT(*) FROM delivery_orders o"+where,Long.class,actor.id());
        var items=db.queryForList("""
            SELECT o.id,o.pickup_name,o.delivery_name,o.amount,o.distance_m,o.status,o.payment_status,o.created_at,o.version,
            EXISTS(SELECT 1 FROM order_reviews r WHERE r.order_id=o.id AND r.reviewer_id=o.owner_id) AS reviewed
            FROM delivery_orders o
            """+where+" ORDER BY o.created_at DESC,o.id LIMIT ? OFFSET ?",actor.id(),limit,offset);
        for(var item:items)item.put("reviewed",yes(item.get("reviewed")));return Map.of("items",items,"total",total,"example",data.example);
    }
    @Transactional(readOnly=true) public Map<String,Object> customerRequest(Principal actor,String key){
        if(!key.matches("[A-Za-z0-9_-]{8,64}"))throw new ApiException(422,"无效的下单请求编号");
        var rows=db.queryForList("SELECT id FROM delivery_orders WHERE owner_id=? AND request_key=?",actor.id(),key);
        if(rows.isEmpty())throw new ApiException(404,"尚未找到此请求对应的已提交订单");return customerDetail(actor,(String)rows.getFirst().get("id"));
    }
    @Transactional(readOnly=true) public Map<String,Object> customerDetail(Principal actor,String id){customerRow(actor,id);return detail(actor,id);}
    /** The customer sees their own reference path, never the courier's multi-customer route. */
    @Transactional(readOnly=true) public Map<String,Object> customerTracking(Principal actor,String id){
        var order=customerRow(actor,id);var result=new LinkedHashMap<String,Object>();
        result.put("order_id",id);result.put("status",order.get("status"));result.put("coordinate_system","WGS84");result.put("example",data.example);
        result.put("pickup",Map.of("name",order.get("pickup_name"),"longitude",order.get("pickup_longitude"),"latitude",order.get("pickup_latitude")));
        result.put("delivery",Map.of("name",order.get("delivery_name"),"longitude",order.get("delivery_longitude"),"latitude",order.get("delivery_latitude")));
        result.put("coordinates",data.graph.coordinates((String)order.get("pickup_node"),(String)order.get("delivery_node")).stream().map(p->List.of(p.longitude(),p.latitude())).toList());
        result.put("distance_m",order.get("distance_m"));result.put("path_kind","own_order_shortest_reference");result.put("courier",null);
        if(order.get("courier_id")!=null){
            var courier=new LinkedHashMap<String,Object>();var person=db.queryForMap("SELECT display_name FROM users WHERE id=?",order.get("courier_id"));
            courier.put("display_name",person.get("display_name"));courier.put("campus_student_verified",db.queryForObject("SELECT COUNT(*) FROM student_identities WHERE user_id=?",Integer.class,order.get("courier_id"))>0);
            courier.put("location",null);courier.put("location_at",null);courier.put("location_status","not_shared_after_delivery");
            if(Set.of("accepted","picked","delivering").contains(order.get("status"))){
                var profiles=db.queryForList("SELECT * FROM courier_profiles WHERE user_id=?",order.get("courier_id"));
                courier.put("location_status","unavailable");
                if(!profiles.isEmpty()){var p=profiles.getFirst();courier.put("location_at",p.get("location_at"));courier.put("location_status",fresh(p)?"available":"stale");
                    if(fresh(p))courier.put("location",Map.of("longitude",p.get("longitude"),"latitude",p.get("latitude")));}
            }
            result.put("courier",courier);
        }
        return result;
    }
    @Transactional public Map<String,Object> customerPay(Principal actor,String id){lock(actor);customerRow(actor,id);return pay(actor,id);}
    @Transactional public Map<String,Object> customerWalletPay(Principal actor,String id){
        lock(actor);customerRow(actor,id);return payOrder(actor,id,true);
    }
    @Transactional public Map<String,Object> customerCancel(Principal actor,String id,String reason){lock(actor);customerRow(actor,id);return cancel(actor,id,reason);}
    @Transactional public Map<String,Object> customerConfirm(Principal actor,String id){lock(actor);customerRow(actor,id);return confirm(actor,id);}
    @Transactional public Map<String,Object> customerReview(Principal actor,String id,BusinessInputs.Review input){lock(actor);customerRow(actor,id);return review(actor,id,input);}

}
