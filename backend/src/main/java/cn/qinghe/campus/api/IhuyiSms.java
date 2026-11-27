package cn.qinghe.campus.api;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
class IhuyiSms {
    private static final URI ENDPOINT = URI.create("https://106.ihuyi.com/webservice/sms.php?method=Submit");
    private static final Logger LOG = LoggerFactory.getLogger(IhuyiSms.class);
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build();
    private final ObjectMapper json;
    private final String account;
    private final String key;
    private final String template;

    IhuyiSms(ObjectMapper json, @Value("${app.ihuyi-api-id}") String account,
             @Value("${app.ihuyi-api-key}") String key, @Value("${app.ihuyi-template-id}") String template) {
        this.json=json;
        this.account=account.strip();
        this.key=key.strip();
        this.template=template.strip();
    }

    boolean configured() { return !account.isBlank() && !key.isBlank() && template.matches("[0-9]+"); }

    String signingKey() { return key; }

    void send(String phone, String code) {
        String form = Map.of("account",account,"password",key,"templateid",template,
            "mobile",phone,"content",code,"format","json").entrySet().stream()
            .map(e->e.getKey()+"="+URLEncoder.encode(e.getValue(),StandardCharsets.UTF_8))
            .collect(Collectors.joining("&"));
        var request = HttpRequest.newBuilder(ENDPOINT).timeout(Duration.ofSeconds(8))
            .header("Content-Type","application/x-www-form-urlencoded; charset=UTF-8")
            .POST(HttpRequest.BodyPublishers.ofString(form)).build();
        try {
            var response=client.send(request,HttpResponse.BodyHandlers.ofString());
            if(response.statusCode()==200){
                int status=json.readTree(response.body()).path("code").asInt(-1);
                if(status==2) return;
                LOG.warn("Ihuyi rejected an SMS submission (code {})",status);
            } else LOG.warn("Ihuyi SMS HTTP status {}",response.statusCode());
        } catch(InterruptedException error) {
            Thread.currentThread().interrupt();
        } catch(IOException error) {
            LOG.warn("Ihuyi SMS transport or response error");
        }
        throw new ApiException(502,"短信发送失败，请稍后重试");
    }
}
