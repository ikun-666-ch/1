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

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT)
@EnabledIfEnvironmentVariable(named="MYSQL_TEST_URL",matches=".+")
class IdentityMysqlTest {
    static final String ADMIN="test-admin-bootstrap-only-0001";
    static final String HISTORY_PASSCODE="history-viewer-test-only";
    @DynamicPropertySource static void config(DynamicPropertyRegistry p){
        p.add("spring.datasource.url",()->System.getenv("MYSQL_TEST_URL"));
        p.add("spring.datasource.username",()->System.getenv("MYSQL_TEST_USER"));
        p.add("spring.datasource.password",()->System.getenv("MYSQL_TEST_PASSWORD"));
        p.add("app.dataset",()->"example");p.add("app.allow-example-data",()->true);
        p.add("AUDIT_HISTORY_PASSCODE",()->HISTORY_PASSCODE);
        p.add("app.mock-login-enabled",()->true);p.add("app.admin-bootstrap-code",()->ADMIN);
        p.add("app.cache-backend",()->System.getenv().getOrDefault("CACHE_TEST_BACKEND","memory"));
        p.add("spring.data.redis.url",()->System.getenv().getOrDefault("REDIS_TEST_URL","redis://127.0.0.1:6379/0"));
    }
    @LocalServerPort int port;
    @Autowired JdbcTemplate db;
    @Autowired ObjectMapper mapper;
    final HttpClient http=HttpClient.newHttpClient();
    record Result(int status,Map<String,Object> body) {}
    @BeforeEach void clean(){
        for(String table:List.of("account_audits","order_reviews","order_events","courier_route_stops","mock_payments","delivery_orders","courier_profiles","identity_audits","student_identities","courier_applications","login_sessions"))db.update("DELETE FROM "+table);
        db.update("DELETE FROM users WHERE role='user'");db.update("UPDATE cache_revisions SET revision=revision+1 WHERE id=1");
    }
    Result call(String method,String path,String token,Object value){
        try{
            var request=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+path));
            if(token!=null)request.header("Authorization","Bearer "+token);
            if(value!=null)request.header("Content-Type","application/json");
            request.method(method,value==null?HttpRequest.BodyPublishers.noBody():HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(value)));
            var result=http.send(request.build(),HttpResponse.BodyHandlers.ofString());
            return new Result(result.statusCode(),result.body().isBlank()?Map.of():mapper.readValue(result.body(),new TypeReference<>(){}));
        }catch(Exception e){throw new RuntimeException(e);}
    }
    String login(String code){var r=call("POST","/api/auth/mock-login",null,Map.of("code",code));assertEquals(200,r.status,r.body.toString());return (String)r.body.get("access_token");}
    Result apply(String token,Object student){return call("POST","/api/courier-applications",token,Map.of("student_id",student,"full_name","测试同学","college","测试学院","evidence_type","enrollment_record","evidence_reference","private-reference-001"));}
    Result approve(String admin,Map<String,Object> item,boolean verified){return call("POST","/api/admin/courier-applications/"+item.get("id")+"/review",admin,Map.of("decision","approved","expected_version",item.get("version"),"campus_student_verified",verified));}
    @ParameterizedTest @ValueSource(strings={"1234567890123","123456789012345","1234567890123A","１２３４５６７８９０１２３４","00000000000001\n"})
    void invalidIds(String id){assertEquals(422,apply(login("student-login-0001"),id).status);}
    @Test void numberIsNotString(){assertEquals(422,apply(login("student-login-0001"),12345678901234L).status);}
    @Test void leadingZerosDoNotProveEnrollment(){var student=login("student-login-0001");var result=apply(student,"00000000000001");assertEquals(201,result.status);assertEquals("00000000000001",result.body.get("student_id"));assertEquals("00000000000001",db.queryForObject("SELECT student_id FROM courier_applications",String.class));assertEquals(false,call("GET","/api/me",student,null).body.get("campus_student_verified"));assertEquals(403,call("GET","/api/couriers/me/verification",student,null).status);}
    @Test void reviewRequiresAdminAndAttestation(){var student=login("student-login-0001");var item=apply(student,"00000000000001").body;assertEquals(403,approve(student,item,true).status);var admin=login(ADMIN);assertEquals(422,approve(admin,item,false).status);assertEquals(200,approve(admin,item,true).status);assertEquals(200,call("GET","/api/couriers/me/verification",student,null).status);assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM identity_audits",Integer.class));}
    @Test void duplicateStudentRollsBackEverything(){var admin=login(ADMIN);var a=apply(login("student-login-0001"),"00000000000001").body;var b=apply(login("student-login-0002"),"00000000000001").body;assertEquals(200,approve(admin,a,true).status);long revision=db.queryForObject("SELECT revision FROM cache_revisions",Long.class);assertEquals(409,approve(admin,b,true).status);assertEquals("pending",db.queryForObject("SELECT status FROM courier_applications WHERE id=?",String.class,b.get("id")));assertEquals(revision,db.queryForObject("SELECT revision FROM cache_revisions",Long.class));assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM identity_audits",Integer.class));}
    @Test void concurrentReviewHasOneWinner() throws Exception {var admin=login(ADMIN);var item=apply(login("student-login-0001"),"00000000000001").body;try(var pool=Executors.newFixedThreadPool(2)){var calls=List.of((Callable<Integer>)()->approve(admin,item,true).status,()->approve(admin,item,true).status);var codes=new ArrayList<Integer>();for(var f:pool.invokeAll(calls))codes.add(f.get());codes.sort(Integer::compare);assertEquals(List.of(200,409),codes);}assertEquals(1,db.queryForObject("SELECT COUNT(*) FROM identity_audits",Integer.class));}
    @Test void rejectionResubmissionKeepsAudit(){var admin=login(ADMIN);var student=login("student-login-0001");var item=apply(student,"00000000000001").body;String path="/api/admin/courier-applications/"+item.get("id")+"/review";assertEquals(422,call("POST",path,admin,Map.of("decision","rejected","expected_version",1,"reason"," ")).status);assertEquals(200,call("POST",path,admin,Map.of("decision","rejected","expected_version",1,"reason","请补充证明")).status);var again=apply(student,"00000000000001");assertEquals(201,again.status);assertEquals(3,((Number)again.body.get("version")).intValue());assertEquals(409,approve(admin,item,true).status);assertEquals(200,approve(admin,again.body,true).status);assertEquals(2,db.queryForObject("SELECT COUNT(*) FROM identity_audits",Integer.class));}
    @Test void ownershipAndRoleCannotBeForged(){assertEquals(401,call("GET","/api/admin/stats",null,null).status);assertEquals(422,call("POST","/api/auth/mock-login",null,Map.of("code","student-login","role","admin")).status);var student=login("student-login-0001");apply(student,"00000000000001");var other=login("student-login-0002");assertEquals(404,call("GET","/api/courier-applications/me",other,null).status);assertEquals(403,call("GET","/api/admin/courier-applications",other,null).status);}
    @Test void tokensHashedLogoutExpiryAndDisabledUsers(){var token=login("student-login-0001");assertNotEquals(token,db.queryForObject("SELECT token_hash FROM login_sessions",String.class));assertEquals(204,call("POST","/api/auth/logout",token,null).status);assertEquals(401,call("GET","/api/me",token,null).status);token=login("student-login-0001");db.update("UPDATE login_sessions SET expires_at=0");assertEquals(401,call("GET","/api/me",token,null).status);token=login("student-login-0001");db.update("UPDATE users SET disabled=TRUE WHERE role='user'");assertEquals(403,call("GET","/api/me",token,null).status);}
    @Test void statisticsRevisionAndParallelReads() throws Exception {var admin=login(ADMIN);var student=login("student-login-0001");var first=call("GET","/api/admin/stats",admin,null).body;assertEquals(false,first.get("cache_hit"));assertEquals(true,call("GET","/api/admin/stats",admin,null).body.get("cache_hit"));var item=apply(student,"00000000000001").body;var next=call("GET","/api/admin/stats",admin,null).body;assertTrue(((Number)next.get("revision")).longValue()>((Number)first.get("revision")).longValue());assertEquals(false,next.get("cache_hit"));assertEquals(200,approve(admin,item,true).status);var after=call("GET","/api/admin/stats",admin,null).body;assertEquals(1,((Number)after.get("verified_couriers")).intValue());try(var pool=Executors.newFixedThreadPool(8)){var calls=new ArrayList<Callable<Result>>();for(int i=0;i<64;i++)calls.add(()->call("GET","/api/admin/stats",admin,null));for(var f:pool.invokeAll(calls)){var r=f.get();assertEquals(200,r.status);assertEquals(true,r.body.get("cache_hit"));}}}
    @Test void servesAllRolePagesAndOpenApiWithoutAuthentication() throws Exception {
        for(var page:Map.of("/","野猪代取 · 用户端","/admin","野猪代取 · 校园管理工作台","/rider","野猪代取 · 骑手工作台").entrySet()){
            var response=http.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+page.getKey())).build(),HttpResponse.BodyHandlers.ofString());
            assertEquals(200,response.statusCode());
            assertTrue(response.body().contains(page.getValue()));
        }
        var historyPage = http.send(HttpRequest.newBuilder(
            URI.create("http://127.0.0.1:" + port + "/cheak")).build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, historyPage.statusCode());
        assertTrue(historyPage.body().contains("线上检查历史"));
        assertFalse(historyPage.body().contains(HISTORY_PASSCODE));
        assertEquals(200,call("GET","/v3/api-docs",null,null).status);
    }
    @Test void strictReviewTypesAndPaging(){var admin=login(ADMIN);var item=apply(login("student-login-0001"),"00000000000001").body;String path="/api/admin/courier-applications/"+item.get("id")+"/review";assertEquals(422,call("POST",path,admin,Map.of("decision","approved","expected_version",1,"campus_student_verified","true")).status);assertEquals(422,call("POST",path,admin,Map.of("decision","approved","expected_version",1.5,"campus_student_verified",true)).status);assertEquals(422,call("GET","/api/admin/courier-applications?limit=0",admin,null).status);}
    @Test void listMasksIdentityAndCapabilitiesAreHonest(){var admin=login(ADMIN);var item=apply(login("student-login-0001"),"00000000000001").body;var list=call("GET","/api/admin/courier-applications",admin,null).body;var row=(Map<?,?>)((List<?>)list.get("items")).getFirst();assertEquals("0000******0001",row.get("student_id_masked"));assertFalse(row.containsKey("student_id"));assertFalse(row.containsKey("evidence_reference"));assertEquals("00000000000001",call("GET","/api/admin/courier-applications/"+item.get("id"),admin,null).body.get("student_id"));var caps=call("GET","/api/admin/capabilities",admin,null).body;assertEquals(false,((Map<?,?>)caps.get("privacy_numbers")).get("enabled"));assertEquals(false,((Map<?,?>)caps.get("cache")).get("authorization_cached"));assertEquals("MySQL 8.4",((Map<?,?>)caps.get("stack")).get("database"));}
    @Test void healthReportsActualProxiedServiceReadinessAndLoginMode(){var health=call("GET","/health",null,null);assertEquals(200,health.status,health.body.toString());assertEquals("ok",health.body.get("status"));assertEquals(true,health.body.get("mock_login_enabled"));assertEquals("example",health.body.get("data_mode"));}

    @Test void auditScansRequireAdminAndRetryWithoutDuplicateRows() {
        var findings = List.of("dns", "tls", "homepage", "hsts", "csp", "nosniff").stream()
            .map(rule -> Map.of("rule", "public-" + rule, "status", "SKIP", "evidence", "测试证据"))
            .toList();
        String path = "/api/admin/security-audit/scans";
        String id = UUID.randomUUID().toString().replace("-", "");
        var body = Map.of("scan_id", id, "domain", "example.com", "checked_at_ms", 1000, "findings", findings);
        assertEquals(401, call("POST", path, null, body).status);
        assertEquals(403, call("POST", path, login("student-audit-test"), body).status);
        String admin = login(ADMIN);
        var saved = call("POST", path, admin, body);
        assertEquals(200, saved.status, saved.body.toString());
        assertEquals(id, saved.body.get("scan_id"));
        assertEquals(200, call("POST", path, admin, body).status);
        assertEquals(1, db.queryForObject("SELECT COUNT(*) FROM security_audit_scans WHERE scan_id=?", Integer.class, id));
        assertEquals("example.com", db.queryForObject("SELECT domain FROM security_audit_scans WHERE scan_id=?", String.class, id));
        assertEquals(6, db.queryForObject("SELECT JSON_LENGTH(findings) FROM security_audit_scans WHERE scan_id=?", Integer.class, id));
        String readPath = "/cheak/history";
        assertEquals(405, call("GET", readPath, null, null).status);
        assertEquals(403, call("POST", readPath, null, Map.of("passcode", "wrong")).status);
        var read = call("POST", readPath, null, Map.of("passcode", HISTORY_PASSCODE));
        assertEquals(200, read.status, read.body.toString());
        var first = (Map<?, ?>) ((List<?>) read.body.get("items")).getFirst();
        assertEquals("example.com", first.get("domain"));
        assertEquals(1000, first.get("checked_at_ms"));
        assertEquals(6, ((List<?>) first.get("findings")).size());
        assertFalse(first.containsKey("uploader_id"));
        for (int attempt = 1; attempt < 10; attempt++) {
            assertEquals(403, call("POST", readPath, null, Map.of("passcode", "wrong")).status);
        }
        assertEquals(429, call("POST", readPath, null, Map.of("passcode", "wrong")).status);
    }

}
