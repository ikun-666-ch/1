package cn.qinghe.campus;

import cn.qinghe.campus.api.ApiException;
import cn.qinghe.campus.cache.FileMetaCache;
import cn.qinghe.campus.cache.FileRateLimiter;
import cn.qinghe.campus.cache.RedisTool;
import cn.qinghe.campus.storage.*;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.serializer.GenericJackson2JsonRedisSerializer;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.data.redis.core.RedisTemplate;
import org.springframework.data.redis.core.StringRedisTemplate;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** Offline unit tests: no MySQL, Redis or MinIO process is required. */
class FileModuleUnitTest {
    private static final String ID = "0123456789abcdef0123456789abcdef";

    private static RedisTool memoryRedis() {
        var map = new ConcurrentHashMap<String, Object>();
        var redis = mock(RedisTool.class);
        when(redis.getJson(anyString(), eq(FileMetaCache.Entry.class)))
            .thenAnswer(call -> map.get(call.getArgument(0, String.class)));
        doAnswer(call -> {
            map.put(call.getArgument(0, String.class), call.getArgument(1));
            return null;
        }).when(redis).setJson(anyString(), any(), any(Duration.class));
        when(redis.invalidate(any(String[].class))).thenAnswer(call -> {
            for (var key : (String[]) call.getRawArguments()[0]) map.remove(key);
            return 1L;
        });
        return redis;
    }

    @Test
    void uploadPolicyRejectsUnsafeAndUnknownFileTypes() {
        assertEquals("png", FilePolicy.extension("photo.PNG"));
        assertEquals("txt", FilePolicy.extension("notes.txt"));
        assertThrows(ApiException.class, () -> FilePolicy.extension("../../etc/passwd"));
        assertThrows(ApiException.class, () -> FilePolicy.extension("payload.jsp"));
        assertThrows(ApiException.class, () -> FilePolicy.extension("payload.exe"));
        assertThrows(ApiException.class, () -> FilePolicy.extension("no-extension"));
        assertEquals("avatar", FilePolicy.category(" AVATAR ", "attachment"));
        assertEquals("attachment", FilePolicy.category(null, "attachment"));
        assertThrows(ApiException.class, () -> FilePolicy.category("admin-only", "attachment"));
        assertEquals("image/png", FilePolicy.contentType("png"));
    }

    @Test
    void uploadStoresContentTypeAndCategory() throws Exception {
        var mapper = mock(FileMapper.class);
        var storage = mock(MinioStorage.class);
        var cache = mock(FileMetaCache.class);
        var limiter = mock(FileRateLimiter.class);
        var service = new FileService(mapper, storage, cache, limiter, 1_048_576);
        var file = new MockMultipartFile("file", "avatar.png", "image/png",
            "image bytes".getBytes(StandardCharsets.UTF_8));

        var saved = service.upload("owner-1", file, "avatar");

        assertEquals("avatar", saved.category());
        assertEquals("image/png", saved.contentType());
        verify(storage).put(eq(saved.objectKey()), any(), eq(11L), eq("image/png"));
        verify(mapper).insert(eq("owner-1"), eq(saved));
        verify(limiter).check("owner-1", "upload");
        verifyNoInteractions(cache);

        var oversized = new MockMultipartFile("file", "big.png", "image/png", new byte[1_048_577]);
        assertThrows(ApiException.class, () -> service.upload("owner-1", oversized, "avatar"));
        var wrongType = new MockMultipartFile("file", "avatar.gif", "image/gif", new byte[] {1});
        assertThrows(ApiException.class, () -> service.upload("owner-1", wrongType, "avatar"));
    }

    @Test
    void cacheAsideLoadsOnceAndStoresMissingMarker() {
        var mapper = mock(FileMapper.class);
        var file = new StoredFile(ID, "uploads/" + ID, "a.png", 3, 1.0, "image/png", "avatar");
        when(mapper.owned("owner-1", ID)).thenReturn(file, (StoredFile) null);
        when(mapper.existsOwned("owner-1", ID)).thenReturn(true);
        var cache = new FileMetaCache(mapper, memoryRedis(), 60);

        assertEquals(file, cache.load("owner-1", ID));
        assertEquals(file, cache.load("owner-1", ID));
        verify(mapper, times(1)).owned("owner-1", ID);

        var empty = new FileMetaCache(mapper, memoryRedis(), 60);
        assertNull(empty.load("owner-1", "f".repeat(32)));
        assertNull(empty.load("owner-1", "f".repeat(32)));
    }

    @Test
    void cachedFileIsGoneWhenConcurrentDeleteCannotInvalidateRedis() {
        var mapper = mock(FileMapper.class);
        var file = new StoredFile(ID, "uploads/" + ID, "a.txt", 3, 1.0, "text/plain", "attachment");
        when(mapper.owned("owner-1", ID)).thenReturn(file);
        var redis = memoryRedis();
        var cache = new FileMetaCache(mapper, redis, 60);
        assertEquals(file, cache.load("owner-1", ID));
        when(mapper.owned("owner-1", ID)).thenReturn(null);
        // Another server deleted the row while its Redis connection was unavailable.
        assertNull(cache.load("owner-1", ID));
    }

