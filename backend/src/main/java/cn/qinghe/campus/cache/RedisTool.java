package cn.qinghe.campus.cache;

import java.time.Duration;
import java.util.List;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import org.springframework.data.redis.core.script.DefaultRedisScript;

/**
 * Thin Redis wrapper used by business features. Every operation degrades safely when Redis is
 * unavailable, so identity, permissions and file ownership never depend on cache availability.
 */
@Component
public class RedisTool {
    private static final DefaultRedisScript<Long> INCREMENT_WINDOW = new DefaultRedisScript<>("""
        local count = redis.call('INCR', KEYS[1])
        if redis.call('PTTL', KEYS[1]) < 0 then
            redis.call('PEXPIRE', KEYS[1], ARGV[1])
        end
        return count
        """, Long.class);

    private final RedisTemplate<String, Object> json;
    private final StringRedisTemplate strings;

    public RedisTool(@Qualifier("jsonRedisTemplate") RedisTemplate<String, Object> json, StringRedisTemplate strings) {
        this.json = json;
        this.strings = strings;
    }

    public <T> T getJson(String key, Class<T> type) {
        try {
            var value = json.opsForValue().get(key);
            return value == null ? null : type.cast(value);
        } catch (Exception error) {
            return null;
        }
    }

    public void setJson(String key, Object value, Duration ttl) {
        try {
            json.opsForValue().set(key, value, ttl);
        } catch (Exception ignored) {
            // Cache is an optimization only.
        }
    }

    public Long invalidate(String... keys) {
        try {
            return json.delete(List.of(keys));
        } catch (Exception error) {
            return null;
        }
    }

    /** Atomic INCR with a first-write expiry; returns null when Redis is unavailable. */
    public Long incrementWindow(String key, Duration ttl) {
        try {
            return strings.execute(INCREMENT_WINDOW, List.of(key), Long.toString(ttl.toMillis()));
        } catch (Exception error) {
            return null;
        }
    }
}
