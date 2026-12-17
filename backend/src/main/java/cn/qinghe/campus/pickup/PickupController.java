package cn.qinghe.campus.pickup;

import cn.qinghe.campus.api.ApiResult;
import cn.qinghe.campus.api.Security;
import jakarta.servlet.http.HttpServletRequest;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

/**
 * 取件凭证接口（作业二个人模块，zzj）。
 * 展示 Redis 缓存取件码 + MinIO 存凭证照片 + MySQL 落库的完整链路。
 */
@RestController
@RequestMapping("/api/pickup")
public class PickupController {
    private final PickupVoucherService service;
    private final PickupCodeCache cache;

    public PickupController(PickupVoucherService service, PickupCodeCache cache) {
        this.service = service;
        this.cache = cache;
    }

    /** 为订单创建取件凭证（生成取件码并写入 Redis）。 */
    @PostMapping("/vouchers")
    public ApiResult<Map<String, Object>> create(@RequestParam String orderId,
                                                 HttpServletRequest request) {
        var voucher = service.create(orderId, Security.principal(request).id());
        return ApiResult.of(view(voucher));
    }

    /** 上传取件凭证照片到 MinIO。 */
    @PostMapping(value = "/vouchers/{id}/photo", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ApiResult<Map<String, Object>> attachPhoto(@PathVariable String id,
                                                      @RequestParam MultipartFile file) {
        return ApiResult.of(view(service.attachPhoto(id, file)));
    }

    /** 核销取件码（Redis 命中校验 + DB 状态更新）。 */
    @PostMapping("/redeem")
    public ApiResult<Map<String, Object>> redeem(@RequestParam String code,
                                                 HttpServletRequest request) {
        var principal = Security.principal(request);
        return ApiResult.of(view(service.redeem(code, principal.id(), principal.role())));
    }

    /** 缓存可观测：展示 Redis 命中/未命中次数、TTL、可用性，用于验证缓存真实生效。 */
    @GetMapping("/cache/stats")
    public ApiResult<Map<String, Object>> cacheStats() {
        Map<String, Object> stats = new LinkedHashMap<>();
        stats.put("backend", "redis");
        stats.put("redis_available", cache.redisAvailable());
        stats.put("ttl_seconds", cache.ttlSeconds());
        stats.put("hits", cache.hits());
        stats.put("misses", cache.misses());
        return ApiResult.of(stats);
    }

    private static Map<String, Object> view(PickupVoucher v) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", v.id());
        m.put("order_id", v.orderId());
        // 取件码仅展示，不做模糊；作业演示场景
        m.put("pickup_code", v.pickupCode());
        m.put("status", v.status());
        m.put("has_photo", v.photoKey() != null);
        m.put("created_at", v.createdAt());
        m.put("expires_at", v.expiresAt());
        return m;
    }
}
