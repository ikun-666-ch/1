package cn.qinghe.campus;

import cn.qinghe.campus.business.BusinessDataset;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={"app.automatic-assignment=true",
    "app.wallet-enabled=true","app.dataset=example","app.allow-example-data=true",
    "app.mock-login-enabled=true","app.admin-bootstrap-code=wallet-test-admin-2026-only"
})
@EnabledIfEnvironmentVariable(named="WALLET_TEST_MYSQL_URL",matches=".+")
class WalletMysqlTest {
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry options) {
        options.add("spring.datasource.url",()->System.getenv("WALLET_TEST_MYSQL_URL"));
        options.add("spring.datasource.username",()->System.getenv("WALLET_TEST_MYSQL_USER"));
        options.add("spring.datasource.password",()->System.getenv("WALLET_TEST_MYSQL_PASSWORD"));
    }

    @LocalServerPort int port;
    @Autowired JdbcTemplate db;
    @Autowired ObjectMapper mapper;
    @Autowired BusinessDataset dataset;
    private final HttpClient http=HttpClient.newHttpClient();
    private final String suffix=UUID.randomUUID().toString().substring(0,8);
    private static final String PASSWORD="wallet-test-password";
    private record Result(int status, Map<String,Object> body) {}

    @Test
    void giftPaymentRefundRechargeAndManualWithdrawalKeepBalancesConsistent() throws Exception {
        String admin=token(expect(200,call("POST","/api/auth/mock-login",null,Map.of("code","wallet-test-admin-2026-only"),null)));
        String customerName="customer-"+suffix;
        String customer=signup(customerName);
        expect(409,call("POST","/api/auth/register",null,Map.of("username",customerName,"password",PASSWORD),null));
        assertEquals(1_000,cents(wallet(customer),"available_cents"));
        String rider=signup("rider-"+suffix);
        db.update("UPDATE users SET role='courier' WHERE username=?","rider-"+suffix);
        String otherAdmin=signup("other-"+suffix);
        db.update("UPDATE users SET role='admin' WHERE username=?","other-"+suffix);
        db.update("UPDATE business_settings SET base_price=12,included_distance_m=10000 WHERE id=1");
        db.update("UPDATE business_pois SET routing_enabled=TRUE WHERE id IN ('P1','D1')");

        String qr=testImage();
        expect(403,call("PUT","/api/admin/wallet/recharge-qr",customer,Map.of("qr_image",qr),null));
        expect(204,call("PUT","/api/admin/wallet/recharge-qr",admin,Map.of("qr_image",qr),null));
        expect(403,call("POST","/api/wallet/withdrawals",customer,Map.of("amount_cents",100,"qr_image",qr),key()));
        String rechargeKey=key();
        var payment=Map.of("amount_cents",500,"payment_reference","test-receipt-"+suffix);
        String recharge=requestId(call("POST","/api/wallet/recharges",customer,payment,rechargeKey));
        assertEquals(recharge,requestId(call("POST","/api/wallet/recharges",customer,payment,rechargeKey)));
        assertEquals(1_000,cents(wallet(customer),"available_cents"));
        expect(200,review(admin,recharge,"approve","recharge-real-ref-"+suffix,""));
        expect(200,review(admin,recharge,"approve","recharge-real-ref-"+suffix,""));
        assertEquals(500,cents(wallet(customer),"recharge_cents"));
        String duplicate=requestId(call("POST","/api/wallet/recharges",customer,payment,key()));
        expect(409,review(admin,duplicate,"approve","recharge-real-ref-"+suffix,""));

        String first=createOrder(customer);
        expect(409,call("POST","/api/customer/orders/"+first+"/mock-pay",customer,null,null));
        String pay="/api/customer/orders/"+first+"/pay";
        expect(200,call("POST",pay,customer,null,null));
        expect(200,call("POST",pay,customer,null,null));
        assertEquals(0,cents(wallet(customer),"gift_cents"));
        assertEquals(300,cents(wallet(customer),"recharge_cents"));
        expect(200,call("POST","/api/customer/orders/"+first+"/cancel",customer,Map.of(),null));
        expect(200,call("POST","/api/customer/orders/"+first+"/cancel",customer,Map.of(),null));
        assertEquals(1_000,cents(wallet(customer),"gift_cents"));
        assertEquals(500,cents(wallet(customer),"recharge_cents"));

        location(rider,"P1",1);
        expect(200,call("POST","/api/couriers/me/availability",rider,Map.of("online",true),null));
        String completed=createOrder(customer);
        assertEquals("accepted",expect(200,call("POST","/api/customer/orders/"+completed+"/pay",customer,null,null)).get("status"));
        expect(200,call("POST","/api/orders/"+completed+"/pickup",rider,null,null));
        expect(200,call("POST","/api/orders/"+completed+"/start-delivery",rider,null,null));
        location(rider,"D1",2);
        expect(200,call("POST","/api/orders/"+completed+"/deliver",rider,null,null));
        assertEquals(0,cents(wallet(rider),"earnings_cents"));
        String review="/api/orders/"+completed+"/reviews";
        expect(409,call("POST",review,rider,Map.of("score",5),null));
        expect(200,call("POST","/api/customer/orders/"+completed+"/confirm",customer,null,null));
        expect(200,call("POST","/api/customer/orders/"+completed+"/confirm",customer,null,null));
        assertEquals(1_188,cents(wallet(rider),"earnings_cents"));
        assertEquals(-12,db.queryForObject("SELECT earnings_delta FROM wallet_ledger WHERE kind='platform_commission' AND ref_id=?",Long.class,completed));
        expect(201,call("POST",review,rider,Map.of("score",5),null));
        assertEquals(List.of(),expect(200,call("GET","/api/customer/orders/"+completed,customer,null,null)).get("reviews"));
        expect(201,call("POST",review,customer,Map.of("score",4),null));
        assertEquals(2,((List<?>)expect(200,call("GET","/api/customer/orders/"+completed,customer,null,null)).get("reviews")).size());

        var withdrawal=Map.of("amount_cents",825,"qr_image",qr);
        String accepted;
        try(var pool=Executors.newFixedThreadPool(2)) {
            var a=pool.submit(()->call("POST","/api/wallet/withdrawals",rider,withdrawal,key()));
            var b=pool.submit(()->call("POST","/api/wallet/withdrawals",rider,withdrawal,key()));
            var results=List.of(a.get(),b.get());
            assertEquals(List.of(200,409),results.stream().map(Result::status).sorted().toList());
            accepted=requestId(results.stream().filter(r->r.status()==200).findFirst().orElseThrow());
        }
        assertEquals(363,cents(wallet(rider),"earnings_cents"));
        String details="/api/admin/wallet/requests/"+accepted;
        assertNull(expect(200,call("GET",details,admin,null,null)).get("payout_qr"));
        assertNotNull(expect(200,review(admin,accepted,"claim","","")).get("payout_qr"));
        assertNull(expect(200,call("GET",details,otherAdmin,null,null)).get("payout_qr"));
        expect(409,review(otherAdmin,accepted,"paid","payout-other-"+suffix,""));
        expect(200,review(admin,accepted,"paid","payout-real-"+suffix,""));
        expect(200,review(admin,accepted,"paid","payout-real-"+suffix,""));
        assertEquals(363,cents(wallet(rider),"earnings_cents"));
        String rejected=requestId(call("POST","/api/wallet/withdrawals",rider,Map.of("amount_cents",200,"qr_image",qr),key()));
        assertEquals(163,cents(wallet(rider),"earnings_cents"));
        expect(200,review(admin,rejected,"reject","","测试驳回"));
        expect(200,review(admin,rejected,"reject","","测试驳回"));
        assertEquals(363,cents(wallet(rider),"earnings_cents"));
    }

    private String signup(String username) throws Exception {
        return token(expect(201,call("POST","/api/auth/register",null,Map.of("username",username,"password",PASSWORD),null)));
    }

    private String createOrder(String customer) throws Exception {
        return (String)expect(201,call("POST","/api/customer/orders",customer,
            Map.of("pickup_poi_id","P1","delivery_poi_id","D1"),key())).get("id");
    }

    private void location(String rider,String poi,long sequence) throws Exception {
        var point=dataset.initialPois.stream().filter(item->item.get("id").equals(poi)).findFirst().orElseThrow();
        expect(200,call("POST","/api/couriers/me/location",rider,
            Map.of("longitude",point.get("longitude"),"latitude",point.get("latitude"),"sequence",sequence),null));
    }

    private Result review(String admin,String id,String action,String reference,String note) throws Exception {
        return call("POST","/api/admin/wallet/requests/"+id+"/review",admin,
            Map.of("action",action,"bank_reference",reference,"note",note),null);
    }

    private Map<String,Object> wallet(String token) throws Exception {
        return expect(200,call("GET","/api/wallet",token,null,null));
    }

    private Result call(String method,String path,String token,Object body,String key) throws Exception {
        var request=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+path));
        if(token!=null) request.header("Authorization","Bearer "+token);
        if(key!=null) request.header("Idempotency-Key",key);
        if(body!=null) request.header("Content-Type","application/json");
        var response=http.send(request.method(method,body==null?HttpRequest.BodyPublishers.noBody():
            HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body))).build(),HttpResponse.BodyHandlers.ofString());
        return new Result(response.statusCode(),response.body().isBlank()?Map.of():mapper.readValue(response.body(),new TypeReference<>(){}));
    }

    private static Map<String,Object> expect(int status,Result result) {
        assertEquals(status,result.status(),()->String.valueOf(result.body().get("detail")));
        return result.body();
    }

    private static String testImage() throws Exception {
        var output=new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(100,100,BufferedImage.TYPE_INT_RGB),"png",output);
        return "data:image/png;base64,"+Base64.getEncoder().encodeToString(output.toByteArray());
    }

    private static String key() { return UUID.randomUUID().toString(); }
    private static String token(Map<String,Object> result) { return (String)result.get("access_token"); }
    private static String requestId(Result result) { return (String)expect(200,result).get("id"); }
    private static long cents(Map<String,Object> result,String key) { return ((Number)result.get(key)).longValue(); }
}
