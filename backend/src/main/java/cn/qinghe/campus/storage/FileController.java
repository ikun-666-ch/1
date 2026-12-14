package cn.qinghe.campus.storage;

import cn.qinghe.campus.api.ApiResult;
import cn.qinghe.campus.api.Security;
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
public class FileController {
    private final FileService files;
    public FileController(FileService files) { this.files = files; }

    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    public ApiResult<Map<String, Object>> upload(HttpServletRequest request, @RequestParam MultipartFile file) {
        return ApiResult.of(metadata(files.upload(Security.principal(request).id(), file)));
    }

    @GetMapping("/{id}")
    public ApiResult<Map<String, Object>> metadata(HttpServletRequest request, @PathVariable String id) {
        return ApiResult.of(metadata(files.owned(Security.principal(request).id(), id)));
    }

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

    private static Map<String, Object> metadata(StoredFile file) {
        return Map.of("id", file.id(), "name", file.displayName(),
            "size_bytes", file.sizeBytes(), "created_at", file.createdAt());
    }
}
