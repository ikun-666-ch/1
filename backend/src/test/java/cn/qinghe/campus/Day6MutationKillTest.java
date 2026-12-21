package cn.qinghe.campus;

import cn.qinghe.campus.api.AggregateCache;
import cn.qinghe.campus.api.ApiException;
import cn.qinghe.campus.cache.FileMetaCache;
import cn.qinghe.campus.cache.FileRateLimiter;
import cn.qinghe.campus.cache.RedisTool;
import cn.qinghe.campus.storage.FileMapper;
import cn.qinghe.campus.storage.FilePolicy;
import cn.qinghe.campus.storage.FileService;
import cn.qinghe.campus.storage.MinioStorage;
import cn.qinghe.campus.storage.StoredFile;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.mock.web.MockMultipartFile;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * Day7 变异测试补测：针对 PIT 报告的存活变异体补充可区分用例（边界值、键格式、TTL 抖动区间、
 * 锁释放、本地下滑窗口重置、异常分支），目标是把 Day6 目标类的变异杀死率提升到 ≥90%。
 * 全部离线运行，不依赖外部进程。
 */
class Day6MutationKillTest {
    private static final String ID = "0123456789abcdef0123456789abcdef";

    private static StoredFile file() {
        return new StoredFile(ID, "uploads/" + ID, "a.txt", 3, 1.0, "text/plain", "attachment");
    }

    private static StoredFile fileFor(String id) {
        return new StoredFile(id, "uploads/" + id, "a.txt", 3, 1.0, "text/plain", "attachment");
    }

    // ------------------------------------------------ 构造参数与分页边界（条件边界变异）

    @Test
    void constructorBoundsAcceptInclusiveLimits() {
        var mapper = mock(FileMapper.class);
        var storage = mock(MinioStorage.class);
        var cache = mock(FileMetaCache.class);
        var limiter = mock(FileRateLimiter.class);
        assertDoesNotThrow(() -> new FileService(mapper, storage, cache, limiter, 1));
        assertDoesNotThrow(() -> new FileService(mapper, storage, cache, limiter, 1_048_576));
        assertDoesNotThrow(() -> new FileMetaCache(mapper, mock(RedisTool.class), 1));
        assertDoesNotThrow(() -> new FileMetaCache(mapper, mock(RedisTool.class), 300));
        var redis = mock(StringRedisTemplate.class);
        var json = new ObjectMapper();
        assertDoesNotThrow(() -> new AggregateCache(redis, json, "memory", 1));
        assertDoesNotThrow(() -> new AggregateCache(redis, json, "memory", 300));
        assertDoesNotThrow(() -> new FileRateLimiter(mock(RedisTool.class), 1));
        assertDoesNotThrow(() -> new FileRateLimiter(mock(RedisTool.class), 200));
    }

    @Test
    void uploadAcceptsFileExactlyAtConfiguredLimitAndListAcceptsLimitBoundaries() {
        var mapper = mock(FileMapper.class);
        var storage = mock(MinioStorage.class);
        var service = new FileService(mapper, storage, mock(FileMetaCache.class), mock(FileRateLimiter.class), 3);
        var exact = new MockMultipartFile("file", "a.txt", "text/plain", "abc".getBytes(StandardCharsets.UTF_8));
        assertEquals(3, service.upload("owner", exact, null).sizeBytes());

        when(mapper.pageOwned(anyString(), isNull(), anyInt(), anyInt())).thenReturn(List.of());
        when(mapper.countOwned(anyString(), isNull())).thenReturn(0L);
        assertDoesNotThrow(() -> service.list("owner", null, 1, 0));
        assertDoesNotThrow(() -> service.list("owner", null, 50, 0));
    }

    // ------------------------------------------------ FilePolicy 边界与长度计算

    @Test
    void filePolicyNameLengthBoundaryAndLeadingSeparators() {
        assertEquals("txt", FilePolicy.extension("a".repeat(116) + ".txt"));
        assertEquals(422, assertThrows(ApiException.class, () -> FilePolicy.extension("a".repeat(117) + ".txt")).status);
        assertEquals(422, assertThrows(ApiException.class, () -> FilePolicy.extension("/a.txt")).status);
        assertEquals(422, assertThrows(ApiException.class, () -> FilePolicy.extension("\\a.txt")).status);
        assertEquals(422, assertThrows(ApiException.class, () -> FilePolicy.extension("\u0001a.txt")).status);
        // dot == length - 1 must be rejected by the dedicated "missing extension" branch
        assertEquals("文件缺少有效扩展名", assertThrows(ApiException.class, () -> FilePolicy.extension("name.")).getMessage());
    }

    // ------------------------------------------------ FileMetaCache 键格式、TTL 区间与锁释放

    @Test
    void metaCacheUsesDocumentedKeyFormat() {
        var mapper = mock(FileMapper.class);
        var redis = mock(RedisTool.class);
        var f = file();
        when(mapper.owned("owner", ID)).thenReturn(f);
        var cache = new FileMetaCache(mapper, redis, 60);
        assertEquals(f, cache.load("owner", ID));
        verify(redis, times(2)).getJson("file:meta:owner:" + ID, FileMetaCache.Entry.class);
        verify(redis).setJson(eq("file:meta:owner:" + ID), any(), any(Duration.class));
        cache.invalidate("owner", ID);
        verify(redis).invalidate("file:meta:owner:" + ID);
    }

