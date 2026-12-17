package cn.qinghe.campus.storage;

import cn.qinghe.campus.api.ApiException;
import io.minio.BucketExistsArgs;
import io.minio.GetObjectArgs;
import io.minio.GetPresignedObjectUrlArgs;
import io.minio.MakeBucketArgs;
import io.minio.MinioClient;
import io.minio.PutObjectArgs;
import io.minio.RemoveObjectArgs;
import io.minio.http.Method;
import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.io.InputStream;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class MinioStorage {
    private final MinioClient client;
    private final String bucket;

    public MinioStorage(@Value("${app.files.enabled:false}") boolean enabled,
                        @Value("${app.files.endpoint:}") String endpoint,
                        @Value("${app.files.access-key:}") String accessKey,
                        @Value("${app.files.secret-key:}") String secretKey,
                        @Value("${app.files.bucket:campus-files}") String bucket,
                        @Value("${app.files.create-bucket:false}") boolean createBucket) {
        this.bucket = bucket;
        if (!enabled) {
            client = null;
            return;
        }
        if (endpoint.isBlank() || accessKey.isBlank() || secretKey.isBlank()) {
            throw new IllegalArgumentException("MinIO 已启用，需配置端点和访问凭据");
        }
        client = MinioClient.builder().endpoint(endpoint).credentials(accessKey, secretKey).build();
        client.setTimeout(3000, 5000, 5000);
        try {
            if (!bucketExists() && createBucket) {
                try {
                    client.makeBucket(MakeBucketArgs.builder().bucket(bucket).build());
                } catch (io.minio.errors.ErrorResponseException error) {
                    if (!"BucketAlreadyOwnedByYou".equals(error.errorResponse().code())) {
                        throw error;
                    }
                }
            }
            if (!bucketExists()) {
                throw new IllegalStateException("MinIO 目标桶不存在，请先创建专用私有桶");
            }
        } catch (Exception error) {
            throw new IllegalStateException("MinIO 初始化失败，请核对端点、权限及桶配置", error);
        }
    }

    private boolean bucketExists() throws Exception {
        return client.bucketExists(BucketExistsArgs.builder().bucket(bucket).build());
    }

    public boolean enabled() {
        return client != null;
    }

    public boolean reachable() {
        if (!enabled()) return false;
        try {
            return bucketExists();
        } catch (Exception error) {
            return false;
        }
    }

    private void requireEnabled() {
        if (!enabled()) throw new ApiException(503, "文件存储未启用");
    }

    public void put(String key, InputStream stream, long size) {
        put(key, stream, size, "application/octet-stream");
    }

    public void put(String key, InputStream stream, long size, String contentType) {
        requireEnabled();
        try {
            client.putObject(PutObjectArgs.builder().bucket(bucket).object(key)
                .contentType(contentType == null || contentType.isBlank() ? "application/octet-stream" : contentType)
                .stream(stream, size, -1).build());
        } catch (Exception error) {
            throw new ApiException(503, "文件暂时无法保存");
        }
    }

    /** Short-lived presigned GET URL for browser preview of a private object. */
    public String presignedUrl(String key, int seconds) {
        requireEnabled();
        if (seconds < 30 || seconds > 900) throw new ApiException(422, "预览链接有效期须为 30–900 秒");
        try {
            return client.getPresignedObjectUrl(GetPresignedObjectUrlArgs.builder()
                .method(Method.GET).bucket(bucket).object(key).expiry(seconds).build());
        } catch (Exception error) {
            throw new ApiException(503, "预览链接暂时无法生成");
        }
    }

    public byte[] read(String key, int size) {
        requireEnabled();
        try (var stream = client.getObject(GetObjectArgs.builder().bucket(bucket).object(key).build())) {
            var bytes = stream.readNBytes(size + 1);
            if (bytes.length != size) throw new IOException("文件长度不一致");
            return bytes;
        } catch (Exception error) {
            throw new ApiException(503, "文件暂时无法读取");
        }
    }

    public void remove(String key) throws Exception {
        client.removeObject(RemoveObjectArgs.builder().bucket(bucket).object(key).build());
    }

    @PreDestroy
    void close() throws Exception {
        if (client != null) client.close();
    }
}
