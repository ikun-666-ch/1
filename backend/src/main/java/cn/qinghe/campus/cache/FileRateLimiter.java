package cn.qinghe.campus.cache;

import cn.qinghe.campus.api.ApiException;
import java.time.Duration;
import java.util.HashMap;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Per-user fixed-window rate limit for expensive file operations (upload / link generation).
 * Redis is the shared counter; a local counter keeps the limit meaningful when Redis is down.
 */
@Component
public class FileRateLimiter {
    private final RedisTool redis;
    private final int limit;
    private final Map<String, Long> local = new HashMap<>();
    private long localWindow = -1;

    public FileRateLimiter(RedisTool redis, @Value("${app.files.rate-limit-per-minute:20}") int limit) {
        if (limit < 1 || limit > 200) throw new IllegalArgumentException("File rate limit must be 1–200 per minute");
        this.redis = redis;
        this.limit = limit;
    }

    /** Throws 429 when the user exceeds the limit in the current minute. */
    public void check(String owner, String action) {
        var window = System.currentTimeMillis() / 60_000;
        var subject = action + ":" + owner;
        var key = "file:rate:" + subject + ":" + window;
        var count = redis.incrementWindow(key, Duration.ofSeconds(65));
        if (count == null) count = incrementLocal(subject);
        if (count > limit) throw new ApiException(429, "操作过于频繁，请稍后再试");
    }
    private synchronized long incrementLocal(String subject) {
        long window = System.currentTimeMillis() / 60_000;
        if (window != localWindow) {
            local.clear();
            localWindow = window;
        }
        return local.merge(subject, 1L, Long::sum);
    }
}
