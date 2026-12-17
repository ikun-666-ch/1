package cn.qinghe.campus.pickup;

/** 取件凭证 record，字段与 V15__pickup_vouchers.sql 对齐。 */
public record PickupVoucher(
    String id,
    String orderId,
    String ownerId,
    String pickupCode,
    String photoKey,
    String photoName,
    String status,
    double createdAt,
    double expiresAt,
    Double usedAt
) {
    public static final String ACTIVE = "ACTIVE";
    public static final String USED = "USED";
    public static final String EXPIRED = "EXPIRED";
}
