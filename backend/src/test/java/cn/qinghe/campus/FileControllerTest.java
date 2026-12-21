package cn.qinghe.campus;

import cn.qinghe.campus.api.ApiException;
import cn.qinghe.campus.api.Security;
import cn.qinghe.campus.storage.FileController;
import cn.qinghe.campus.storage.FileService;
import cn.qinghe.campus.storage.StoredFile;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockMultipartFile;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

/**
 * Day6 补测：FileController 各端点的返回封装、响应头与异常透传（不启动 Spring 容器）。
 */
class FileControllerTest {
    private static final String ID = "0123456789abcdef0123456789abcdef";
    private static final StoredFile FILE =
        new StoredFile(ID, "uploads/" + ID, "a.txt", 3, 100.0, "text/plain", "attachment");

    private static MockHttpServletRequest request() {
        var request = new MockHttpServletRequest();
        request.setAttribute("principal", new Security.Principal("user-1", "user", "测试用户"));
        return request;
    }

    @Test
    void uploadWrapsMetadataInApiResult() {
        var service = mock(FileService.class);
        var controller = new FileController(service);
        var upload = new MockMultipartFile("file", "a.txt", "text/plain", "abc".getBytes(StandardCharsets.UTF_8));
        when(service.upload("user-1", upload, "attachment")).thenReturn(FILE);

        var body = controller.upload(request(), upload, "attachment");

        assertNotNull(body);
        var data = body.data();
        assertEquals(ID, data.get("id"));
        assertEquals("a.txt", data.get("name"));
        assertEquals(3, data.get("size_bytes"));
        assertEquals("text/plain", data.get("content_type"));
        assertEquals("attachment", data.get("category"));
        assertEquals(100.0, data.get("created_at"));
        verify(service).upload("user-1", upload, "attachment");
    }

    @Test
    void uploadPropagatesServiceValidationError() {
        var service = mock(FileService.class);
        var controller = new FileController(service);
        var upload = new MockMultipartFile("file", "a.exe", "application/octet-stream", new byte[] {1});
        when(service.upload("user-1", upload, null)).thenThrow(new ApiException(422, "不支持的文件类型"));

        var error = assertThrows(ApiException.class, () -> controller.upload(request(), upload, null));

        assertEquals(422, error.status);
    }

    @Test
    void listReturnsPageEnvelopeWithItems() {
        var service = mock(FileService.class);
        var controller = new FileController(service);
        when(service.list("user-1", "attachment", 20, 0))
            .thenReturn(new FileService.FilePage(List.of(FILE), 1L, 20, 0));

        var data = controller.list(request(), "attachment", 20, 0).data();

        assertEquals(1, ((List<?>) data.get("items")).size());
        assertEquals(1L, data.get("total"));
        assertEquals(20, data.get("limit"));
        assertEquals(0, data.get("offset"));
        @SuppressWarnings("unchecked")
        var item = (Map<String, Object>) ((List<?>) data.get("items")).getFirst();
        assertEquals(ID, item.get("id"));
        assertEquals("text/plain", item.get("content_type"));
    }

    @Test
    void metadataAndPreviewUrlReturnFileAndSignedLink() {
        var service = mock(FileService.class);
        var controller = new FileController(service);
        when(service.owned("user-1", ID)).thenReturn(FILE);
        when(service.share("user-1", ID, 300)).thenReturn("https://example.test/signed");

        var meta = controller.metadata(request(), ID).data();
        assertEquals(ID, meta.get("id"));
        assertEquals("attachment", meta.get("category"));

        var preview = controller.previewUrl(request(), ID, 300).data();
        assertEquals("https://example.test/signed", preview.get("url"));
        assertEquals(300, preview.get("expires_in"));
    }

    @Test
    void downloadSetsAttachmentAndSecurityHeaders() {
        var service = mock(FileService.class);
        var controller = new FileController(service);
        when(service.owned("user-1", ID)).thenReturn(FILE);
        when(service.read(FILE)).thenReturn("abc".getBytes(StandardCharsets.UTF_8));

        var response = controller.download(request(), ID);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertArrayEquals("abc".getBytes(StandardCharsets.UTF_8), response.getBody());
        assertEquals("application/octet-stream", response.getHeaders().getContentType().toString());
        var disposition = response.getHeaders().getFirst("Content-Disposition");
        assertNotNull(disposition);
        assertTrue(disposition.startsWith("attachment;"), disposition);
        assertEquals("nosniff", response.getHeaders().getFirst("X-Content-Type-Options"));
        assertEquals("private, no-store", response.getHeaders().getFirst("Cache-Control"));
    }

    @Test
    void deleteReturnsNoContentAndMissingFileIs404() {
        var service = mock(FileService.class);
        var controller = new FileController(service);
        doThrow(new ApiException(404, "文件不存在")).when(service).delete("user-1", "bad");

        var response = controller.delete(request(), ID);
        assertEquals(HttpStatus.NO_CONTENT, response.getStatusCode());
        verify(service).delete("user-1", ID);

        var error = assertThrows(ApiException.class, () -> controller.delete(request(), "bad"));
        assertEquals(404, error.status);
    }
}
