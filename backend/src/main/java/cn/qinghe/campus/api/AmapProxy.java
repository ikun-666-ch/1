package cn.qinghe.campus.api;

import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Set;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class AmapProxy {
    private static final String PREFIX="/_AMapService";
    private static final String STYLES="/v4/map/styles";
    private static final int MAX_RESPONSE=4*1024*1024;
    private final HttpClient client=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build();
    private final String key;
    private final String securityCode;

    AmapProxy(@Value("${app.amap-js-key}") String key,@Value("${app.amap-security-jscode}") String securityCode){
        this.key=key.strip();
        this.securityCode=securityCode.strip();
    }

    String browserKey(){return key.isEmpty()||securityCode.isEmpty()?null:key;}

    @GetMapping({PREFIX+STYLES,PREFIX+"/v3/log/init",PREFIX+"/v3/vectormap"})
    ResponseEntity<byte[]> proxy(HttpServletRequest request) {
        if(browserKey()==null)return ResponseEntity.notFound().build();
        String path=request.getRequestURI().substring(PREFIX.length());
        var params=new ArrayList<String>();
        for(var entry:request.getParameterMap().entrySet()){
            String name=entry.getKey();
            if(Set.of("key","jscode").contains(name))continue;
            for(String value:entry.getValue()){
                if(Set.of("callback","jsonp").contains(name)&&!value.matches("[A-Za-z_$][A-Za-z0-9_$.]{0,127}"))
                    return ResponseEntity.badRequest().build();
                params.add(encode(name)+"="+encode(value));
            }
        }
        params.add("key="+encode(key));
        params.add("jscode="+encode(securityCode));
        String query=String.join("&",params);
        if(query.length()>8_192)return ResponseEntity.badRequest().build();
        String upstream=path.equals(STYLES)?"https://webapi.amap.com":"https://restapi.amap.com";
        var outgoing=HttpRequest.newBuilder(URI.create(upstream+path+"?"+query)).timeout(Duration.ofSeconds(8));
        String referer=request.getHeader("Referer");
        if(referer!=null)outgoing.header("Referer",referer);
        try{
            var response=client.send(outgoing.build(),HttpResponse.BodyHandlers.ofInputStream());
            try(var input=response.body()){
                if(response.statusCode()<200||response.statusCode()>=300)return ResponseEntity.status(502).build();
                byte[] body=input.readNBytes(MAX_RESPONSE+1);
                if(body.length>MAX_RESPONSE)return ResponseEntity.status(502).build();
                MediaType type=response.headers().firstValue("Content-Type")
                    .map(MediaType::parseMediaType).orElse(MediaType.APPLICATION_OCTET_STREAM);
                if(type.isCompatibleWith(MediaType.TEXT_HTML))return ResponseEntity.status(502).build();
                return ResponseEntity.ok().header("X-Content-Type-Options","nosniff").contentType(type).body(body);
            }
        }catch(InterruptedException error){
            Thread.currentThread().interrupt();
        }catch(IOException|IllegalArgumentException error){
            // The upstream URL contains the provider credential.
        }
        return ResponseEntity.status(502).build();
    }

    private static String encode(String value){return URLEncoder.encode(value,StandardCharsets.UTF_8);}
}
