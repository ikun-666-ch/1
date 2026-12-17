package cn.qinghe.campus.pickup;

import cn.qinghe.campus.api.ApiException;
import cn.qinghe.campus.api.Security;
import cn.qinghe.campus.storage.MinioStorage;
import java.io.IOException;
import java.io.InputStream;
import java.security.SecureRandom;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

/**
 * 取件凭证业务服务（Redis + MinIO 融合）。
 *
 * <ul>
 *   <li>创建凭证：生成 6 位取件码 -> 写入 Redis 缓存(带 TTL) -> 落库 pickup_vouchers；</li>
 *   <li>上传凭证照片：写入 MinIO 私有桶，DB 仅保存 object_key；</li>
 *   <li>核销取件：先查 Redis 缓存命中凭证，校验归属与时效，再更新 DB 状态并清理缓存。</li>
 * </ul>
 */
@Service
public class PickupVoucherService {
    private static final int MAX_PHOTO_BYTES = 1_048_576;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final PickupVoucherMapper mapper;
    private final PickupCodeCache cache;
    private final MinioStorage storage;
    private final int ttlSeconds;

    public PickupVoucherService(PickupVoucherMapper mapper, PickupCodeCache cache,
                                MinioStorage storage,
                                @Value("${app.pickup.cache-ttl-seconds:120}") int ttlSeconds) {
        this.mapper = mapper;
        this.cache = cache;
        this.storage = storage;
        this.ttlSeconds = ttlSeconds;
    }

    /** 生成 6 位数字取件码（100000–999999）。 */
    String generateCode() {
        return String.valueOf(100000 + RANDOM.nextInt(900000));
    }

    /** 创建取件凭证，并把取件码写入 Redis 缓存。 */
    public PickupVoucher create(String orderId, String ownerId) {
        if (orderId == null || orderId.isBlank() || ownerId == null || ownerId.isBlank()) {
            throw new ApiException(422, "订单与货主不能为空");
        }
        var existing = mapper.findByOrder(orderId);
        if (existing != null) {
            throw new ApiException(409, "该订单已生成取件凭证");
        }
        var id = Security.id();
        var code = generateCode();
        double now = Security.now();
        var voucher = new PickupVoucher(id, orderId, ownerId, code, null, null,
            PickupVoucher.ACTIVE, now, now + ttlSeconds, null);
        mapper.insert(voucher);
        cache.put(code, id);
        return voucher;
    }

    /** 上传包裹凭证照片到 MinIO，成功后把 object_key 记入凭证记录。 */
    public PickupVoucher attachPhoto(String voucherId, MultipartFile upload) {
        if (upload == null || upload.isEmpty() || upload.getSize() > MAX_PHOTO_BYTES) {
            throw new ApiException(422, "请选择 1 MiB 以内的非空凭证照片");
        }
        var voucher = mapper.findById(voucherId);
        if (voucher == null) throw new ApiException(404, "取件凭证不存在");
        var name = upload.getOriginalFilename();
        if (name == null || name.isBlank() || name.length() > 120
            || name.indexOf('/') >= 0 || name.indexOf('\\') >= 0) {
            throw new ApiException(422, "凭证照片文件名无效");
        }
        var objectKey = "pickup/" + voucherId + "/" + Security.id();
        try (InputStream in = upload.getInputStream()) {
            storage.put(objectKey, in, upload.getSize());
        } catch (IOException error) {
            throw new ApiException(422, "无法读取凭证照片");
        }
        // DB 仅记录对象键与文件名；复用 insert 的更新语义，这里用一条轻量 update
        mapper.updatePhoto(voucherId, objectKey, name);
        return new PickupVoucher(voucher.id(), voucher.orderId(), voucher.ownerId(),
            voucher.pickupCode(), objectKey, name, voucher.status(),
            voucher.createdAt(), voucher.expiresAt(), voucher.usedAt());
    }

    /**
     * 核销取件码：先查 Redis 缓存命中 -> 校验凭证归属、状态与时效 -> 更新 DB -> 清理缓存。
     * 缓存未命中直接拒绝（取件码过期或已核销），命中计数用于运行观测与单测断言。
     */
    public PickupVoucher redeem(String code, String actorId, String actorRole) {
        if (code == null || !code.matches("\\d{6}")) {
            throw new ApiException(422, "取件码须为 6 位数字");
        }
        String voucherId = cache.get(code, false);
        if (voucherId == null) {
            throw new ApiException(410, "取件码无效或已过期");
        }
        var voucher = mapper.findById(voucherId);
        if (voucher == null) {
            cache.remove(code);
            throw new ApiException(410, "取件码无效或已过期");
        }
        if (!voucher.status().equals(PickupVoucher.ACTIVE) || voucher.expiresAt() <= Security.now()) {
            cache.remove(code);
            throw new ApiException(410, "取件码已失效");
        }
        // 权限：货主本人、骑手(接单角色)或管理员可核销；此处做角色边界判断
        boolean owner = voucher.ownerId().equals(actorId);
        boolean privileged = "admin".equals(actorRole) || "courier".equals(actorRole);
        if (!owner && !privileged) {
            throw new ApiException(403, "无权核销该取件凭证");
        }
        int changed = mapper.markUsed(voucher.id(), Security.now());
        if (changed == 0) {
            cache.remove(code);
            throw new ApiException(409, "取件凭证已被核销");
        }
        cache.remove(code);
        LoggerFactory.getLogger(PickupVoucherService.class)
            .info("取件凭证核销成功 id={} by={} codeHits={}", voucher.id(), actorId, cache.hits());
        return new PickupVoucher(voucher.id(), voucher.orderId(), voucher.ownerId(),
            voucher.pickupCode(), voucher.photoKey(), voucher.photoName(),
            PickupVoucher.USED, voucher.createdAt(), voucher.expiresAt(), Security.now());
    }
}