    @Test
    void metaCacheTtlStaysInsideJitteredRange() {
        // found entries: ttl + jitter, jitter in [0, ttl/4)
        var foundMapper = mock(FileMapper.class);
        var foundRedis = mock(RedisTool.class);
        when(foundMapper.owned(anyString(), anyString())).thenAnswer(call -> fileFor(call.getArgument(1, String.class)));
        var found = new FileMetaCache(foundMapper, foundRedis, 60);
        for (int i = 0; i < 16; i++) found.load("owner", String.format("%032x", i + 1));
        var foundTtl = ArgumentCaptor.forClass(Duration.class);
        verify(foundRedis, times(16)).setJson(anyString(), any(), foundTtl.capture());
        for (Duration d : foundTtl.getAllValues()) {
            assertTrue(d.getSeconds() >= 60 && d.getSeconds() <= 74, "found ttl out of range: " + d.getSeconds());
        }

        // absent markers: max(5, ttl/6 + jitter), jitter in [0, ttl/4)
        var missMapper = mock(FileMapper.class);
        var missRedis = mock(RedisTool.class);
        var miss = new FileMetaCache(missMapper, missRedis, 60);
        for (int i = 0; i < 16; i++) miss.load("owner", String.format("%032x", i + 101));
        var missTtl = ArgumentCaptor.forClass(Duration.class);
        verify(missRedis, times(16)).setJson(anyString(), any(), missTtl.capture());
        for (Duration d : missTtl.getAllValues()) {
            assertTrue(d.getSeconds() >= 10 && d.getSeconds() <= 24, "absent ttl out of range: " + d.getSeconds());
        }
    }

    @Test
    void metaCacheReleasesStripeLockAfterLoad() throws Exception {
        var mapper = mock(FileMapper.class);
        var redis = mock(RedisTool.class);
        var f = file();
        when(mapper.owned("owner", ID)).thenReturn(f);
        var cache = new FileMetaCache(mapper, redis, 60);
        assertEquals(f, cache.load("owner", ID));
        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            var second = pool.submit(() -> cache.load("owner", ID));
            assertEquals(f, second.get(3, TimeUnit.SECONDS), "second thread must not block on a leaked lock");
        } finally {
            pool.shutdownNow();
        }
    }

    // ------------------------------------------------ AggregateCache 内存语义与异常分支

    @Test
    void aggregateCacheMemoryRetainsUnexpiredEntriesAndHandlesWriteFailure() {
        var redis = mock(StringRedisTemplate.class);
        var cache = new AggregateCache(redis, new ObjectMapper(), "memory", 15);
        cache.put("a", Map.of("n", 1));
        cache.put("b", Map.of("n", 2));
        assertEquals(1, cache.get("a").get("n"));
        assertEquals(2, cache.get("b").get("n"));

        var broken = mock(ObjectMapper.class);
        try {
            when(broken.writeValueAsString(any())).thenThrow(new RuntimeException("boom"));
        } catch (Exception e) {
            fail(e);
        }
        var memoryBad = new AggregateCache(redis, broken, "memory", 15);
        assertDoesNotThrow(() -> memoryBad.put("x", Map.of("n", 1)));
        assertNull(memoryBad.redisAvailable);

        var redisBad = new AggregateCache(redis, broken, "redis", 15);
        assertDoesNotThrow(() -> redisBad.put("x", Map.of("n", 1)));
        assertEquals(Boolean.FALSE, redisBad.redisAvailable);
    }

    // ------------------------------------------------ FileRateLimiter 窗口键与本地窗口重置

    @Test
    void rateLimiterRedisKeyContainsCurrentMinuteWindow() {
        var redis = mock(RedisTool.class);
        when(redis.incrementWindow(anyString(), any(Duration.class))).thenReturn(1L);
        var limiter = new FileRateLimiter(redis, 5);
        long before = System.currentTimeMillis() / 60_000;
        limiter.check("owner", "upload");
        long after = System.currentTimeMillis() / 60_000;
        var key = ArgumentCaptor.forClass(String.class);
        verify(redis).incrementWindow(key.capture(), eq(Duration.ofSeconds(65)));
        String actual = key.getValue();
        assertTrue(actual.equals("file:rate:upload:owner:" + before) || actual.equals("file:rate:upload:owner:" + after),
            "unexpected rate-limit key: " + actual);
    }

    @Test
    @SuppressWarnings("unchecked")
    void rateLimiterLocalFallbackResetsWhenMinuteWindowChanges() throws Exception {
        var redis = mock(RedisTool.class);
        when(redis.incrementWindow(anyString(), any(Duration.class))).thenReturn((Long) null);
        var limiter = new FileRateLimiter(redis, 2);
        long currentWindow = System.currentTimeMillis() / 60_000;
        Field windowField = FileRateLimiter.class.getDeclaredField("localWindow");
        windowField.setAccessible(true);
        windowField.setLong(limiter, currentWindow - 1);
        Field localField = FileRateLimiter.class.getDeclaredField("local");
        localField.setAccessible(true);
        Map<String, Long> local = (Map<String, Long>) localField.get(limiter);
        local.put("upload:owner", 99L); // stale count from the previous minute window
        assertDoesNotThrow(() -> limiter.check("owner", "upload"));
        assertDoesNotThrow(() -> limiter.check("owner", "upload"));
        var error = assertThrows(ApiException.class, () -> limiter.check("owner", "upload"));
        assertEquals(429, error.status);
        assertEquals(3L, local.get("upload:owner"));
    }

    // ------------------------------------------------ RedisTool setJson 真实写缓存

    @Test
    @SuppressWarnings("unchecked")
    void redisToolWritesJsonValueWithTtl() {
        var json = mock(RedisTemplate.class);
        var strings = mock(StringRedisTemplate.class);
        ValueOperations<String, Object> ops = mock(ValueOperations.class);
        when(json.opsForValue()).thenReturn(ops);
        var tool = new RedisTool(json, strings);
        tool.setJson("k", "v", Duration.ofSeconds(7));
        verify(ops).set("k", "v", Duration.ofSeconds(7));
    }
}
