package cn.qinghe.campus.api;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** Cache only aggregate counts; never student identities, permissions or evidence. */
@Component
public class AggregateCache {
    private record Entry(long expires,String json) {}
    private final ConcurrentHashMap<String,Entry> memory=new ConcurrentHashMap<>();
    private final StringRedisTemplate redis;
    private final ObjectMapper mapper;
    public final String backend;
    public final int ttl;
    public volatile Boolean redisAvailable;
    public AggregateCache(StringRedisTemplate redis,ObjectMapper mapper,@Value("${app.cache-backend}") String backend,@Value("${app.cache-ttl-seconds}") int ttl) {
        if(!backend.equals("memory")&&!backend.equals("redis"))throw new IllegalArgumentException("CACHE_BACKEND must be memory or redis");
        if(ttl<1||ttl>300)throw new IllegalArgumentException("Cache TTL must be 1–300 seconds");
        this.redis=redis;this.mapper=mapper;this.backend=backend;this.ttl=ttl;
    }
    public Map<String,Object> get(String key) {
        try {
            String json;
            if(backend.equals("redis")){json=redis.opsForValue().get(key);redisAvailable=true;}
            else {var entry=memory.get(key);if(entry==null)return null;if(entry.expires<=System.nanoTime()){memory.remove(key,entry);return null;}json=entry.json;}
            return json==null?null:mapper.readValue(json,new TypeReference<>(){});
        }catch(Exception e){if(backend.equals("redis"))redisAvailable=false;return null;}
    }
    public void put(String key,Map<String,Object> value) {
        try {
            var json=mapper.writeValueAsString(value);
            if(backend.equals("redis")){redis.opsForValue().set(key,json,Duration.ofSeconds(ttl));redisAvailable=true;}
            else {var now=System.nanoTime();memory.entrySet().removeIf(e->e.getValue().expires<=now);memory.put(key,new Entry(now+ttl*1_000_000_000L,json));}
        }catch(Exception e){if(backend.equals("redis"))redisAvailable=false;}
    }
}
