package cn.qinghe.campus.storage;

public record StoredFile(String id, String objectKey, String displayName, int sizeBytes, double createdAt) {}
