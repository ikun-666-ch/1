package cn.qinghe.campus;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import java.net.URI;
import java.net.http.*;
import java.util.*;
import java.util.concurrent.*;
import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties="app.automatic-assignment=true")
@EnabledIfEnvironmentVariable(named="MYSQL_TEST_URL",matches=".+")
class OrdersMysqlTest {
    static final String ADMIN="test-admin-bootstrap-only-0001";
    @DynamicPropertySource static void config(DynamicPropertyRegistry p){
        p.add("spring.datasource.url",()->System.getenv("MYSQL_TEST_URL"));
        p.add("spring.datasource.username",()->System.getenv("MYSQL_TEST_USER"));
        p.add("spring.datasource.password",()->System.getenv("MYSQL_TEST_PASSWORD"));
        p.add("app.dataset",()->"example");p.add("app.allow-example-data",()->true);
        p.add("app.mock-login-enabled",()->true);p.add("app.admin-bootstrap-code",()->ADMIN);
        p.add("app.cache-backend",()->System.getenv().getOrDefault("CACHE_TEST_BACKEND","memory"));
        p.add("spring.data.redis.url",()->System.getenv().getOrDefault("REDIS_TEST_URL","redis://127.0.0.1:6379/0"));
    }
    @LocalServerPort int port;
    @Autowired JdbcTemplate db;
    @Autowired cn.qinghe.campus.business.DispatchService dispatchService;
    @Autowired cn.qinghe.campus.business.CustomerOrderMapper customerOrderMapper;
    @Autowired ObjectMapper mapper;
    final HttpClient http=HttpClient.newHttpClient();
    record Result(int status,Map<String,Object> body) {}
    String createKey="order-key-0001";
    @Autowired cn.qinghe.campus.business.BusinessDataset dataset;
    @Autowired cn.qinghe.campus.wallet.WalletService wallet;
    @BeforeEach void clean(){
        for(String table:List.of("account_audits","order_messages","order_delivery_photos","order_reviews","order_events","courier_route_stops","delivery_stop_confirmations","mock_payments","delivery_orders","courier_profiles","identity_audits","student_identities","courier_applications","login_sessions"))db.update("DELETE FROM "+table);
        db.update("DELETE FROM business_pois WHERE id='NEW-POINT'");
        db.update("UPDATE business_settings SET capacity=5,walking_speed_mps=1.2,base_price=2,included_distance_m=500,step_distance_m=500,step_price=0.5,version=1");
        db.update("UPDATE business_pois SET routing_enabled=TRUE WHERE id IN ('P1','P2','D1','D2','D3','D4')");
        db.update("DELETE FROM users WHERE role='user'");db.update("UPDATE cache_revisions SET revision=revision+1 WHERE id=1");
    }
    Result call(String method,String path,String token,Object value){
        try{
            var request=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+path));
            if(token!=null)request.header("Authorization","Bearer "+token);
            if(value!=null)request.header("Content-Type","application/json");
            if(method.equals("POST")&&path.equals("/api/orders"))request.header("Idempotency-Key",createKey);
            request.method(method,value==null?HttpRequest.BodyPublishers.noBody():HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(value)));
            var result=http.send(request.build(),HttpResponse.BodyHandlers.ofString());
            return new Result(result.statusCode(),result.body().isBlank()?Map.of():mapper.readValue(result.body(),new TypeReference<>(){}));
        }catch(Exception e){throw new RuntimeException(e);}
    }
    String login(String code){var r=call("POST","/api/auth/mock-login",null,Map.of("code",code));assertEquals(200,r.status,r.body.toString());return (String)r.body.get("access_token");}
    Result apply(String token,Object student){return call("POST","/api/courier-applications",token,Map.of("student_id",student,"full_name","测试同学","college","测试学院","evidence_type","enrollment_record","evidence_reference","private-reference-001"));}
    Result approve(String admin,Map<String,Object> item,boolean verified){return call("POST","/api/admin/courier-applications/"+item.get("id")+"/review",admin,Map.of("decision","approved","expected_version",item.get("version"),"campus_student_verified",verified));}
    String uid(String token){return (String)call("GET","/api/me",token,null).body.get("id");}
    String courier(String code,String student){String token=login(code);var admin=login(ADMIN);var applied=apply(token,student);assertEquals(201,applied.status,applied.body.toString());assertEquals(200,approve(admin,applied.body,true).status);return token;}
    void gps(String token,String poi,long sequence){var p=dataset.initialPois.stream().filter(v->v.get("id").equals(poi)).findFirst().orElseThrow();var r=call("POST","/api/couriers/me/location",token,Map.of("longitude",p.get("longitude"),"latitude",p.get("latitude"),"sequence",sequence));assertEquals(200,r.status,r.body.toString());}
    void online(String token,boolean online){var r=call("POST","/api/couriers/me/availability",token,Map.of("online",online));assertEquals(200,r.status,r.body.toString());}
    Result create(String token){return call("POST","/api/orders",token,Map.of("pickup_poi_id","P1","delivery_poi_id","D1","pickup_code","SECRET-123","note","门口取件"));}
    String paid(String token){createKey=UUID.randomUUID().toString();var created=create(token);assertEquals(201,created.status,created.body.toString());String id=(String)created.body.get("id");var pay=call("POST","/api/orders/"+id+"/mock-pay",token,null);assertEquals(200,pay.status,pay.body.toString());return id;}
    Result action(String token,String id,String action){return call("POST","/api/orders/"+id+"/"+action,token,null);}
    Map<String,Object> order(String token,String id){var r=call("GET","/api/orders/"+id,token,null);assertEquals(200,r.status,r.body.toString());return r.body;}
    @Test void completeBusinessLoopAndMutualReviews(){
        var rider=courier("rider-login-0001","00000000000001");gps(rider,"P1",1);online(rider,true);var customer=login("customer-login-0001");String id=paid(customer);
        assertEquals("accepted",order(customer,id).get("status"));assertEquals(uid(rider),order(customer,id).get("courier_id"));
        assertEquals(409,action(rider,id,"deliver").status);assertEquals(409,action(customer,id,"confirm").status);
        assertEquals(200,action(rider,id,"pickup").status);assertEquals("picked",order(customer,id).get("status"));
        assertEquals(409,call("POST","/api/couriers/me/availability",rider,Map.of("online",false)).status);
        assertEquals(409,call("POST","/api/orders/"+id+"/cancel",customer,Map.of()).status);
        assertEquals(409,action(rider,id,"deliver").status);assertEquals(200,action(rider,id,"start-delivery").status);
        assertEquals(409,action(rider,id,"deliver").status);gps(rider,"D1",2);assertEquals(200,action(rider,id,"deliver").status);
        assertEquals("delivered",order(customer,id).get("status"));assertEquals(409,call("POST","/api/orders/"+id+"/reviews",customer,Map.of("score",5)).status);
        assertEquals(200,action(customer,id,"confirm").status);assertEquals(200,action(customer,id,"confirm").status);
        String generic="/api/orders/"+id, customerPath="/api/customer/orders/"+id;
        assertEquals(true,order(customer,id).get("can_review"));
        assertEquals(201,call("POST",customerPath+"/reviews",customer,Map.of("score",5,"comment","谢谢")).status);
        var submitted=call("GET",customerPath,customer,null).body;
        assertEquals(true,submitted.get("reviewed"));
        assertEquals(false,submitted.get("can_review"));
        assertEquals(List.of(),submitted.get("reviews"));
        var waiting=order(rider,id);
        assertEquals(true,waiting.get("can_review"));
        assertEquals(false,waiting.get("reviews_published"));
        assertEquals(List.of(),waiting.get("reviews"));
        String admin=login(ADMIN), outsider=login("customer-login-0002");
        assertEquals(List.of(),order(admin,id).get("reviews"));
        assertEquals(404,call("GET",generic,outsider,null).status);
        assertEquals(404,call("POST",generic+"/reviews",admin,Map.of("score",1)).status);
        assertEquals(201,call("POST",generic+"/reviews",rider,Map.of("score",4,"comment","沟通及时")).status);
        var published=call("GET",customerPath,customer,null).body;
        assertEquals(true,published.get("reviews_published"));
        assertEquals(published.get("reviews"),order(rider,id).get("reviews"));
        assertEquals(Set.of("谢谢","沟通及时"),((List<Map<String,Object>>)published.get("reviews")).stream()
            .map(review->(String)review.get("comment")).collect(java.util.stream.Collectors.toSet()));
        assertEquals(List.of(),order(admin,id).get("reviews"));
        assertEquals(409,call("POST",generic+"/reviews",customer,Map.of("score",5)).status);
        assertEquals(2,db.queryForObject("SELECT COUNT(*) FROM order_reviews",Integer.class));assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM courier_route_stops",Integer.class));
    }
    @Test void communicationRequiresVerifiedPhoneAndLimitsPhotosAndMessagesToOrderParticipants() throws Exception {
        var dispatch=org.springframework.test.util.AopTestUtils.getUltimateTargetObject(
            dispatchService);
        org.springframework.test.util.ReflectionTestUtils.setField(dispatch,"communicationRequired",true);
        try {
            String rider=courier("rider-login-0001","00000000000001");
            String replacement=courier("rider-login-0002","00000000000002");
            String customer=login("customer-login-0001"), outsider=login("customer-login-0002");
            String admin=login(ADMIN);
            gps(rider,"P1",1);online(rider,true);
            assertEquals(false,call("GET","/api/me",customer,null).body.get("phone_verified"));
            assertEquals(403,create(customer).status);
            db.update("UPDATE users SET phone=?,phone_verified_at=? WHERE id=?","13800000000",1L,uid(customer));
            assertEquals(true,call("GET","/api/me",customer,null).body.get("phone_verified"));
            String id=paid(customer), path="/api/orders/"+id;
            assertEquals("13800000000",call("GET",path+"/contact",rider,null).body.get("phone"));
            assertEquals(403,call("GET",path+"/contact",customer,null).status);
            assertEquals(404,call("GET",path+"/contact",replacement,null).status);
            assertEquals(404,call("GET",path+"/contact",admin,null).status);
            db.update("UPDATE users SET phone_verified_at=NULL WHERE id=?",uid(customer));
            assertEquals(409,call("GET",path+"/contact",rider,null).status);
            assertEquals(409,call("GET",path+"/courier-contact",customer,null).status);
            db.update("UPDATE users SET courier_full_name=?,phone=?,phone_verified_at=? WHERE id=?","张同学","13800000002",1L,uid(rider));
            db.update("UPDATE users SET display_name=? WHERE id=?","小林",uid(customer));
            assertEquals("13800000002",call("GET",path+"/courier-contact",customer,null).body.get("phone"));
            assertEquals(403,call("GET",path+"/courier-contact",rider,null).status);
            assertEquals(404,call("GET",path+"/courier-contact",outsider,null).status);
            var chat=call("GET",path+"/messages",customer,null).body;
            assertEquals(Map.of("customer_name","小林","courier_name","张同学"),chat.get("participants"));
            assertEquals(true,chat.get("can_call_courier"));
            var message=Map.of("message","包裹已取。","request_key","chat-test-001");
            assertEquals(204,call("POST",path+"/messages",rider,message).status);
            assertEquals(204,call("POST",path+"/messages",rider,message).status);
            assertEquals(404,call("GET",path+"/messages",outsider,null).status);
            var items=(List<?>)call("GET",path+"/messages",customer,null).body.get("items");
            assertEquals(1,items.size());
            assertEquals("张同学",((Map<?,?>)items.getFirst()).get("sender_name"));
            assertEquals(false,((Map<?,?>)items.getFirst()).get("mine"));
            gps(replacement,"P1",1);online(replacement,true);online(rider,false);
            assertEquals(404,call("GET",path+"/messages",rider,null).status);
            assertEquals(List.of(),call("GET",path+"/messages",replacement,null).body.get("items"));
            assertEquals(200,action(replacement,id,"pickup").status);
            assertEquals(200,action(replacement,id,"start-delivery").status);
            gps(replacement,"D1",2);
            assertEquals(422,action(replacement,id,"deliver").status);
            assertEquals(422,call("POST",path+"/deliver",replacement,Map.of("delivery_photo","data:image/jpeg;base64,AAAA")).status);
            assertEquals("delivering",order(customer,id).get("status"));
            var bytes=new java.io.ByteArrayOutputStream();
            javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(20,20,java.awt.image.BufferedImage.TYPE_INT_RGB),"jpeg",bytes);
            String image="data:image/jpeg;base64,"+Base64.getEncoder().encodeToString(bytes.toByteArray());
            assertEquals(200,call("POST",path+"/deliver",replacement,Map.of("delivery_photo",image)).status);
            assertTrue(((String)call("GET",path+"/delivery-photo",customer,null).body.get("image")).startsWith("data:image/jpeg;base64,"));
            assertEquals(200,call("GET",path+"/delivery-photo",replacement,null).status);
            assertEquals(404,call("GET",path+"/delivery-photo",rider,null).status);
            assertEquals(404,call("GET",path+"/delivery-photo",admin,null).status);
            assertEquals(403,call("GET",path+"/contact",replacement,null).status);
            assertEquals(403,call("GET",path+"/courier-contact",customer,null).status);
        } finally {
            org.springframework.test.util.ReflectionTestUtils.setField(dispatch,"communicationRequired",false);
        }
    }
    @Test void queuePaymentIdempotencyAndCancellation(){
        var customer=login("customer-login-0001");var created=create(customer);String id=(String)created.body.get("id");assertEquals("unpaid",created.body.get("payment_status"));
        assertEquals(id,create(customer).body.get("id"));assertEquals(409,call("POST","/api/orders",customer,Map.of("pickup_poi_id","P2","delivery_poi_id","D1")).status);
        assertEquals(200,action(customer,id,"mock-pay").status);assertEquals("pending",order(customer,id).get("status"));assertEquals(200,action(customer,id,"mock-pay").status);
        var rider=courier("rider-login-0001","00000000000001");gps(rider,"P1",1);online(rider,true);assertEquals("accepted",order(customer,id).get("status"));
        assertEquals(200,call("POST","/api/orders/"+id+"/cancel",customer,Map.of()).status);assertEquals(200,call("POST","/api/orders/"+id+"/cancel",customer,Map.of()).status);
        assertEquals("refunded",order(customer,id).get("payment_status"));assertEquals(2,db.queryForObject("SELECT COUNT(*) FROM mock_payments",Integer.class));assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM courier_route_stops",Integer.class));assertEquals(409,action(customer,id,"mock-pay").status);
    }
    @Test void unverifiedSelfDeliveryAndPermissions(){
        var user=login("student-login-0001");assertEquals(403,call("POST","/api/couriers/me/location",user,Map.of("longitude",120.004,"latitude",30.002,"sequence",1)).status);
        var rider=courier("rider-login-0001","00000000000001");gps(rider,"P1",1);online(rider,true);String id=paid(rider);assertEquals("pending",order(rider,id).get("status"));
        var other=login("customer-login-0002");assertEquals(404,call("GET","/api/orders/"+id,other,null).status);assertEquals(403,action(other,id,"mock-pay").status);assertEquals(403,action(other,id,"pickup").status);
        assertEquals(403,call("GET","/api/admin/couriers",other,null).status);assertEquals(403,call("GET","/api/couriers/me/route",other,null).status);
        assertFalse(call("GET","/api/orders",rider,null).body.toString().contains("SECRET-123"));
        assertEquals(422,call("POST","/api/orders/"+id+"/cancel",login(ADMIN),Map.of()).status);
    }
    @Test void offlineReassignsOnlyUnpickedAndRoutePersists(){
        var a=courier("rider-login-0001","00000000000001");var b=courier("rider-login-0002","00000000000002");gps(a,"P1",1);gps(b,"P1",1);online(a,true);String customer=login("customer-login-0001"),id=paid(customer);
        online(b,true);online(a,false);assertEquals(uid(b),order(customer,id).get("courier_id"));
        var route=call("GET","/api/couriers/me/route",b,null);assertEquals(200,route.status,route.body.toString());assertEquals(2,((List<?>)route.body.get("stops")).size());
        var fresh=new cn.qinghe.campus.business.DispatchService(db,dataset,wallet,customerOrderMapper,false);
        var restored=fresh.route(new cn.qinghe.campus.api.Security.Principal(uid(b),"user",""),uid(b),"wgs84");assertEquals(route.body.get("stops"),mapper.convertValue(restored.get("stops"),List.class));
        var gcj=call("GET","/api/couriers/me/route?coordinate_system=gcj02",b,null);assertEquals("GCJ-02",gcj.body.get("coordinate_system"));assertNotEquals(route.body.get("coordinates"),gcj.body.get("coordinates"));
        assertEquals(200,action(b,id,"pickup").status);assertEquals(409,call("POST","/api/couriers/me/availability",b,Map.of("online",false)).status);assertEquals(uid(b),order(customer,id).get("courier_id"));
    }
    @Test void manualClaimOnlyAssignsOneRiderAndProtectsOrderDetails() throws Exception {
        var target=org.springframework.test.util.AopTestUtils.getUltimateTargetObject(dispatchService);
        org.springframework.test.util.ReflectionTestUtils.setField(target,"automaticAssignment",false);
        try {
            String a=courier("rider-login-0001","00000000000001"), b=courier("rider-login-0002","00000000000002");
            String customer=login("customer-login-0001");
            gps(a,"P1",1);gps(b,"P1",1);online(a,true);
            String id=paid(customer), claim="/api/couriers/me/offers/"+id+"/claim";
            assertEquals("pending",order(customer,id).get("status"));
            assertEquals(409,call("POST",claim,b,null).status);
            assertEquals(403,call("POST",claim,customer,null).status);
            String unpaid=(String)create(login("customer-login-0002")).body.get("id");
            assertEquals(409,call("POST","/api/couriers/me/offers/"+unpaid+"/claim",a,null).status);
            var offers=(List<?>)call("GET","/api/couriers/me/dashboard",a,null).body.get("available_orders");
            assertEquals(1,offers.size());
            assertFalse(((Map<?,?>)offers.getFirst()).containsKey("pickup_code"));
            assertFalse(((Map<?,?>)offers.getFirst()).containsKey("owner_id"));
            online(b,true);gps(a,"P1",2);
            assertEquals("pending",order(customer,id).get("status"));
            try(var pool=Executors.newFixedThreadPool(2)){
                var first=pool.submit(()->call("POST",claim,a,null));
                var second=pool.submit(()->call("POST",claim,b,null));
                var result=first.get();
                assertEquals(List.of(200,409),List.of(result.status,second.get().status).stream().sorted().toList());
                String winner=result.status==200?a:b;
                assertEquals(uid(winner),order(customer,id).get("courier_id"));
                assertEquals(200,call("POST",claim,winner,null).status);
                online(winner,false);
            }
            assertEquals("pending",order(customer,id).get("status"));
            assertNull(order(customer,id).get("courier_id"));
        } finally {
            org.springframework.test.util.ReflectionTestUtils.setField(target,"automaticAssignment",true);
        }
    }

    @Test void positionsStaleSequenceAndStopOrder(){
        var rider=courier("rider-login-0001","00000000000001");gps(rider,"P1",5);gps(rider,"P1",5);
        assertEquals(409,call("POST","/api/couriers/me/location",rider,Map.of("longitude",120.004,"latitude",30.002,"sequence",4)).status);
        online(rider,true);db.update("UPDATE courier_profiles SET location_at=0");var customer=login("customer-login-0001");String id=paid(customer);assertEquals("pending",order(customer,id).get("status"));gps(rider,"P1",6);assertEquals("accepted",order(customer,id).get("status"));
        String second=paid(customer);var route=call("GET","/api/couriers/me/route",rider,null).body;String first=(String)((Map<?,?>)((List<?>)route.get("stops")).getFirst()).get("order_id");String wrong=first.equals(id)?second:id;
        assertEquals(409,action(rider,wrong,"pickup").status);assertEquals(200,action(rider,first,"pickup").status);
        assertEquals(422,call("POST","/api/couriers/me/location",rider,Map.of("longitude",0,"latitude",0,"sequence",7)).status);
    }
    @Test void farStopsCanBeConfirmedOnlyAfterWarningAndPreserveActualPosition(){
        var rider=courier("rider-login-0001","00000000000001");
        gps(rider,"D1",1);online(rider,true);
        String locatedNode=db.queryForObject("SELECT current_node FROM courier_profiles WHERE user_id=?",String.class,uid(rider));
        var owner=login("customer-login-0001");String id=paid(owner);
        String pickup="/api/orders/"+id+"/pickup";
        String delivery="/api/orders/"+id+"/deliver";
        var confirmation=Map.of("confirm_outside_radius",true);

        assertEquals(403,call("POST",pickup+"/check",owner,null).status);
        assertEquals(409,action(rider,id,"pickup").status);
        assertEquals(409,call("POST",pickup,rider,confirmation).status);
        var check=action(rider,id,"pickup/check");
        assertEquals(200,check.status,check.body.toString());
        assertEquals(3,check.body.get("wait_seconds"));
        assertTrue(((Number)check.body.get("distance_m")).doubleValue()>80);
        assertEquals(409,call("POST",pickup,rider,confirmation).status);
        db.update("UPDATE delivery_stop_confirmations SET ready_at=0 WHERE order_id=? AND kind='pickup'",id);
        assertEquals(200,call("POST",pickup,rider,confirmation).status);
        assertEquals("picked",order(owner,id).get("status"));
        assertEquals(locatedNode,
            db.queryForObject("SELECT current_node FROM courier_profiles WHERE user_id=?",String.class,uid(rider)));

        assertEquals(200,action(rider,id,"start-delivery").status);
        gps(rider,"P1",2);
        assertEquals(3,action(rider,id,"deliver/check").body.get("wait_seconds"));
        db.update("UPDATE delivery_stop_confirmations SET ready_at=0,expires_at=0 WHERE order_id=? AND kind='delivery'",id);
        assertEquals(409,call("POST",delivery,rider,confirmation).status);
        assertEquals(3,action(rider,id,"deliver/check").body.get("wait_seconds"));
        db.update("UPDATE delivery_stop_confirmations SET ready_at=0 WHERE order_id=? AND kind='delivery'",id);
        assertEquals(200,call("POST",delivery,rider,confirmation).status);
        assertEquals("delivered",order(owner,id).get("status"));
        assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM delivery_stop_confirmations WHERE order_id=?",Integer.class,id));
    }

    @Test void concurrentPaymentsAndPickupsHaveSingleFinancialEffect() throws Exception {
        var rider=courier("rider-login-0001","00000000000001");gps(rider,"P1",1);online(rider,true);var customer=login("customer-login-0001");String id=(String)create(customer).body.get("id");
        try(var pool=Executors.newFixedThreadPool(4)){
            var calls=new ArrayList<Callable<Result>>();for(int i=0;i<4;i++)calls.add(()->action(customer,id,"mock-pay"));for(var future:pool.invokeAll(calls))assertEquals(200,future.get().status);
            calls.clear();for(int i=0;i<4;i++)calls.add(()->action(rider,id,"pickup"));var statuses=new ArrayList<Integer>();for(var future:pool.invokeAll(calls))statuses.add(future.get().status);Collections.sort(statuses);assertEquals(List.of(200,409,409,409),statuses);
        }
        assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM mock_payments",Integer.class));assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM courier_route_stops",Integer.class));
    }
    @Test void transactionalFailureRollsBackChargeAndRoute(){
        var rider=courier("rider-login-0001","00000000000001");gps(rider,"P1",1);online(rider,true);var customer=login("customer-login-0001");String id=(String)create(customer).body.get("id");
        long revision=db.queryForObject("SELECT revision FROM dispatch_state WHERE id=1",Long.class);
        db.execute("CREATE TRIGGER test_route_failure BEFORE INSERT ON courier_route_stops FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='injected test failure'");
        try{assertEquals(500,action(customer,id,"mock-pay").status);}finally{db.execute("DROP TRIGGER test_route_failure");}
        assertEquals("unpaid",order(customer,id).get("payment_status"));assertEquals("pending",order(customer,id).get("status"));assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM mock_payments",Integer.class));assertEquals(revision,db.queryForObject("SELECT revision FROM dispatch_state WHERE id=1",Long.class));
        assertEquals(200,action(customer,id,"mock-pay").status);assertEquals("accepted",order(customer,id).get("status"));
    }
    @Test void priceSnapshotStatisticsAndPoiVerification(){
        var admin=login(ADMIN);var customer=login("customer-login-0001");var first=create(customer);var amount=first.body.get("amount");
        var stats=call("GET","/api/admin/stats",admin,null).body;assertEquals(1,((Number)((Map<?,?>)stats.get("orders")).get("pending")).intValue());
        var rules=new LinkedHashMap<>(call("GET","/api/admin/settings",admin,null).body);rules.remove("id");rules.put("expected_version",rules.remove("version"));rules.put("base_price",10);
        assertEquals(200,call("PUT","/api/admin/settings",admin,rules).status);assertEquals(amount,order(customer,(String)first.body.get("id")).get("amount"));
        assertEquals(409,call("PUT","/api/admin/settings",admin,rules).status);
        var poi=new LinkedHashMap<String,Object>(Map.of("id","NEW-POINT","name","待核实入口","type","pickup","routing_enabled",true,"source","人工实地核实记录","coordinates_verified",false,"expected_version",0,"longitude",120.004,"latitude",30.002));
        assertEquals(422,call("PUT","/api/admin/pois",admin,poi).status);poi.put("coordinates_verified",true);assertEquals(200,call("PUT","/api/admin/pois",admin,poi).status);
        assertEquals(409,call("PUT","/api/admin/pois",admin,poi).status);
        db.update("UPDATE business_pois SET routing_enabled=FALSE WHERE id='P1'");createKey="new-key-0002";assertEquals(422,create(customer).status);
        assertEquals(422,call("POST","/api/orders/quote",customer,Map.of("pickup_poi_id","P2","delivery_poi_id","P1")).status);
    }
    @Test void manyOrdersKeepPhysicalCapacityAndNoDuplicateStops(){
        var rider=courier("rider-login-0001","00000000000001");gps(rider,"P1",1);online(rider,true);var customer=login("customer-login-0001");
        for(int i=0;i<7;i++)paid(customer);
        var plan=call("GET","/api/couriers/me/route",rider,null);assertEquals(200,plan.status,plan.body.toString());
        var stops=(List<Map<String,Object>>)plan.body.get("stops");assertEquals(14,stops.size());
        var held=new HashSet<String>();var picked=new HashSet<String>();
        for(var stop:stops){String order=(String)stop.get("order_id");if(stop.get("kind").equals("pickup")){assertTrue(picked.add(order));held.add(order);assertTrue(held.size()<=5);}else assertTrue(held.remove(order));}
        assertTrue(held.isEmpty());assertEquals(14,db.queryForObject("SELECT COUNT(*) FROM courier_route_stops",Integer.class));
    }
    @Test void unpaidCancelAndStrictInputs(){
        var customer=login("customer-login-0001");var created=create(customer);assertEquals(201,created.status,created.body.toString());String id=(String)created.body.get("id");
        assertEquals(200,call("POST","/api/orders/"+id+"/cancel",customer,Map.of()).status);assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM mock_payments",Integer.class));
        assertEquals(422,call("POST","/api/orders",customer,Map.of("pickup_poi_id","P1","delivery_poi_id","D1","amount",0.01)).status);
        assertEquals(422,call("GET","/api/orders?limit=101",customer,null).status);assertEquals(422,call("GET","/api/orders?status=invalid",customer,null).status);
        var rider=courier("rider-login-0001","00000000000001");assertEquals(409,call("POST","/api/couriers/me/availability",rider,Map.of("online",true)).status);
        assertEquals(422,call("POST","/api/couriers/me/location",rider,Map.of("longitude","120.0","latitude",30,"sequence",1)).status);
    }

    @Test void mapAndExperimentInterfacesKeepCoordinateAndDataLabels(){
        var user=login("customer-login-0001");var admin=login(ADMIN);
        assertEquals(401,call("GET","/api/graph",null,null).status);
        var graph=call("GET","/api/graph",user,null);assertEquals(200,graph.status);assertEquals("WGS84",graph.body.get("coordinate_system"));assertEquals(true,graph.body.get("example"));assertEquals(80,((List<?>)graph.body.get("features")).size());
        assertEquals(403,call("GET","/api/admin/pois/distance-matrix",user,null).status);
        var matrix=call("GET","/api/admin/pois/distance-matrix",admin,null).body;assertEquals(6,((List<?>)matrix.get("poi_ids")).size());
        var distances=(List<List<Number>>)matrix.get("distance_m");for(int i=0;i<distances.size();i++)assertEquals(0,distances.get(i).get(i).doubleValue());
        var pois=call("GET","/api/pois?coordinate_system=gcj02",user,null);assertEquals("GCJ-02",pois.body.get("coordinate_system"));
        assertEquals(422,call("GET","/api/pois?coordinate_system=other",user,null).status);
        var experiments=call("GET","/api/admin/simulation-results",admin,null);assertEquals(200,experiments.status);assertEquals(true,experiments.body.get("synthetic_network"));assertEquals("java",experiments.body.get("engine"));
    }

    @Test void adminUserManagementPreservesPermissionsAndAudits(){
        var admin=login(ADMIN);var customer=login("customer-login-0001");String id=uid(customer);
        assertEquals(403,call("GET","/api/admin/users",customer,null).status);
        var list=call("GET","/api/admin/users?q="+id,admin,null);assertEquals(1,((Number)list.body.get("total")).intValue());
        assertFalse(list.body.toString().contains("openid"));assertFalse(list.body.toString().contains("student_id="));
        assertEquals(422,call("PUT","/api/admin/users/"+id+"/state",admin,Map.of("disabled",true,"reason"," ")).status);
        assertEquals(200,call("PUT","/api/admin/users/"+id+"/state",admin,Map.of("disabled",true,"reason","测试停用")).status);
        assertEquals(403,call("GET","/api/me",customer,null).status);
        assertEquals(200,call("PUT","/api/admin/users/"+id+"/state",admin,Map.of("disabled",false,"reason","审核恢复")).status);
        assertEquals(200,call("GET","/api/me",customer,null).status);
        assertEquals(2,((List<?>)call("GET","/api/admin/users/"+id,admin,null).body.get("audits")).size());
        assertEquals(409,call("PUT","/api/admin/users/"+uid(admin)+"/state",admin,Map.of("disabled",true,"reason","不能停用自己")).status);
    }
    @Test void approvedCourierWithoutGpsHasNoInventedPosition(){
        var rider=courier("rider-login-0001","00000000000001");var admin=login(ADMIN);
        var rows=(List<Map<String,Object>>)call("GET","/api/admin/couriers",admin,null).body.get("items");assertEquals(1,rows.size());assertEquals(uid(rider),rows.getFirst().get("user_id"));assertNull(rows.getFirst().get("longitude"));
        var routes=call("GET","/api/admin/dispatch/routes",admin,null);assertEquals(200,routes.status);assertTrue(((List<?>)routes.body.get("items")).isEmpty());
        assertEquals(404,call("POST","/api/admin/couriers/"+uid(rider)+"/offline",admin,Map.of("reason","尚未上线")).status);
    }
    @Test void adminDisableOrOfflineReleasesOnlyUnpickedOrders(){
        var rider=courier("rider-login-0001","00000000000001");gps(rider,"P1",1);online(rider,true);var customer=login("customer-login-0001");String id=paid(customer);var admin=login(ADMIN);String courierId=uid(rider);
        var routes=call("GET","/api/admin/dispatch/routes",admin,null).body;assertEquals(1,((List<?>)routes.get("items")).size());
        assertEquals(200,call("POST","/api/admin/couriers/"+courierId+"/offline",admin,Map.of("reason","暂停接单")).status);assertEquals("pending",order(customer,id).get("status"));
        online(rider,true);assertEquals("accepted",order(customer,id).get("status"));
        assertEquals(200,call("PUT","/api/admin/users/"+courierId+"/state",admin,Map.of("disabled",true,"reason","审核账号")).status);assertEquals("pending",order(customer,id).get("status"));
        assertEquals(200,call("PUT","/api/admin/users/"+courierId+"/state",admin,Map.of("disabled",false,"reason","恢复账号")).status);online(rider,true);assertEquals(200,action(rider,id,"pickup").status);
        assertEquals(409,call("POST","/api/admin/couriers/"+courierId+"/offline",admin,Map.of("reason","拒绝带货下线")).status);
        assertEquals(409,call("PUT","/api/admin/users/"+courierId+"/state",admin,Map.of("disabled",true,"reason","拒绝带货停用")).status);
        assertEquals(200,call("GET","/api/me",rider,null).status);assertEquals(courierId,order(customer,id).get("courier_id"));
    }
    @Test void adminSearchAndActualDailyStatistics(){
        var customer=login("customer-login-0001");String id=paid(customer);var admin=login(ADMIN);
        var found=call("GET","/api/orders?q="+id,admin,null).body;assertEquals(1,((Number)found.get("total")).intValue());
        assertEquals(0,((Number)call("GET","/api/orders?q=%25",admin,null).body.get("total")).intValue());
        assertEquals(422,call("GET","/api/admin/users?limit=101",admin,null).status);
        var stats=call("GET","/api/admin/stats",admin,null).body;assertEquals("Asia/Shanghai",stats.get("business_timezone"));var days=(List<Map<String,Object>>)stats.get("daily_orders");assertEquals(7,days.size());assertEquals(1,((Number)days.getLast().get("count")).intValue());
    }

    @Test void riderDashboardRequiresVerificationAndDoesNotInventGps(){
        var user=login("customer-login-0001");assertEquals(403,call("GET","/api/couriers/me/dashboard",user,null).status);
        var rider=courier("rider-login-0001","00000000000001");var result=call("GET","/api/couriers/me/dashboard",rider,null);assertEquals(200,result.status);var profile=(Map<?,?>)result.body.get("profile");
        assertEquals(false,profile.get("online"));assertNull(profile.get("longitude"));assertNull(result.body.get("route"));assertEquals(-1,((Number)profile.get("location_sequence")).intValue());assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM courier_profiles",Integer.class));
    }
    @Test void mobileSnapshotContainsOnlyOwnTasksAndCurrentRoute(){
        var rider=courier("rider-login-0001","00000000000001");gps(rider,"P1",8);online(rider,true);var customer=login("customer-login-0001");String id=paid(customer);
        var snapshot=call("GET","/api/couriers/me/dashboard",rider,null).body;var tasks=(List<Map<String,Object>>)snapshot.get("tasks");assertEquals(id,tasks.getFirst().get("id"));assertEquals("SECRET-123",tasks.getFirst().get("pickup_code"));assertEquals(8,((Number)((Map<?,?>)snapshot.get("profile")).get("location_sequence")).intValue());
        var stops=(List<Map<String,Object>>)((Map<?,?>)snapshot.get("route")).get("stops");assertEquals(id,stops.getFirst().get("order_id"));assertEquals(200,action(rider,id,"pickup").status);
        assertEquals(1,((Number)call("GET","/api/couriers/me/dashboard",rider,null).body.get("carried_count")).intValue());
        var other=courier("rider-login-0002","00000000000002");assertTrue(((List<?>)call("GET","/api/couriers/me/dashboard",other,null).body.get("tasks")).isEmpty());
    }
    @Test void riderHistoryWaitsForCustomerConfirmationAndTracksReviews(){
        var rider=courier("rider-login-0001","00000000000001");gps(rider,"P1",1);online(rider,true);var customer=login("customer-login-0001");String id=paid(customer);
        assertEquals(200,action(rider,id,"pickup").status);assertEquals(200,action(rider,id,"start-delivery").status);gps(rider,"D1",2);assertEquals(200,action(rider,id,"deliver").status);
        var pending=call("GET","/api/couriers/me/history?status=delivered",rider,null);assertEquals(1,((Number)pending.body.get("total")).intValue());assertFalse(pending.body.toString().contains("SECRET-123"));
        assertEquals(409,call("POST","/api/orders/"+id+"/reviews",rider,Map.of("score",5)).status);assertEquals(200,action(customer,id,"confirm").status);
        assertEquals(201,call("POST","/api/orders/"+id+"/reviews",rider,Map.of("score",5)).status);
        var history=(List<Map<String,Object>>)call("GET","/api/couriers/me/history?status=completed",rider,null).body.get("items");assertEquals(1,history.size());assertEquals(true,history.getFirst().get("reviewed"));
        var other=courier("rider-login-0002","00000000000002");assertEquals(0,((Number)call("GET","/api/couriers/me/history",other,null).body.get("total")).intValue());
        assertEquals(422,call("GET","/api/couriers/me/history?limit=0",rider,null).status);assertEquals(422,call("GET","/api/couriers/me/history?status=picked",rider,null).status);
    }

    @Test void customerNamespaceNeverInheritsAdminOrCourierVisibility(){
        var owner=login("customer-login-0001");var other=login("customer-login-0002");var admin=login(ADMIN);String id=paid(owner);
        for(var actor:List.of(other,admin)){assertEquals(404,call("GET","/api/customer/orders/"+id,actor,null).status);assertEquals(404,call("GET","/api/customer/orders/"+id+"/tracking",actor,null).status);assertEquals(404,call("POST","/api/customer/orders/"+id+"/cancel",actor,Map.of("reason","越权不可")).status);}
        assertEquals(id,call("GET","/api/customer/order-requests/"+createKey,owner,null).body.get("id"));
        assertEquals(404,call("GET","/api/customer/order-requests/"+createKey,other,null).status);
        assertEquals(0,((Number)call("GET","/api/customer/orders",admin,null).body.get("total")).intValue());
        assertEquals(1,((Number)call("GET","/api/customer/orders",owner,null).body.get("total")).intValue());
    }
    @Test void customerFiltersSeparateUnpaidFromTheDispatchQueue(){
        var customer=login("customer-login-0001");createKey="customer-unpaid-0001";assertEquals(201,create(customer).status);paid(customer);
        assertEquals(1,((Number)call("GET","/api/customer/orders?filter=unpaid",customer,null).body.get("total")).intValue());
        assertEquals(1,((Number)call("GET","/api/customer/orders?filter=active",customer,null).body.get("total")).intValue());
        var counts=(Map<?,?>)call("GET","/api/customer/summary",customer,null).body.get("counts");assertEquals(2,((Number)counts.get("total")).intValue());assertEquals(1,((Number)counts.get("unpaid")).intValue());
        assertEquals(422,call("GET","/api/customer/orders?filter=unknown",customer,null).status);assertEquals(422,call("GET","/api/customer/orders?limit=0",customer,null).status);
    }
    @Test void customerOrderPagingPreservesOwnershipAndPublicFields() {
        var customer = login("customer-paging-0001");
        var other = login("customer-paging-0002");
        String first = paid(customer), second = paid(customer);
        String otherId = paid(other);
        // Deliberate timestamps make the ordering assertion independent of clock resolution.
        db.update("UPDATE delivery_orders SET created_at=? WHERE id=?", 1000, first);
        db.update("UPDATE delivery_orders SET created_at=? WHERE id=?", 2000, second);
        var top = call("GET", "/api/customer/orders?limit=1", customer, null);
        var tail = call("GET", "/api/customer/orders?limit=1&offset=1", customer, null);
        assertEquals(200, top.status, top.body.toString());
        assertEquals(200, tail.status, tail.body.toString());
        assertEquals(2, ((Number) top.body.get("total")).intValue());
        var item = (Map<?, ?>) ((List<?>) top.body.get("items")).getFirst();
        assertEquals(second, item.get("id"));
        assertEquals(first, ((Map<?, ?>) ((List<?>) tail.body.get("items")).getFirst()).get("id"));
        assertEquals(Set.of("id","pickup_name","delivery_name","amount","distance_m","status",
                             "payment_status","created_at","version","reviewed"), item.keySet());
        assertEquals(false, item.get("reviewed"));
        assertFalse(top.body.toString().contains(otherId));
        var contract = call("GET", "/v3/api-docs", null, null);
        assertEquals(200, contract.status, contract.body.toString());
        var paths = (Map<?, ?>) contract.body.get("paths");
        for (String path : List.of("/api/customer/orders", "/api/customer/orders/{id}/mock-pay",
                                   "/api/couriers/me/offers/{id}/claim", "/api/orders/{id}/pickup",
                                   "/api/orders/{id}/deliver", "/api/customer/orders/{id}/confirm")) {
            assertTrue(paths.containsKey(path), path);
        }
    }

    @Test void customerTrackingDoesNotExposeOtherTasksOrPostDeliveryGps(){
        var rider=courier("rider-login-0001","00000000000001");gps(rider,"P1",1);online(rider,true);
        var a=login("customer-login-0001");var b=login("customer-login-0002");String id=paid(a),other=paid(b);
        var tracking=call("GET","/api/customer/orders/"+id+"/tracking",a,null).body;assertEquals("own_order_shortest_reference",tracking.get("path_kind"));assertFalse(tracking.toString().contains(other));assertFalse(tracking.toString().contains("SECRET-123"));assertNotNull(((Map<?,?>)tracking.get("courier")).get("location"));
        call("POST","/api/orders/"+other+"/cancel",b,Map.of());assertEquals(200,action(rider,id,"pickup").status);assertEquals(200,action(rider,id,"start-delivery").status);gps(rider,"D1",2);assertEquals(200,action(rider,id,"deliver").status);
        var delivered=(Map<?,?>)call("GET","/api/customer/orders/"+id+"/tracking",a,null).body.get("courier");assertNull(delivered.get("location"));assertNull(delivered.get("location_at"));assertEquals("not_shared_after_delivery",delivered.get("location_status"));
    }
    @Test void customerActionsEnforceOwnershipAndCompletionBeforeRating(){
        var rider=courier("rider-login-0001","00000000000001");gps(rider,"P1",1);online(rider,true);var customer=login("customer-login-0001");String id=paid(customer);
        assertEquals(404,call("POST","/api/customer/orders/"+id+"/mock-pay",rider,null).status);assertEquals(409,call("POST","/api/customer/orders/"+id+"/confirm",customer,null).status);
        assertEquals(200,action(rider,id,"pickup").status);assertEquals(409,call("POST","/api/customer/orders/"+id+"/cancel",customer,Map.of()).status);action(rider,id,"start-delivery");gps(rider,"D1",2);action(rider,id,"deliver");
        assertEquals(200,call("POST","/api/customer/orders/"+id+"/confirm",customer,null).status);assertEquals(200,call("POST","/api/customer/orders/"+id+"/confirm",customer,null).status);
        assertEquals(404,call("POST","/api/customer/orders/"+id+"/reviews",rider,Map.of("score",5)).status);assertEquals(201,call("POST","/api/customer/orders/"+id+"/reviews",customer,Map.of("score",5)).status);
        var item=(Map<?,?>)((List<?>)call("GET","/api/customer/orders?filter=completed",customer,null).body.get("items")).getFirst();assertEquals(true,item.get("reviewed"));
    }
    @Test void customerQuoteRulesAreServerSuppliedAndCreationUsesCurrentPrice(){
        var user=login("customer-login-0001");var quoted=call("POST","/api/customer/orders/quote",user,Map.of("pickup_poi_id","P1","delivery_poi_id","D1"));assertEquals(200,quoted.status);assertTrue(quoted.body.get("pricing") instanceof Map);
        db.update("UPDATE business_settings SET base_price=10,version=version+1 WHERE id=1");var created=create(user);assertEquals(201,created.status);assertNotEquals(quoted.body.get("amount"),created.body.get("amount"));assertEquals("unpaid",created.body.get("payment_status"));assertEquals(0,db.queryForObject("SELECT COUNT(*) FROM mock_payments",Integer.class));
    }

}
