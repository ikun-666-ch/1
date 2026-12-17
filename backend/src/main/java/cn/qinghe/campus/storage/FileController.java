package cn.qinghe.campus.storage;

import cn.qinghe.campus.api.ApiResult;
import cn.qinghe.campus.api.Security;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/files")
@Tag(name = "文件管理", description = "私有桶文件：上传、列表、元数据、预览、下载、删除")
public class FileController {
    private final FileService files;
    public FileController(FileService files) { this.files = files; }

    @Operation(summary = "上传文件", description = "category 可选：avatar/attachment/delivery_photo/certificate")
    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResult<Map<String, Object>> upload(HttpServletRequest request, @RequestParam MultipartFile file,
                                                   @RequestParam(required = false) String category) {
        return ApiResult.of(metadata(files.upload(Security.principal(request).id(), file, category)));
    }

    @Operation(summary = "分页列出本人文件")
    @GetMapping
    public ApiResult<Map<String, Object>> list(HttpServletRequest request,
                                                @RequestParam(required = false) String category,
                                                @RequestParam(defaultValue = "20") int limit,
                                                @RequestParam(defaultValue = "0") int offset) {
        var page = files.list(Security.principal(request).id(), category, limit, offset);
        return ApiResult.of(Map.of("items", page.items().stream().map(FileController::metadata).toList(),
            "total", page.total(), "limit", page.limit(), "offset", page.offset()));
    }

    @Operation(summary = "查询本人文件元数据")
    @GetMapping("/{id}")
    public ApiResult<Map<String, Object>> metadata(HttpServletRequest request, @PathVariable String id) {
        return ApiResult.of(metadata(files.owned(Security.principal(request).id(), id)));
    }

    @Operation(summary = "生成短期预览链接（30–900 秒）")
    @GetMapping("/{id}/preview-url")
    public ApiResult<Map<String, Object>> previewUrl(HttpServletRequest request, @PathVariable String id,
                                                       @RequestParam(defaultValue = "300") int seconds) {
        return ApiResult.of(Map.of("url", files.share(Security.principal(request).id(), id, seconds),
            "expires_in", seconds));
    }

    @Operation(summary = "下载文件（仅本人）")
    @GetMapping("/{id}/download")
    public ResponseEntity<byte[]> download(HttpServletRequest request, @PathVariable String id) {
        var file = files.owned(Security.principal(request).id(), id);
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_OCTET_STREAM)
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                .filename(file.displayName(), StandardCharsets.UTF_8).build().toString())
            .header("X-Content-Type-Options", "nosniff")
            .header(HttpHeaders.CACHE_CONTROL, "private, no-store")
            .body(files.read(file));
    }

    @Operation(summary = "删除本人文件")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(HttpServletRequest request, @PathVariable String id) {
        files.delete(Security.principal(request).id(), id);
        return ResponseEntity.noContent().build();
    }

    private static Map<String, Object> metadata(StoredFile file) {
        return Map.of("id", file.id(), "name", file.displayName(), "size_bytes", file.sizeBytes(),
            "created_at", file.createdAt(), "content_type", file.contentType(), "category", file.category());
    }
}
