package cn.qinghe.campus.api;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HexFormat;
import java.util.UUID;

@Component
public class Security implements HandlerInterceptor, WebMvcConfigurer {
    public record Principal(String id,String role,String displayName) {}
    private final JdbcTemplate db;
    private final boolean studentVerificationRequired;
    private static final SecureRandom RANDOM=new SecureRandom();
    public Security(JdbcTemplate db,@Value("${app.student-verification-required}") boolean studentVerificationRequired) {
        this.db=db;this.studentVerificationRequired=studentVerificationRequired;
    }
    public boolean studentVerificationRequired(){return studentVerificationRequired;}
    public static String id() { return UUID.randomUUID().toString().replace("-",""); }
    public static double now() { return System.currentTimeMillis()/1000.0; }
    public static String hash(String value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))); }
        catch(Exception e) { throw new IllegalStateException(e); }
    }
    public static String token() { var bytes=new byte[32];RANDOM.nextBytes(bytes);return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes); }
    public static String mask(String value) {
        if(value==null||!value.matches("[0-9]{14}")) throw new IllegalArgumentException("学号须为14位数字字符串");
        return value.substring(0,4)+"******"+value.substring(10);
    }
    public static Principal principal(HttpServletRequest request) { return (Principal)request.getAttribute("principal"); }
    @Override public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this).addPathPatterns("/api/**").excludePathPatterns("/api/auth/mock-login", "/api/auth/login", "/api/auth/register", "/api/auth/phone/challenge", "/api/auth/phone/code", "/api/auth/phone/login");
    }
    @Override public boolean preHandle(HttpServletRequest request,HttpServletResponse response,Object handler) {
        if(org.springframework.web.cors.CorsUtils.isPreFlightRequest(request))return true;
        var auth=request.getHeader("Authorization");
        if(auth==null||!auth.startsWith("Bearer ")) throw new ApiException(401,"请先登录");
        var rows=db.queryForList("SELECT u.id,u.role,u.display_name,u.disabled,s.expires_at,(u.student_number IS NOT NULL) AS student_number_set FROM login_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?",hash(auth.substring(7)));
        if(rows.isEmpty()||((Number)rows.getFirst().get("expires_at")).doubleValue()<=now()) throw new ApiException(401,"登录已失效");
        var row=rows.getFirst();if(Boolean.TRUE.equals(row.get("disabled"))||"1".equals(String.valueOf(row.get("disabled"))))throw new ApiException(403,"账号不可用");
        var user=new Principal((String)row.get("id"),(String)row.get("role"),(String)row.get("display_name"));
        if(request.getRequestURI().startsWith("/api/admin/")&&!user.role().equals("admin"))throw new ApiException(403,"需要管理员权限");
        String path=request.getRequestURI();
        if(studentVerificationRequired&&!user.role().equals("admin")&&!affirmative(row.get("student_number_set"))
            &&!path.equals("/api/me")&&!path.equals("/api/auth/logout")
            &&!path.equals("/api/profile")&&!path.startsWith("/api/profile/")
            &&!path.equals("/api/courier-applications")&&!path.equals("/api/courier-applications/me")
            &&!path.equals("/api/couriers/me/verification"))
            throw new ApiException(403,"请先在个人中心填写 14 位学号");
        request.setAttribute("principal",user);return true;
    }
    public static boolean affirmative(Object value) {
        return Boolean.TRUE.equals(value)||(value instanceof Number number&&number.intValue()==1);
    }
}
