package cn.qinghe.campus.api;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties={"app.wallet-enabled=true","app.dataset=example","app.allow-example-data=true"})
@EnabledIfEnvironmentVariable(named="WALLET_TEST_MYSQL_URL",matches=".+")
class ProfileMysqlTest {
    @DynamicPropertySource
    static void database(DynamicPropertyRegistry options) {
        options.add("spring.datasource.url",()->System.getenv("WALLET_TEST_MYSQL_URL"));
        options.add("spring.datasource.username",()->System.getenv("WALLET_TEST_MYSQL_USER"));
        options.add("spring.datasource.password",()->System.getenv("WALLET_TEST_MYSQL_PASSWORD"));
    }

    @LocalServerPort int port;
    @Autowired ObjectMapper mapper;
    @Autowired JdbcTemplate db;
    @MockitoBean IhuyiSms sms;
    private final HttpClient http=HttpClient.newHttpClient();

    @Test
    void verifiesPhoneAndRevokesExistingSessionsWhenPasswordChanges() throws Exception {
        String username="profile-"+UUID.randomUUID().toString().substring(0,8);
        String original="abc123", updated="def456";
        String phone="13800138001";
        when(sms.configured()).thenReturn(true);
        when(sms.signingKey()).thenReturn("fixture-signing-key");
        var delivered=new AtomicReference<String>();
        doAnswer(invocation->{delivered.set(invocation.getArgument(1));return null;}).when(sms).send(eq(phone),anyString());

        send(422,"POST","/api/auth/register",null,Map.of("username",username,"password","abc12"));
        var signup=send(201,"POST","/api/auth/register",null,Map.of("username",username,"password",original));
        String token=mapper.readTree(signup).path("access_token").asText();
        String otherToken=mapper.readTree(send(200,"POST","/api/auth/login",null,
            Map.of("username",username,"password",original))).path("access_token").asText();
        send(204,"PUT","/api/profile/name",token,Map.of("display_name","新的昵称"));
        assertEquals("新的昵称",mapper.readTree(send(200,"GET","/api/me",token,null)).path("display_name").asText());
        var invalidSlider=slider("/api/profile/phone",token,phone);
        invalidSlider=new java.util.HashMap<>(invalidSlider);
        invalidSlider.put("slider_position",0);
        send(422,"POST","/api/profile/phone/code",token,invalidSlider);
        send(422,"POST","/api/profile/phone/code",token,invalidSlider);
        verify(sms,never()).send(anyString(),anyString());
        send(204,"POST","/api/profile/phone/code",token,slider("/api/profile/phone",token,phone));
        assertTrue(delivered.get().matches("[0-9]{6}"));
        send(429,"POST","/api/profile/phone/code",token,slider("/api/profile/phone",token,phone));
        verify(sms,times(1)).send(eq(phone),anyString());
        String wrong=delivered.get().equals("000000")?"999999":"000000";
        send(422,"PUT","/api/profile/phone",token,Map.of("phone",phone,"code",wrong));
        assertEquals(1,db.queryForObject("SELECT failed_attempts FROM phone_verifications WHERE phone=?",Integer.class,phone));
        assertNotEquals(delivered.get(),db.queryForObject("SELECT code_hash FROM phone_verifications WHERE phone=?",String.class,phone));
        send(204,"PUT","/api/profile/phone",token,Map.of("phone",phone,"code",delivered.get()));
        send(422,"PUT","/api/profile/phone",token,Map.of("phone",phone,"code",delivered.get()));
        String profile=send(200,"GET","/api/profile",token,null);
        assertEquals("138****8001",mapper.readTree(profile).path("phone_masked").asText());
        assertFalse(profile.contains(phone));
        String phoneLogin="/api/auth/phone";
        send(401,"POST",phoneLogin+"/login",null,Map.of("phone",phone,"code",delivered.get()));
        send(204,"POST",phoneLogin+"/code",null,slider(phoneLogin,null,"13800138009"));
        verify(sms,times(1)).send(anyString(),anyString());
        db.update("UPDATE phone_verifications SET created_at=created_at-61 WHERE phone=?",phone);
        var loginSlider=slider(phoneLogin,null,phone);
        send(204,"POST",phoneLogin+"/code",null,loginSlider);
        send(422,"POST",phoneLogin+"/code",null,loginSlider);
        send(401,"POST",phoneLogin+"/login",null,Map.of("phone",phone,"code",delivered.get().equals("000000")?"999999":"000000"));
        send(422,"PUT","/api/profile/phone",token,Map.of("phone",phone,"code",delivered.get()));
        var signedIn=mapper.readTree(send(200,"POST",phoneLogin+"/login",null,Map.of("phone",phone,"code",delivered.get())));
        assertEquals("user",signedIn.path("role").asText());
        String phoneToken=signedIn.path("access_token").asText();
        send(200,"GET","/api/me",phoneToken,null);
        send(403,"GET","/api/admin/stats",phoneToken,null);
        send(401,"POST",phoneLogin+"/login",null,Map.of("phone",phone,"code",delivered.get()));

        send(422,"PUT","/api/profile/password",token,Map.of("current_password",wrong,"new_password",updated));
        send(422,"PUT","/api/profile/password",token,Map.of("current_password",original,"new_password","def45"));
        send(204,"PUT","/api/profile/password",token,Map.of("current_password",original,"new_password",updated));
        send(401,"GET","/api/profile",token,null);
        send(401,"GET","/api/profile",otherToken,null);
        send(401,"GET","/api/profile",phoneToken,null);
        send(401,"POST","/api/auth/login",null,Map.of("username",username,"password",original));
        send(200,"POST","/api/auth/login",null,Map.of("username",username,"password",updated));
    }

    private Map<String,Object> slider(String path,String token,String phone) throws Exception {
        var challenge=mapper.readTree(send(200,"POST",path+"/challenge",token,Map.of("phone",phone)));
        assertFalse(challenge.has("position"));
        assertTrue(challenge.path("background").asText().startsWith("data:image/png;base64,"));
        String id=challenge.path("id").asText();
        int target=db.queryForObject("SELECT position FROM phone_slider_challenges WHERE id=?",Integer.class,id);
        return Map.of("phone",phone,"challenge_id",id,"slider_position",target);
    }

    private String send(int status,String method,String path,String token,Object json) throws Exception {
        var req=HttpRequest.newBuilder(URI.create("http://127.0.0.1:"+port+path));
        if(token!=null) req.header("Authorization","Bearer "+token);
        if(json!=null) req.header("Content-Type","application/json");
        var result=http.send(req.method(method,json==null?HttpRequest.BodyPublishers.noBody():
            HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(json))).build(),HttpResponse.BodyHandlers.ofString());
        assertEquals(status,result.statusCode(),path);
        return result.body();
    }
}
