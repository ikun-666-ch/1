package cn.qinghe.campus.api;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.validation.annotation.Validated;
import java.util.*;
import static cn.qinghe.campus.api.Security.*;

@RestController @Validated
public class IdentityController {
    private final IdentityService service;private final AggregateCache cache;private final cn.qinghe.campus.business.BusinessDataset data;private final cn.qinghe.campus.business.BusinessBootstrap bootstrap;
    public IdentityController(IdentityService service,AggregateCache cache,cn.qinghe.campus.business.BusinessDataset data,cn.qinghe.campus.business.BusinessBootstrap bootstrap){this.service=service;this.cache=cache;this.data=data;this.bootstrap=bootstrap;}
    @GetMapping("/health") public org.springframework.http.ResponseEntity<Map<String,Object>> health(){return org.springframework.http.ResponseEntity.status(bootstrap.isReady()?200:503).body(Map.of("status",bootstrap.isReady()?"ok":"starting","scope","identity-and-orders-api","language","Java 21","database","MySQL 8.4","mock_login_enabled",service.isMockEnabled(),"data_mode",data.example?"example":"real","graph_nodes",data.graph.nodes.size()));}
    @PostMapping("/api/auth/mock-login") public Map<String,Object> login(@Valid @RequestBody Inputs.Login input){return service.login(input);}
    @PostMapping("/api/auth/logout") @ResponseStatus(org.springframework.http.HttpStatus.NO_CONTENT)
    public void logout(HttpServletRequest request){service.logout(request.getHeader("Authorization").substring(7));}
    @GetMapping("/api/me") public Map<String,Object> me(HttpServletRequest request){
        var user=principal(request);var identity=service.identity(user.id());var roles=new ArrayList<>(List.of("user"));if(user.role().equals("admin"))roles.add("admin");if(identity!=null)roles.add("courier");
        var result=new LinkedHashMap<String,Object>();result.put("id",user.id());result.put("display_name",user.displayName());result.put("roles",roles);result.put("campus",IdentityService.CAMPUS);result.put("campus_student_verified",identity!=null);result.put("student_id_masked",identity==null?null:mask((String)identity.get("student_id")));return result;
    }
    @GetMapping("/api/couriers/me/verification") public Map<String,Object> verification(HttpServletRequest request){
        var identity=service.identity(principal(request).id());if(identity==null)throw new ApiException(403,"请先通过本校学生认证");
        return Map.of("campus",IdentityService.CAMPUS,"campus_student_verified",true,"student_id_masked",mask((String)identity.get("student_id")),"verified_at",identity.get("verified_at"),"method",identity.get("method"));
    }
    @PostMapping("/api/courier-applications") @ResponseStatus(org.springframework.http.HttpStatus.CREATED)
    public Map<String,Object> submit(HttpServletRequest request,@Valid @RequestBody Inputs.Application input){return service.submit(principal(request).id(),input);}
    @GetMapping("/api/courier-applications/me") public Map<String,Object> own(HttpServletRequest request){return service.ownApplication(principal(request).id());}
    @GetMapping("/api/admin/courier-applications") public Map<String,Object> list(@RequestParam(required=false) String status,@RequestParam(defaultValue="20") @Min(1) @Max(100) int limit,@RequestParam(defaultValue="0") @Min(0) int offset){return service.list(status,limit,offset);}
    @GetMapping("/api/admin/courier-applications/{id}") public Map<String,Object> detail(@PathVariable String id){return service.detail(id);}
    @PostMapping("/api/admin/courier-applications/{id}/review") public Map<String,Object> review(HttpServletRequest request,@PathVariable String id,@Valid @RequestBody Inputs.Review input){return service.review(id,principal(request).id(),input);}
    @GetMapping("/api/admin/stats") public Map<String,Object> stats(){return service.stats();}
    @GetMapping("/api/admin/capabilities") public Map<String,Object> capabilities(){
        var caching=new LinkedHashMap<String,Object>();caching.put("configured_backend",cache.backend);caching.put("redis_available",cache.redisAvailable);caching.put("stats_ttl_seconds",cache.ttl);caching.put("authorization_cached",false);
        return Map.of("orders",Map.of("enabled",true,"payment_provider","mock","data_mode",data.example?"example":"real","location_ttl_seconds",300,"stop_radius_m",80),"student_verification",Map.of("campus",IdentityService.CAMPUS,"student_id_digits",14,"method","manual_review","school_sso_connected",false),"cache",caching,"privacy_numbers",Map.of("enabled",false,"provider","disabled","reason","未开通服务商号码资源，不返回假号码"),"stack",Map.of("language","Java 21","framework","Spring Boot","database","MySQL 8.4"));
    }
}
