package cn.qinghe.campus.storage;

import cn.qinghe.campus.api.ApiException;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** Upload validation rules: allow-listed business categories and safe preview content types. */
public final class FilePolicy {
    public static final Set<String> CATEGORIES = Set.of("avatar", "attachment", "delivery_photo", "certificate");
    public static final Set<String> IMAGE_EXTENSIONS = Set.of("png", "jpg", "jpeg", "webp");
    private static final Map<String, String> TYPES = Map.of(
        "png", "image/png", "jpg", "image/jpeg", "jpeg", "image/jpeg", "webp", "image/webp",
        "pdf", "application/pdf", "txt", "text/plain");

    private FilePolicy() {}

    public static String category(String value, String fallback) {
        var category = value == null || value.isBlank() ? fallback : value.trim().toLowerCase(Locale.ROOT);
        if (!CATEGORIES.contains(category)) throw new ApiException(422, "文件用途必须是 avatar、attachment、delivery_photo 或 certificate");
        return category;
    }

    /** Returns the normalized extension; unknown or double extensions are rejected. */
    public static String extension(String name) {
        if (name == null || name.isBlank() || name.length() > 120 || name.indexOf('/') >= 0
            || name.indexOf('\\') >= 0 || name.indexOf('\0') >= 0
            || name.codePoints().anyMatch(Character::isISOControl)) {
            throw new ApiException(422, "文件名格式无效");
        }
        var dot = name.lastIndexOf('.');
        if (dot < 1 || dot == name.length() - 1) throw new ApiException(422, "文件缺少有效扩展名");
        var extension = name.substring(dot + 1).toLowerCase(Locale.ROOT);
        if (!extension.matches("[a-z0-9]{1,8}") || !TYPES.containsKey(extension)) {
            throw new ApiException(422, "不支持的文件类型，仅允许 png、jpg、jpeg、webp、pdf、txt");
        }
        return extension;
    }

    public static String contentType(String extension) {
        return TYPES.get(extension);
    }
}
