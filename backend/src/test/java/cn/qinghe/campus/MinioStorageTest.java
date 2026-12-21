package cn.qinghe.campus;

import cn.qinghe.campus.api.ApiException;
import cn.qinghe.campus.storage.MinioStorage;
import java.io.ByteArrayInputStream;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

/** Day6 补测：MinIO 未启用时的安全降级与启用时的配置校验。 */
class MinioStorageTest {
    @Test
    void disabledStorageDegradesSafely() {
        var storage = new MinioStorage(false, "", "", "", "campus-files-test", false);
        assertFalse(storage.enabled());
        assertFalse(storage.reachable());
        assertEquals(503, assertThrows(ApiException.class,
            () -> storage.put("k", new ByteArrayInputStream(new byte[0]), 0, "text/plain")).status);
        assertEquals(503, assertThrows(ApiException.class, () -> storage.read("k", 3)).status);
        assertEquals(503, assertThrows(ApiException.class, () -> storage.presignedUrl("k", 300)).status);
    }

    @Test
    void enabledStorageRequiresEndpointAndCredentials() {
        assertThrows(IllegalArgumentException.class, () -> new MinioStorage(true, " ", "a", "b", "bucket", false));
        assertThrows(IllegalArgumentException.class, () -> new MinioStorage(true, "http://127.0.0.1:1", " ", "b", "bucket", false));
        assertThrows(IllegalArgumentException.class, () -> new MinioStorage(true, "http://127.0.0.1:1", "a", " ", "bucket", false));
    }
}
