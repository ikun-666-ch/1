package cn.qinghe.campus.api;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.Map;

@RestController
public class AuditHistoryController {
    private static final String LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
    private final JdbcTemplate db;
    private final ObjectMapper json;

    public AuditHistoryController(JdbcTemplate db, ObjectMapper json) {
        this.db = db;
        this.json = json;
    }

    public record Rule(
        @NotNull @Pattern(regexp = "public-(dns|tls|homepage|hsts|csp|nosniff)") String rule,
        @NotNull @Pattern(regexp = "PASS|FAIL|WARN|SKIP") String status,
        @NotBlank @Size(max = 250) String evidence
    ) {}

    public record Scan(
        @NotNull @Pattern(regexp = "[0-9a-f]{32}") String scanId,
        @NotNull @Size(max = 253) @Pattern(regexp = LABEL + "(?:\\." + LABEL + ")+") String domain,
        @Min(0) Long checkedAtMs,
        @NotNull @Size(min = 6, max = 6) List<@NotNull @Valid Rule> findings
    ) {}

    @PostMapping("/api/admin/security-audit/scans")
    public Map<String, String> save(HttpServletRequest request, @Valid @RequestBody Scan scan)
        throws JsonProcessingException {
        if (scan.findings().stream().map(Rule::rule).distinct().count() != 6
            || scan.domain().substring(scan.domain().lastIndexOf('.') + 1).matches("[0-9]+")) {
            throw new ApiException(400, "检查历史格式无效");
        }
        db.update("""
            INSERT INTO security_audit_scans(scan_id, domain, checked_at_ms, uploader_id, findings)
            VALUES (?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE scan_id = scan_id
            """, scan.scanId(), scan.domain(), scan.checkedAtMs(),
            Security.principal(request).id(), json.writeValueAsString(scan.findings()));
        return Map.of("scan_id", scan.scanId());
    }
}
