package cn.qinghe.campus.api;

/** Success envelope for newly introduced APIs. Existing business payloads keep their contract. */
public record ApiResult<T>(T data) {
    public static <T> ApiResult<T> of(T data) {
        return new ApiResult<>(data);
    }
}
