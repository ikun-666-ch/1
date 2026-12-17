package cn.qinghe.campus.storage;

/** File metadata. Object keys stay server-side and are never exposed in API responses. */
public record StoredFile(String id, String objectKey, String displayName, int sizeBytes, double createdAt,
                         String contentType, String category) {}
