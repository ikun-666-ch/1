package cn.qinghe.campus;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
    "app.dataset=example", "app.allow-example-data=true", "app.mock-login-enabled=true",
    "app.admin-bootstrap-code=file-storage-test-admin", "app.files.enabled=true",
    "app.files.create-bucket=true", "app.cors.allowed-origins=https://preview.example"
})
@EnabledIfEnvironmentVariable(named = "MYSQL_TEST_URL", matches = ".+")
@EnabledIfEnvironmentVariable(named = "MINIO_TEST_ENDPOINT", matches = ".+")
class FileStorageMysqlTest {
    @DynamicPropertySource static void config(DynamicPropertyRegistry p) {
        p.add("spring.datasource.url", () -> System.getenv("MYSQL_TEST_URL"));
        p.add("spring.datasource.username", () -> System.getenv("MYSQL_TEST_USER"));
        p.add("spring.datasource.password", () -> System.getenv("MYSQL_TEST_PASSWORD"));
        p.add("spring.data.redis.url", () -> System.getenv("REDIS_TEST_URL"));
        p.add("app.cache-backend", () -> "redis");
        p.add("app.files.endpoint", () -> System.getenv("MINIO_TEST_ENDPOINT"));
        p.add("app.files.access-key", () -> System.getenv("MINIO_TEST_ACCESS_KEY"));
        p.add("app.files.secret-key", () -> System.getenv("MINIO_TEST_SECRET_KEY"));
        p.add("app.files.bucket", () -> "campus-files-test");
    }

    @LocalServerPort int port;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate db;
    private final HttpClient http = HttpClient.newHttpClient();
    private String uploadedId;

    @AfterEach void removeFileFixture() {
        if (uploadedId != null) db.update("DELETE FROM stored_files WHERE id=?", uploadedId);
    }

    private HttpRequest.Builder request(String path, String token) {
        var builder = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + path));
        return token == null ? builder : builder.header("Authorization", "Bearer " + token);
    }

    private HttpResponse<byte[]> send(HttpRequest.Builder request, int expected) throws Exception {
        var response = http.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
        assertEquals(expected, response.statusCode(), () -> new String(response.body(), StandardCharsets.UTF_8));
        return response;
    }

    private JsonNode result(HttpRequest.Builder request, int expected) throws Exception {
        return json.readTree(send(request, expected).body());
    }

    private String login(String code) throws Exception {
        return result(request("/api/auth/mock-login", null).header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(java.util.Map.of("code", code)))), 200)
            .path("access_token").asText();
    }

    @Test void privateUploadDownloadAndObjectStorageReadiness() throws Exception {
        var admin = login("file-storage-test-admin");
        var owner = login("file-storage-test-owner");
        var other = login("file-storage-test-other");
        var status = result(request("/api/admin/platform/status", admin), 200).path("data");
        assertEquals("up", status.path("redis").asText());
        assertEquals("up", status.path("minio").asText());
        send(request("/api/admin/platform/status", other), 403);
        var payload = "--test\r\nContent-Disposition: form-data; name=\"file\"; filename=\"example.txt\"\r\n"
            + "Content-Type: text/plain\r\n\r\ncampus test\r\n--test--\r\n";
        var data = result(request("/api/files", owner).header("Content-Type", "multipart/form-data; boundary=test")
            .POST(HttpRequest.BodyPublishers.ofString(payload)), 201).path("data");
        var id = data.path("id").asText();
        uploadedId = id;
        assertEquals("example.txt", data.path("name").asText());
        assertFalse(data.has("object_key"));
        assertEquals(1, db.queryForObject("SELECT COUNT(*) FROM stored_files WHERE id=?", Integer.class, id));
        send(request("/api/files/" + id, null), 401);
        send(request("/api/files/" + id + "/download", other), 404);
        assertEquals("example.txt", result(request("/api/files/" + id, owner), 200).path("data").path("name").asText());
        var download = send(request("/api/files/" + id + "/download", owner), 200);
        assertArrayEquals("campus test".getBytes(StandardCharsets.UTF_8), download.body());
        assertTrue(download.headers().firstValue("Content-Disposition").orElse("").startsWith("attachment"));
    }

    @Test void categorizedUploadListPreviewUrlAndOwnerScopedDelete() throws Exception {
        var owner = login("file-storage-test-owner");
        var other = login("file-storage-test-other");
        var payload = "--test\r\nContent-Disposition: form-data; name=\"file\"; filename=\"avatar.png\"\r\n"
            + "Content-Type: image/png\r\n\r\npng-bytes\r\n"
            + "--test\r\nContent-Disposition: form-data; name=\"category\"\r\n\r\navatar\r\n--test--\r\n";
        var data = result(request("/api/files", owner).header("Content-Type", "multipart/form-data; boundary=test")
            .POST(HttpRequest.BodyPublishers.ofString(payload)), 201).path("data");
        var id = data.path("id").asText();
        uploadedId = id;
        assertEquals("avatar", data.path("category").asText());
        assertEquals("image/png", data.path("content_type").asText());

        var list = result(request("/api/files?category=avatar&limit=5&offset=0", owner), 200).path("data");
        assertTrue(list.path("total").asLong() >= 1);
        assertTrue(list.path("items").toString().contains(id));
        send(request("/api/files?limit=0", owner), 422);

        var link = result(request("/api/files/" + id + "/preview-url?seconds=120", owner), 200).path("data");
        assertTrue(link.path("url").asText().startsWith("http"));
        assertEquals(120, link.path("expires_in").asInt());
        send(request("/api/files/" + id + "/preview-url?seconds=9999", owner), 422);
        send(request("/api/files/" + id + "/preview-url", other), 404);

        var badPayload = "--test\r\nContent-Disposition: form-data; name=\"file\"; filename=\"payload.jsp\"\r\n"
            + "Content-Type: text/plain\r\n\r\nbad\r\n--test--\r\n";
        send(request("/api/files", owner).header("Content-Type", "multipart/form-data; boundary=test")
            .POST(HttpRequest.BodyPublishers.ofString(badPayload)), 422);
        send(request("/api/files/" + id, other), 404);
        send(request("/api/files/" + id, owner).DELETE(), 204);
        uploadedId = null;
        send(request("/api/files/" + id, owner), 404);
    }

    @Test void explicitlyAllowedOriginPassesPreflightButStillRequiresBearer() throws Exception {
        var response = send(request("/api/files", null).header("Origin", "https://preview.example")
            .header("Access-Control-Request-Method", "POST").method("OPTIONS", HttpRequest.BodyPublishers.noBody()), 200);
        assertEquals("https://preview.example", response.headers().firstValue("Access-Control-Allow-Origin").orElse(""));
        send(request("/api/files", null).header("Origin", "https://other.example")
            .header("Access-Control-Request-Method", "POST").method("OPTIONS", HttpRequest.BodyPublishers.noBody()), 403);
        send(request("/api/files/missing", null).header("Origin", "https://preview.example"), 401);
    }
}
