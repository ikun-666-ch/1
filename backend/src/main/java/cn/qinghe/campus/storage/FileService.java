package cn.qinghe.campus.storage;

import cn.qinghe.campus.api.ApiException;
import cn.qinghe.campus.api.Security;
import java.io.IOException;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

@Service
public class FileService {
    private static final int MAX_BYTES = 1_048_576;
    private final FileMapper files;
    private final MinioStorage storage;

    public FileService(FileMapper files, MinioStorage storage) {
        this.files = files;
        this.storage = storage;
    }

    public StoredFile upload(String owner, MultipartFile upload) {
        if (upload.isEmpty() || upload.getSize() > MAX_BYTES) {
            throw new ApiException(422, "请选择 1 MiB 以内的非空文件");
        }
        var name = upload.getOriginalFilename();
        if (name == null || name.isBlank() || name.length() > 120 || name.indexOf('/') >= 0
            || name.indexOf('\\') >= 0 || name.codePoints().anyMatch(Character::isISOControl)) {
            throw new ApiException(422, "文件名格式无效");
        }
        var id = Security.id();
        var metadata = new StoredFile(id, "uploads/" + id, name, (int) upload.getSize(), Security.now());
        try (var input = upload.getInputStream()) {
            storage.put(metadata.objectKey(), input, metadata.sizeBytes());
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

    public StoredFile owned(String owner, String id) {
        if (!id.matches("[0-9a-f]{32}")) throw new ApiException(404, "文件不存在");
        var file = files.owned(owner, id);
        if (file == null) throw new ApiException(404, "文件不存在");
        return file;
    }

    public byte[] read(StoredFile file) {
        return storage.read(file.objectKey(), file.sizeBytes());
    }
}
