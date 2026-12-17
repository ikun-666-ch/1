package cn.qinghe.campus.pickup;

import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;

import java.time.Duration;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** Redis 缓存层单元测试：命中/未命中、TTL、Redis 故障降级内存。 */
class PickupCodeCacheTest {

    @SuppressWarnings("unchecked")
    private StringRedisTemplate template(ValueOperations<String, String> ops) {
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.opsForValue()).thenReturn(ops);
        return redis;
    }

    @Test
    void putWritesToRedisWithTtl() {
        @SuppressWarnings("unchecked")
        ValueOperations<String, String> ops = mock(ValueOperations.class);
        var cache = new PickupCodeCache(template(ops), 120);

        cache.put("123456", "voucher-1");

        verify(ops).set(eq(PickupCodeCache.KEY_PREFIX + "123456"), eq("voucher-1"), eq(Duration.ofSeconds(120)));
        assertTrue(cache.redisAvailable());
    }

    @Test
    void getHitIncrementsHitCounter() {
        @SuppressWarnings("unchecked")
        ValueOperations<String, String> ops = mock(ValueOperations.class);
        when(ops.get(anyString())).thenReturn("voucher-1");
        var cache = new PickupCodeCache(template(ops), 120);

        assertEquals("voucher-1", cache.get("123456"));
        assertEquals(1, cache.hits());
        assertEquals(0, cache.misses());
    }

    @Test
    void getMissIncrementsMissCounter() {
        @SuppressWarnings("unchecked")
        ValueOperations<String, String> ops = mock(ValueOperations.class);
        when(ops.get(anyString())).thenReturn(null);
        var cache = new PickupCodeCache(template(ops), 120);

        assertNull(cache.get("000000"));
        assertEquals(0, cache.hits());
        assertEquals(1, cache.misses());
    }

    @Test
    void redisFailureFallsBackToMemory() {
        @SuppressWarnings("unchecked")
        ValueOperations<String, String> ops = mock(ValueOperations.class);
        StringRedisTemplate redis = mock(StringRedisTemplate.class);
        when(redis.opsForValue()).thenThrow(new RuntimeException("Redis down"));
        var cache = new PickupCodeCache(redis, 120);

        assertDoesNotThrow(() -> cache.put("654321", "voucher-2"));
        assertFalse(cache.redisAvailable());
        // 降级后从内存命中
        assertEquals("voucher-2", cache.get("654321"));
        assertEquals(1, cache.hits());
    }

    @Test
    void consumeRemovesKeyFromRedis() {
        @SuppressWarnings("unchecked")
        ValueOperations<String, String> ops = mock(ValueOperations.class);
        when(ops.get(anyString())).thenReturn("voucher-3");
        StringRedisTemplate redis = template(ops);
        var cache = new PickupCodeCache(redis, 120);

        assertEquals("voucher-3", cache.get("111111", true));
        verify(redis).delete(PickupCodeCache.KEY_PREFIX + "111111");
    }
}
