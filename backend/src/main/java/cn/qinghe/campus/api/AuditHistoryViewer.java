package cn.qinghe.campus.api;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Clock;
import java.util.List;

@RestController
public class AuditHistoryViewer {
    private static final int PAGE_SIZE = 20;
    private static final int MAX_FAILURES = 10;
    private static final long WINDOW_MS = 60_000;
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final byte[] passcode;
    private final Clock clock = Clock.systemUTC();
    private long windowStart;
    private int failures;

    public AuditHistoryViewer(JdbcTemplate db, ObjectMapper json,
                              @Value("${AUDIT_HISTORY_PASSCODE:}") String passcode) {
        this.db = db;
        this.json = json;
        this.passcode = passcode.getBytes(StandardCharsets.UTF_8);
    }

    public record HistoryRequest(@NotBlank @Size(max = 128) String passcode,
                                 @Min(0) @Max(100_000) int offset) {}
    public record Entry(String domain, Long checkedAtMs, long receivedAtMs, JsonNode findings) {}
    public record Page(List<Entry> items, boolean hasMore) {}

    @PostMapping("/cheak/history")
    public Page history(@Valid @RequestBody HistoryRequest request, HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
        verifyPasscode(request.passcode());
        var rows = db.query("""
            SELECT domain, checked_at_ms, received_at, findings
            FROM security_audit_scans
            ORDER BY received_at DESC, scan_id DESC
            LIMIT ? OFFSET ?
            """, (rs, row) -> new Entry(rs.getString("domain"), rs.getObject("checked_at_ms", Long.class),
                                         rs.getTimestamp("received_at").getTime(), readFindings(rs.getString("findings"))),
            PAGE_SIZE + 1, request.offset());
        return new Page(rows.stream().limit(PAGE_SIZE).toList(), rows.size() > PAGE_SIZE);
    }

    private JsonNode readFindings(String value) {
        try {
            return json.readTree(value);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException("无法读取检查历史", e);
        }
    }

    private synchronized void verifyPasscode(String candidate) {
        if (passcode.length == 0) {
            throw new ApiException(503, "历史查看尚未配置");
        }
        long now = clock.millis();
        if (now - windowStart >= WINDOW_MS) {
            windowStart = now;
            failures = 0;
        }
        if (failures >= MAX_FAILURES) {
            throw new ApiException(429, "尝试次数过多，请稍后再试");
        }
        if (!MessageDigest.isEqual(passcode, candidate.getBytes(StandardCharsets.UTF_8))) {
            failures++;
            throw new ApiException(403, "口令不正确");
        }
    }
}
