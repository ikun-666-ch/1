package cn.qinghe.campus.cache;

import cn.qinghe.campus.storage.FileMapper;
import cn.qinghe.campus.storage.StoredFile;
import java.time.Duration;
import java.util.Arrays;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.locks.ReentrantLock;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Hot metadata cache for the file module.
 *
 * <p>Uses cache-aside reads with a short negative entry (anti-penetration), jittered TTL
 * (anti-avalanche) and a per-key single-flight lock (anti-breakdown). Cache misses always fall
 * back to MySQL; ownership is verified against the database key, never from cached permissions.
 */
@Component
public class FileMetaCache {
    /** Cached payload. A missing marker is stored briefly to absorb repeated 404 lookups. */
    public record Entry(StoredFile file, boolean missing) {
        public static Entry found(StoredFile file) { return new Entry(file, false); }
        public static Entry absent() { return new Entry(null, true); }
    }

    private final FileMapper files;
    private final RedisTool redis;
    private final int ttlSeconds;
    private final ReentrantLock[] locks = new ReentrantLock[64];

    public FileMetaCache(FileMapper files, RedisTool redis,
                         @Value("${app.files.cache-ttl-seconds:60}") int ttlSeconds) {
        if (ttlSeconds < 1 || ttlSeconds > 300) throw new IllegalArgumentException("File cache TTL must be 1–300 seconds");
        this.files = files;
        this.redis = redis;
        this.ttlSeconds = ttlSeconds;
        Arrays.setAll(locks, index -> new ReentrantLock());
    }

    private static String key(String owner, String id) {
        return "file:meta:" + owner + ":" + id;
    }

    /** Returns null when the file does not exist or belongs to another owner. */
    public StoredFile load(String owner, String id) {
        var key = key(owner, id);
        var cached = redis.getJson(key, Entry.class);
        if (cached != null) return verifyHit(owner, id, key, cached);

        var lock = locks[Math.floorMod(key.hashCode(), locks.length)];
        lock.lock();
        try {
            cached = redis.getJson(key, Entry.class);
            if (cached != null) return verifyHit(owner, id, key, cached);

            var file = files.owned(owner, id);
            var jitter = ThreadLocalRandom.current().nextInt(Math.max(1, ttlSeconds / 4));
            if (file == null) {
                redis.setJson(key, Entry.absent(), Duration.ofSeconds(Math.max(5, ttlSeconds / 6 + jitter)));
            } else {
                redis.setJson(key, Entry.found(file), Duration.ofSeconds(ttlSeconds + jitter));
            }
            return file;
        } finally {
            lock.unlock();
        }
    }

    private StoredFile verifyHit(String owner, String id, String key, Entry cached) {
        if (cached.missing()) return null;
        if (files.existsOwned(owner, id)) return cached.file();
        redis.invalidate(key);
        return null;
    }

    public void invalidate(String owner, String id) {
        redis.invalidate(key(owner, id));
    }
}
