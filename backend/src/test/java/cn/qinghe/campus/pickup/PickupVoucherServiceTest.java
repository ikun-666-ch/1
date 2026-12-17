package cn.qinghe.campus.pickup;

import cn.qinghe.campus.api.ApiException;
import cn.qinghe.campus.storage.MinioStorage;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** 取件凭证业务单测：创建写缓存、核销权限、照片校验、代码格式。 */
class PickupVoucherServiceTest {

    PickupVoucherMapper mapper;
    PickupCodeCache cache;
    MinioStorage storage;
    PickupVoucherService service;

    @BeforeEach
    void setUp() {
        mapper = mock(PickupVoucherMapper.class);
        cache = mock(PickupCodeCache.class);
        storage = mock(MinioStorage.class);
        service = new PickupVoucherService(mapper, cache, storage, 120);
    }

    private PickupVoucher activeVoucher(String ownerId, String code) {
        double now = System.currentTimeMillis() / 1000.0;
        return new PickupVoucher("v1", "o1", ownerId, code, null, null,
            PickupVoucher.ACTIVE, now, now + 120, null);
    }

    @Test
    void createPersistsAndCachesCode() {
        when(mapper.findByOrder("o1")).thenReturn(null);
        when(mapper.insert(any())).thenReturn(1);

        PickupVoucher created = service.create("o1", "owner-1");

        assertEquals("o1", created.orderId());
        assertEquals("owner-1", created.ownerId());
        assertTrue(created.pickupCode().matches("\\d{6}"));
        assertEquals(PickupVoucher.ACTIVE, created.status());
        verify(mapper).insert(any());
        // 关键：取件码被写入 Redis 缓存
        verify(cache).put(eq(created.pickupCode()), eq(created.id()));
    }

    @Test
    void createRejectsDuplicateOrder() {
        when(mapper.findByOrder("o1")).thenReturn(activeVoucher("owner-1", "123456"));
        ApiException error = assertThrows(ApiException.class, () -> service.create("o1", "owner-1"));
        assertEquals(409, error.status);
        verify(mapper, never()).insert(any());
    }

    @Test
    void redeemByCacheHitMarksUsedAndClearsCache() {
        when(cache.get("123456", false)).thenReturn("v1");
        var v = activeVoucher("owner-1", "123456");
        when(mapper.findById("v1")).thenReturn(v);
        when(mapper.markUsed(eq("v1"), anyDouble())).thenReturn(1);

        var result = service.redeem("123456", "owner-1", "user");

        assertEquals(PickupVoucher.USED, result.status());
        verify(mapper).markUsed(eq("v1"), anyDouble());
        verify(cache).remove("123456");
    }

    @Test
    void redeemCacheMissIsRejected() {
        when(cache.get(anyString(), anyBoolean())).thenReturn(null);
        ApiException error = assertThrows(ApiException.class,
            () -> service.redeem("999999", "owner-1", "user"));
        assertEquals(410, error.status);
        verify(mapper, never()).markUsed(anyString(), anyDouble());
    }

    @Test
    void redeemByOtherUserIsForbidden() {
        when(cache.get("123456", false)).thenReturn("v1");
        when(mapper.findById("v1")).thenReturn(activeVoucher("owner-1", "123456"));

        ApiException error = assertThrows(ApiException.class,
            () -> service.redeem("123456", "stranger", "user"));
        assertEquals(403, error.status);
        verify(mapper, never()).markUsed(anyString(), anyDouble());
    }

    @Test
    void redeemByAdminIsAllowed() {
        when(cache.get("123456", false)).thenReturn("v1");
        when(mapper.findById("v1")).thenReturn(activeVoucher("owner-1", "123456"));
        when(mapper.markUsed(eq("v1"), anyDouble())).thenReturn(1);

        var result = service.redeem("123456", "admin-1", "admin");
        assertEquals(PickupVoucher.USED, result.status());
    }

    @Test
    void redeemRejectsMalformedCode() {
        ApiException error = assertThrows(ApiException.class,
            () -> service.redeem("abc", "owner-1", "user"));
        assertEquals(422, error.status);
    }

    @Test
    void attachPhotoWritesToMinioAndStoresKey() {
        var v = activeVoucher("owner-1", "123456");
        when(mapper.findById("v1")).thenReturn(v);
        when(mapper.updatePhoto(anyString(), anyString(), anyString())).thenReturn(1);
        var file = new MockMultipartFile("file", "parcel.jpg", "image/jpeg", "img-bytes".getBytes());

        var result = service.attachPhoto("v1", file);

        assertTrue(result.photoKey().startsWith("pickup/v1/"));
        assertEquals("parcel.jpg", result.photoName());
        verify(storage).put(anyString(), any(), eq((long) file.getSize()));
        verify(mapper).updatePhoto(eq("v1"), anyString(), eq("parcel.jpg"));
    }

    @Test
    void attachPhotoRejectsEmptyFile() {
        var file = new MockMultipartFile("file", "empty.jpg", "image/jpeg", new byte[0]);
        ApiException error = assertThrows(ApiException.class,
            () -> service.attachPhoto("v1", file));
        assertEquals(422, error.status);
        verify(storage, never()).put(anyString(), any(), anyLong());
    }
}
