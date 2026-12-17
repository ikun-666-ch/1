package cn.qinghe.campus.storage;

import cn.qinghe.campus.api.ApiException;
import cn.qinghe.campus.api.Security;
import cn.qinghe.campus.cache.FileMetaCache;
import cn.qinghe.campus.cache.FileRateLimiter;
import java.io.IOException;
import java.util.List;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

@Service
public class FileService {
    private static final int DEFAULT_MAX_BYTES = 1_048_576;
    private final FileMapper files;
    private final MinioStorage storage;
    private final FileMetaCache cache;
    private final FileRateLimiter limiter;
    private final int maxBytes;

    public FileService(FileMapper files, MinioStorage storage, FileMetaCache cache, FileRateLimiter limiter,
                       @Value("${app.files.max-bytes:1048576}") int maxBytes) {
        if (maxBytes < 1 || maxBytes > 10 * 1024 * 1024) throw new IllegalArgumentException("File size limit must be 1 B – 10 MiB");
        this.files = files;
        this.storage = storage;
        this.cache = cache;
        this.limiter = limiter;
        this.maxBytes = maxBytes;
    }

    public StoredFile upload(String owner, MultipartFile upload) {
        return upload(owner, upload, "attachment");
    }

    public StoredFile upload(String owner, MultipartFile upload, String requestedCategory) {
        limiter.check(owner, "upload");
        if (upload == null || upload.isEmpty() || upload.getSize() > maxBytes || upload.getSize() < 1) {
            throw new ApiException(422, "请选择 " + (maxBytes / 1024 / 1024) + " MiB 以内的非空文件");
        }
        var extension = FilePolicy.extension(upload.getOriginalFilename());
        var category = FilePolicy.category(requestedCategory, "attachment");
        if ("avatar".equals(category) && !FilePolicy.IMAGE_EXTENSIONS.contains(extension)) {
            throw new ApiException(422, "头像仅支持 png、jpg、jpeg、webp 格式");
        }
        var id = Security.id();
        var metadata = new StoredFile(id, "uploads/" + id, upload.getOriginalFilename(),
            (int) upload.getSize(), Security.now(), FilePolicy.contentType(extension), category);
        try (var input = upload.getInputStream()) {
            storage.put(metadata.objectKey(), input, metadata.sizeBytes(), metadata.contentType());
        } catch (IOException error) {
            throw new ApiException(422, "无法读取上传文件");
        }
        try {
            files.insert(owner, metadata);
        } catch (RuntimeException error) {
            try {
                storage.remove(metadata.objectKey());
            } catch (Exception cleanupFailure) {
                LoggerFactory.getLogger(FileService.class).warn("文件写入失败后的对象清理未完成，记录编号 {}", id);
            }
            throw error;
        }
        return metadata;
    }

    /** Owner-only lookup, served from the hot-cache with a database fallback. */
    public StoredFile owned(String owner, String id) {
        if (!id.matches("[0-9a-f]{32}")) throw new ApiException(404, "文件不存在");
        var file = cache.load(owner, id);
        if (file == null) throw new ApiException(404, "文件不存在");
        return file;
    }

    public byte[] read(StoredFile file) {
        return storage.read(file.objectKey(), file.sizeBytes());
    }

    public record FilePage(List<StoredFile> items, long total, int limit, int offset) {}

    public FilePage list(String owner, String category, int limit, int offset) {
        var normalized = category == null || category.isBlank() ? null : FilePolicy.category(category, null);
        if (limit < 1 || limit > 50) throw new ApiException(422, "每页条数须为 1–50");
        if (offset < 0) throw new ApiException(422, "分页起点不能为负数");
        return new FilePage(files.pageOwned(owner, normalized, limit, offset),
            files.countOwned(owner, normalized), limit, offset);
    }

    public void delete(String owner, String id) {
        var file = owned(owner, id);
        if (files.deleteOwned(owner, id) != 1) throw new ApiException(404, "文件不存在");
        cache.invalidate(owner, id);
        try {
            storage.remove(file.objectKey());
        } catch (Exception error) {
            LoggerFactory.getLogger(FileService.class).warn("数据库记录已删除，但对象删除失败：{}", file.objectKey());
        }
    }

    /** Generates a short-lived URL so a guest can preview one explicitly shared private object. */
    public String share(String owner, String id, int seconds) {
        limiter.check(owner, "share");
        return storage.presignedUrl(owned(owner, id).objectKey(), seconds);
    }
}
