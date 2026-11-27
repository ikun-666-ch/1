package cn.qinghe.campus;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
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
    "app.student-verification-required=true","app.mock-login-enabled=true",
    "app.admin-bootstrap-code=student-review-test-admin","app.dataset=example","app.allow-example-data=true"
})
@EnabledIfEnvironmentVariable(named="WALLET_TEST_MYSQL_URL",matches=".+")
class StudentVerificationMysqlTest {
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry options) {
        options.add("spring.datasource.url",()->System.getenv("WALLET_TEST_MYSQL_URL"));
        options.add("spring.datasource.username",()->System.getenv("WALLET_TEST_MYSQL_USER"));
        options.add("spring.datasource.password",()->System.getenv("WALLET_TEST_MYSQL_PASSWORD"));
    }

    @LocalServerPort int port;
    @Autowired ObjectMapper mapper;
    @Autowired JdbcTemplate db;
    private final HttpClient http=HttpClient.newHttpClient();
    private String assignedCourier;

    @AfterEach void restoreFixtureRole() {
        if(assignedCourier!=null) db.update("UPDATE users SET role='user' WHERE id=?",assignedCourier);
    }

    @Test
    void registeredAccountsMustVerifyAndStudentApprovalDoesNotGrantCourierAccess() throws Exception {
        String admin=login("student-review-test-admin");
        String user=login("profile-fixture-"+UUID.randomUUID());
        String userId=call(200,"GET","/api/me",user,null).path("id").asText();
        assignedCourier=userId;
        db.update("UPDATE users SET role='courier' WHERE id=?",userId);
        assertTrue(call(200,"GET","/health",null,null).path("student_verification_required").asBoolean());
        call(200,"GET","/api/admin/courier-applications",admin,null);
        call(403,"GET","/api/customer/summary",user,null);
        call(403,"GET","/api/couriers/me/dashboard",user,null);
        call(204,"PUT","/api/profile/name",user,Map.of("display_name","校园昵称"));
        String studentPath="/api/profile/student-verification/student";
        assertEquals("missing",call(200,"GET",studentPath,user,null).path("status").asText());

        String number="00001234567890";
        var student=call(201,"POST",studentPath,user,Map.of("student_id",number,
            "evidence_type","student_card","evidence_reference","已准备当面出示学生证"));
        assertEquals("student",student.path("purpose").asText());
        assertEquals("0000******7890",call(200,"GET",studentPath,user,null).path("student_id_masked").asText());
        call(403,"GET","/api/customer/summary",user,null);
        approve(admin,student);
        call(200,"GET","/api/customer/summary",user,null);
        call(403,"GET","/api/couriers/me/dashboard",user,null);
        var identity=call(200,"GET","/api/me",user,null);
        assertEquals("校园昵称",identity.path("display_name").asText());
        assertTrue(identity.path("campus_student_verified").asBoolean());
        assertFalse(identity.path("courier_student_verified").asBoolean());
        assertEquals(1,identity.path("roles").size());

        String courierPath="/api/courier-applications";
        call(422,"POST",courierPath,user,courier(number,"李1"));
        call(422,"POST",courierPath,user,courier("00001234567891","李小明"));
        var rider=call(201,"POST",courierPath,user,courier(number,"李小明"));
        assertEquals("courier",rider.path("purpose").asText());
        approve(admin,rider);
        call(200,"GET","/api/couriers/me/dashboard",user,null);
        assertEquals("李小明",call(200,"GET","/api/me",user,null).path("courier_name").asText());
        assertEquals("approved",call(200,"GET",studentPath,user,null).path("status").asText());
        assertEquals("李小明",call(200,"GET","/api/profile/student-verification/courier",user,null).path("full_name").asText());

        String other=login("unverified-fixture-"+UUID.randomUUID());
        call(204,"POST","/api/auth/logout",other,null);
        call(401,"GET","/api/me",other,null);
    }

    @Test
    void savesFourteenDigitStudentNumberWithoutReviewOrRoleChange() throws Exception {
        String first=login("student-number-"+UUID.randomUUID());
        String second=login("student-number-"+UUID.randomUUID());
        String path="/api/profile/student-number";
        String number="00012345678901";
        call(422,"PUT",path,first,Map.of("student_number","0012345678901"));
        call(422,"PUT",path,first,Map.of("student_number","0001234567890A"));
        call(422,"PUT",path,first,Map.of("student_number",12345678901234L));
        call(403,"GET","/api/customer/summary",first,null);
        call(204,"PUT",path,first,Map.of("student_number",number));
        call(204,"PUT",path,second,Map.of("student_number",number));
        assertEquals(number,call(200,"GET","/api/profile",first,null).path("student_number").asText());
        var identity=call(200,"GET","/api/me",first,null);
        assertTrue(identity.path("student_number_set").asBoolean());
        assertFalse(identity.path("campus_student_verified").asBoolean());
        assertEquals("0001******8901",identity.path("student_id_masked").asText());
        call(200,"GET","/api/customer/summary",first,null);
        call(403,"GET","/api/couriers/me/dashboard",first,null);
        call(403,"PUT",path,first,Map.of("student_number",number,"full_name","李小明"));

        assignedCourier=identity.path("id").asText();
        db.update("UPDATE users SET role='courier' WHERE id=?",assignedCourier);
        call(403,"GET","/api/couriers/me/dashboard",first,null);
        call(204,"PUT",path,first,Map.of("student_number",number,"full_name","李小明"));
        call(200,"GET","/api/couriers/me/dashboard",first,null);
    }

    private static Map<String,Object> courier(String number,String name) {
        return Map.of("student_id",number,"full_name",name,"college","测试学院",
            "evidence_type","student_card","evidence_reference","已准备当面出示学生证");
    }

    private void approve(String admin,JsonNode item) throws Exception {
        call(200,"POST","/api/admin/courier-applications/"+item.path("id").asText()+"/review",admin,
            Map.of("decision","approved","expected_version",item.path("version").asInt(),"campus_student_verified",true));
    }

    private String login(String code) throws Exception {
        return call(200,"POST","/api/auth/mock-login",null,Map.of("code",code)).path("access_token").asText();
    }

    private JsonNode call(int status,String method,String path,String token,Object body) throws Exception {
        var request=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+path));
        if(token!=null) request.header("Authorization","Bearer "+token);
        if(body!=null) request.header("Content-Type","application/json");
        var response=http.send(request.method(method,body==null?HttpRequest.BodyPublishers.noBody():
            HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body))).build(),HttpResponse.BodyHandlers.ofString());
        assertEquals(status,response.statusCode(),()->path+" "+response.body());
        return response.body().isBlank()?mapper.createObjectNode():mapper.readTree(response.body());
    }
}
