package cn.qinghe.campus.pickup;

import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;


/** 取件凭证持久化，注解式 SQL，风格与 FileMapper 一致。 */
@Mapper
public interface PickupVoucherMapper {
    @Insert("""
        INSERT INTO pickup_vouchers(id, order_id, owner_id, pickup_code, photo_key, photo_name,
            status, created_at, expires_at)
        VALUES (#{v.id}, #{v.orderId}, #{v.ownerId}, #{v.pickupCode}, #{v.photoKey}, #{v.photoName},
            #{v.status}, #{v.createdAt}, #{v.expiresAt})
        """)
    int insert(@Param("v") PickupVoucher voucher);

    @Select("""
        SELECT id, order_id AS orderId, owner_id AS ownerId, pickup_code AS pickupCode,
            photo_key AS photoKey, photo_name AS photoName, status,
            created_at AS createdAt, expires_at AS expiresAt, used_at AS usedAt
        FROM pickup_vouchers WHERE id=#{id}
        """)
    PickupVoucher findById(@Param("id") String id);

    @Select("""
        SELECT id, order_id AS orderId, owner_id AS ownerId, pickup_code AS pickupCode,
            photo_key AS photoKey, photo_name AS photoName, status,
            created_at AS createdAt, expires_at AS expiresAt, used_at AS usedAt
        FROM pickup_vouchers WHERE order_id=#{orderId}
        """)
    PickupVoucher findByOrder(@Param("orderId") String orderId);

    @Update("""
        UPDATE pickup_vouchers SET photo_key=#{photoKey}, photo_name=#{photoName}
        WHERE id=#{id}
        """)
    int updatePhoto(@Param("id") String id, @Param("photoKey") String photoKey,
                    @Param("photoName") String photoName);

    @Update("""
        UPDATE pickup_vouchers SET status='USED', used_at=#{usedAt}
        WHERE id=#{id} AND status='ACTIVE'
        """)
    int markUsed(@Param("id") String id, @Param("usedAt") double usedAt);
}