    @Test
    void fallbackRateLimitCountsConcurrentRequestsExactly() throws Exception {
        var redis = mock(RedisTool.class);
        when(redis.incrementWindow(anyString(), any(Duration.class))).thenReturn((Long) null);
        var limiter = new FileRateLimiter(redis, 20);
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(24)) {
            var start = new java.util.concurrent.CountDownLatch(1);
            var accepted = new java.util.concurrent.atomic.AtomicInteger();
            var requests = new java.util.ArrayList<java.util.concurrent.Future<?>>();
            for (int i = 0; i < 200; i++) {
                requests.add(pool.submit(() -> {
                    start.await();
                    try {
                        limiter.check("same-owner", "upload");
                        accepted.incrementAndGet();
                    } catch (ApiException e) {
                        assertEquals(429, e.status);
                    }
                    return null;
                }));
            }
            start.countDown();
            for (var request : requests) request.get();
            assertEquals(20, accepted.get());
        }
    }

    @Test
    void cacheSerializationRoundTripPreservesRecordType() {
        var serializer = new GenericJackson2JsonRedisSerializer();
        var entry = FileMetaCache.Entry.found(
            new StoredFile(ID, "uploads/" + ID, "a.pdf", 4, 2.0, "application/pdf", "certificate"));
        var bytes = serializer.serialize(entry);
        var restored = serializer.deserialize(bytes);
        assertInstanceOf(FileMetaCache.Entry.class, restored);
        assertEquals(entry.file().category(), ((FileMetaCache.Entry) restored).file().category());
        assertEquals(entry.file().contentType(), ((FileMetaCache.Entry) restored).file().contentType());
    }

    @Test
    void rateLimiterBlocksAfterLimitAndFallsBackToLocalCounter() {
        var redis = mock(RedisTool.class);
        when(redis.incrementWindow(anyString(), any(Duration.class))).thenReturn(1L, 2L, null, null, null, null);
        var limiter = new FileRateLimiter(redis, 2);
        assertDoesNotThrow(() -> limiter.check("owner-1", "upload"));
        assertDoesNotThrow(() -> limiter.check("owner-1", "upload"));
        // Redis goes down: the third and fourth attempts use the local counter and still pass.
        assertDoesNotThrow(() -> limiter.check("owner-1", "upload"));
        assertDoesNotThrow(() -> limiter.check("owner-1", "upload"));
        assertThrows(ApiException.class, () -> limiter.check("owner-1", "upload"));
        assertDoesNotThrow(() -> limiter.check("owner-2", "upload"));
        assertThrows(ApiException.class, () -> limiter.check("owner-1", "upload"));
    }

    @Test
    void deleteIsOwnerScopedAndInvalidatesCache() throws Exception {
        var mapper = mock(FileMapper.class);
        var storage = mock(MinioStorage.class);
        var cache = mock(FileMetaCache.class);
        var service = new FileService(mapper, storage, cache, mock(FileRateLimiter.class), 1_048_576);
        var file = new StoredFile(ID, "uploads/" + ID, "a.txt", 3, 1.0, "text/plain", "attachment");
        when(cache.load("owner-1", ID)).thenReturn(file);
        when(mapper.deleteOwned("owner-1", ID)).thenReturn(1);

        service.delete("owner-1", ID);

        verify(mapper).deleteOwned("owner-1", ID);
        verify(cache).invalidate("owner-1", ID);
        verify(storage).remove(file.objectKey());
        assertThrows(ApiException.class, () -> service.owned("owner-1", "bad-id"));
    }

    @Test
    void sessionFallbackRedisWrapperDegradesOnErrors() {
        var json = mock(RedisTemplate.class);
        var strings = mock(StringRedisTemplate.class);
        when(json.opsForValue()).thenThrow(new RuntimeException("redis down"));
        when(json.delete(anyList())).thenThrow(new RuntimeException("redis down"));
        when(strings.execute(any(org.springframework.data.redis.core.script.RedisScript.class), anyList(), anyString()))
            .thenThrow(new RuntimeException("redis down"));
        var tool = new RedisTool(json, strings);
        assertNull(tool.getJson("key", String.class));
        assertNull(tool.incrementWindow("key", Duration.ofSeconds(60)));
        assertDoesNotThrow(() -> tool.setJson("key", "value", Duration.ofSeconds(60)));
        assertNull(tool.invalidate("key"));
    }

    @Test
    void listValidatesPaginationAndCategory() {
        var service = new FileService(mock(FileMapper.class), mock(MinioStorage.class), mock(FileMetaCache.class),
            mock(FileRateLimiter.class), 1_048_576);
        assertThrows(ApiException.class, () -> service.list("owner-1", "attachment", 0, 0));
        assertThrows(ApiException.class, () -> service.list("owner-1", "attachment", 20, -1));
        assertThrows(ApiException.class, () -> service.list("owner-1", "unknown", 20, 0));
        assertDoesNotThrow(() -> service.list("owner-1", "avatar", 20, 0));
    }
}
