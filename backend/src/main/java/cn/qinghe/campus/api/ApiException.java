package cn.qinghe.campus.api;

import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import java.util.Map;

public class ApiException extends RuntimeException {
    public final int status;
    public ApiException(int status,String message) { super(message);this.status=status; }
    @RestControllerAdvice public static class Advice {
        @ExceptionHandler(ApiException.class) ResponseEntity<?> api(ApiException e) {
            return ResponseEntity.status(e.status).body(Map.of("detail",e.getMessage()));
        }
        @ExceptionHandler({MethodArgumentNotValidException.class,HttpMessageNotReadableException.class,jakarta.validation.ConstraintViolationException.class,org.springframework.web.method.annotation.HandlerMethodValidationException.class,org.springframework.web.method.annotation.MethodArgumentTypeMismatchException.class})
        ResponseEntity<?> validation(Exception e,HttpServletRequest request) {
            String path=request.getRequestURI();
            String detail=(path.startsWith("/api/auth/phone/")||path.startsWith("/api/profile/phone"))
                ? "请检查手机号、验证码或滑块信息是否填写正确"
                : "输入格式错误，请检查必填字段、类型和范围；学号须为14位数字字符串";
            return ResponseEntity.unprocessableEntity().body(Map.of("detail",detail));
        }
    }
}
