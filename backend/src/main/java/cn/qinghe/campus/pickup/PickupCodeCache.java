package cn.qinghe.campus.pickup;

import java.time.Duration;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

/**
 * 取件码缓存（Redis 关键技术点）。
 *
 * <p>取件码是短时效、高频校验的凭据：生成后写入 Redis 并带 TTL，核销时先查缓存，
 * 命中即完成身份校验，避免每次都回表。Redis 不可用时降级到本地内存，
 * 保证核心取件流程不中断（与项目现有 AggregateCache 的容错策略一致）。
 *
 * <p>键格式：{@code pickup:code:{code}} -> 凭证 id。
 * 只缓存取件码与凭证 id 的映射，不缓存姓名、手机号等敏感信息。
 */
@Component
public class PickupCodeCache {
    static final String KEY_PREFIX = "pickup:code:";
    private record Entry(String value, long expiresAtNanos) {}

    private final StringRedisTemplate redis;
    private final int ttlSeconds;
    private final ConcurrentHashMap<String, Entry> memory = new ConcurrentHashMap<>();

    // 便于单测与运行观测：命中/未命中/降级计数
    private volatile long hits = 0;
    private volatile long misses = 0;
    private volatile boolean redisAvailable = true;

    public PickupCodeCache(StringRedisTemplate redis,
                           @Value("${app.pickup.cache-ttl-seconds:120}") int ttlSeconds) {
        this.redis = redis;
        this.ttlSeconds = ttlSeconds;
    }

    private static String key(String code) {
        return KEY_PREFIX + code;
    }

    /** 写入取件码 -> 凭证 id，设置 TTL。 */
    public void put(String code, String voucherId) {
        String k = key(code);
        try {
            redis.opsForValue().set(k, voucherId, Duration.ofSeconds(ttlSeconds));
            redisAvailable = true;
        } catch (Exception error) {
            // Redis 不可用：降级内存，同样施加 TTL
            redisAvailable = false;
            memory.put(k, new Entry(voucherId, System.nanoTime() + ttlSeconds * 1_000_000_000L));
        }
    }

    /**
     * 查询取件码对应凭证 id；命中返回 id，未命中或过期返回 null。
     * 命中后可选择消费（核销场景），消费会同时清除 Redis 与内存。
     */
    public String get(String code, boolean consume) {
        String k = key(code);
        String value = null;
        try {
            value = redis.opsForValue().get(k);
            redisAvailable = true;
        } catch (Exception error) {
            redisAvailable = false;
        }
        if (value == null) {
            Entry local = memory.get(k);
            if (local != null) {
                if (local.expiresAtNanos() <= System.nanoTime()) {
                    memory.remove(k);
                } else {
                    value = local.value();
                }
            }
        }
        if (value == null) {
            misses++;
            return null;
        }
        hits++;
        if (consume) {
            remove(code);
        }
        return value;
    }

    public String get(String code) {
        return get(code, false);
    }

    /** 删除取件码缓存（核销或作废时）。 */
    public void remove(String code) {
        String k = key(code);
        try {
            redis.delete(k);
            redisAvailable = true;
        } catch (Exception error) {
            redisAvailable = false;
        }
        memory.remove(k);
    }

    public long hits() { return hits; }
    public long misses() { return misses; }
    public boolean redisAvailable() { return redisAvailable; }
    public int ttlSeconds() { return ttlSeconds; }
}
