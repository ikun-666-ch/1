package cn.qinghe.campus.api;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.*;
import static cn.qinghe.campus.api.Security.*;

@Service
public class IdentityService implements ApplicationRunner {
    public static final String CAMPUS="西安欧亚学院";
    private final JdbcTemplate db;
    private final AggregateCache cache;
    private final String namespace;
    private final boolean mockEnabled;
    public boolean isMockEnabled(){return mockEnabled;}
    private final String adminCode;
    private final int sessionTtl;
    public IdentityService(JdbcTemplate db,AggregateCache cache,@Value("${app.mock-login-enabled}") boolean mockEnabled,
        @Value("${app.admin-bootstrap-code}") String adminCode,@Value("${app.session-ttl-seconds}") int sessionTtl,
        @Value("${spring.datasource.url}") String url) {
        if(!adminCode.isEmpty()&&(!mockEnabled||adminCode.length()<16))throw new IllegalArgumentException("管理员启动码须为随机16位以上且显式启用模拟登录");
        if(sessionTtl<=0)throw new IllegalArgumentException("Session TTL must be positive");
        this.db=db;this.cache=cache;this.mockEnabled=mockEnabled;this.adminCode=adminCode;this.sessionTtl=sessionTtl;this.namespace=hash(url).substring(0,12);
    }
    @Override @Transactional public void run(ApplicationArguments args) {
        if(!adminCode.isEmpty()&&db.queryForObject("SELECT COUNT(*) FROM users WHERE openid=?",Long.class,"mock_"+hash(adminCode))==0){
            db.update("INSERT INTO users(id,openid,display_name,role) VALUES(?,?,?,?)",id(),"mock_"+hash(adminCode),"系统管理员","admin");bump();
        }
    }
    private void bump() { db.update("UPDATE cache_revisions SET revision=revision+1 WHERE id=1"); }
    public Map<String,Object> application(String applicationId) {
        var rows=db.queryForList("SELECT * FROM courier_applications WHERE id=?",applicationId);
        if(rows.isEmpty())throw new ApiException(404,"申请不存在");return rows.getFirst();
    }
    public Map<String,Object> identity(String userId) {
        var rows=db.queryForList("SELECT * FROM student_identities WHERE user_id=?",userId);return rows.isEmpty()?null:rows.getFirst();
    }
    public Map<String,Object> view(Map<String,Object> row,boolean detail) {
        var result=new LinkedHashMap<String,Object>();
        for(String key:List.of("id","user_id","full_name","college","status","version","submitted_at","reviewed_at","rejection_reason"))result.put(key,row.get(key));
        result.put("campus",CAMPUS);result.put("student_id_masked",mask((String)row.get("student_id")));
        if(detail)for(String key:List.of("student_id","evidence_type","evidence_reference"))result.put(key,row.get(key));
        return result;
    }
    @Transactional public Map<String,Object> login(Inputs.Login input) {
        if(!mockEnabled)throw new ApiException(503,"模拟登录未启用，真实微信登录尚未接入");
        var openid="mock_"+hash(input.code());
        // Atomic get-or-create, safe for concurrent mock logins to the same account.
        int created=db.update("INSERT IGNORE INTO users(id,openid,display_name,role) VALUES(?,?,?,'user')",id(),openid,
                input.displayName()==null||input.displayName().isBlank()?"校园用户":input.displayName().strip());
        if(created>0)bump();
        var user=db.queryForMap("SELECT * FROM users WHERE openid=?",openid);
        if(Boolean.TRUE.equals(user.get("disabled")))throw new ApiException(403,"账号不可用");
        var token=token();var expires=now()+sessionTtl;
        db.update("INSERT INTO login_sessions(token_hash,user_id,expires_at) VALUES(?,?,?)",hash(token),user.get("id"),expires);
        return Map.of("access_token",token,"token_type","bearer","expires_at",expires,"user_id",user.get("id"),"role",user.get("role"),"mock",true);
    }
    @Transactional public void logout(String token) { db.update("DELETE FROM login_sessions WHERE token_hash=?",hash(token)); }
    @Transactional public Map<String,Object> submit(String userId,Inputs.Application input) {
        if(identity(userId)!=null)throw new ApiException(409,"该账号已完成学生认证");
        var old=db.queryForList("SELECT * FROM courier_applications WHERE user_id=?",userId);
        var ident=old.isEmpty()?id():(String)old.getFirst().get("id");
        try {
            if(old.isEmpty())db.update("INSERT INTO courier_applications(id,user_id,student_id,full_name,college,evidence_type,evidence_reference,rejection_reason,submitted_at) VALUES(?,?,?,?,?,?,?,'',?)",ident,userId,input.studentId(),input.fullName().strip(),input.college().strip(),input.evidenceType(),input.evidenceReference().strip(),now());
            else {
                var row=old.getFirst();if(!row.get("status").equals("rejected"))throw new ApiException(409,"已有待处理或已通过申请");
                int changed=db.update("UPDATE courier_applications SET student_id=?,full_name=?,college=?,evidence_type=?,evidence_reference=?,status='pending',version=version+1,rejection_reason='',reviewer_id=NULL,reviewed_at=NULL,submitted_at=? WHERE id=? AND status='rejected' AND version=?",
                    input.studentId(),input.fullName().strip(),input.college().strip(),input.evidenceType(),input.evidenceReference().strip(),now(),ident,row.get("version"));
                if(changed!=1)throw new ApiException(409,"申请已变化，请刷新");
            }
            bump();return view(application(ident),true);
        }catch(DataIntegrityViolationException e){throw new ApiException(409,"申请已存在，请刷新");}
    }
    public Map<String,Object> ownApplication(String userId) {
        var rows=db.queryForList("SELECT * FROM courier_applications WHERE user_id=?",userId);
        if(rows.isEmpty())throw new ApiException(404,"尚未申请认证");return view(rows.getFirst(),true);
    }
    public Map<String,Object> list(String state,int limit,int offset) {
        if(state!=null&&!List.of("pending","approved","rejected").contains(state))throw new ApiException(422,"未知申请状态");
        var where=state==null?"":" WHERE status=?";
        List<Map<String,Object>> rows=state==null?db.queryForList("SELECT * FROM courier_applications ORDER BY submitted_at,id LIMIT ? OFFSET ?",limit,offset):db.queryForList("SELECT * FROM courier_applications"+where+" ORDER BY submitted_at,id LIMIT ? OFFSET ?",state,limit,offset);
        long count=state==null?db.queryForObject("SELECT COUNT(*) FROM courier_applications",Long.class):db.queryForObject("SELECT COUNT(*) FROM courier_applications WHERE status=?",Long.class,state);
        return Map.of("total",count,"items",rows.stream().map(r->view(r,false)).toList());
    }
    public Map<String,Object> detail(String applicationId) {
        var result=view(application(applicationId),true);
        result.put("audit",db.queryForList("SELECT decision,reviewer_id,reason,campus_student_verified,occurred_at,application_version FROM identity_audits WHERE application_id=? ORDER BY occurred_at,id",applicationId));return result;
    }
    @Transactional public Map<String,Object> review(String applicationId,String adminId,Inputs.Review input) {
        if(input.decision().equals("approved")&&!Boolean.TRUE.equals(input.campusStudentVerified()))throw new ApiException(422,"请先核对本校在读身份，学号格式不等于学籍认证");
        String reason=input.reason()==null?"":input.reason().strip();
        if(input.decision().equals("rejected")&&reason.isEmpty())throw new ApiException(422,"请填写驳回原因");
        var item=application(applicationId);
        if(Boolean.TRUE.equals(db.queryForObject("SELECT disabled FROM users WHERE id=?",Boolean.class,item.get("user_id"))))throw new ApiException(409,"账号已停用");
        double time=now();
        int changed=db.update("UPDATE courier_applications SET status=?,version=version+1,rejection_reason=?,reviewed_at=?,reviewer_id=? WHERE id=? AND status='pending' AND version=?",
            input.decision(),input.decision().equals("rejected")?reason:"",time,adminId,applicationId,input.expectedVersion());
        if(changed!=1)throw new ApiException(409,"申请已处理或版本已变化");
        try {
            if(input.decision().equals("approved"))db.update("INSERT INTO student_identities(user_id,student_id,application_id,verified_by,verified_at) VALUES(?,?,?,?,?)",item.get("user_id"),item.get("student_id"),applicationId,adminId,time);
            db.update("INSERT INTO identity_audits VALUES(?,?,?,?,?,?,?,?)",id(),applicationId,adminId,input.decision(),reason,input.decision().equals("approved"),time,input.expectedVersion());
            bump();
        }catch(DataIntegrityViolationException e){throw new ApiException(409,"学号已绑定认证账号，审核已回滚");}
        // MySQL repeatable-read snapshots may retain the earlier SELECT: use
        // values from our successful conditional write for the response.
        item.put("status",input.decision());item.put("version",input.expectedVersion()+1);item.put("reviewed_at",time);item.put("rejection_reason",input.decision().equals("rejected")?reason:"");
        return view(item,true);
    }
    @Transactional(readOnly=true) public Map<String,Object> stats() {
        long revision=db.queryForObject("SELECT revision FROM cache_revisions WHERE id=1",Long.class);
        String key="qinghe:"+namespace+":admin-stats:v3:"+revision;
        var value=cache.get(key);boolean hit=value!=null;
        if(value==null){
            value=new LinkedHashMap<>();value.put("users",db.queryForObject("SELECT COUNT(*) FROM users",Long.class));
            var counts=new LinkedHashMap<String,Object>();for(String status:List.of("pending","approved","rejected"))counts.put(status,db.queryForObject("SELECT COUNT(*) FROM courier_applications WHERE status=?",Long.class,status));
            var orderCounts=new LinkedHashMap<String,Object>();for(String status:List.of("pending","accepted","picked","delivering","delivered","completed","cancelled"))orderCounts.put(status,db.queryForObject("SELECT COUNT(*) FROM delivery_orders WHERE status=?",Long.class,status));
            var days=new ArrayList<Map<String,Object>>();var zone=java.time.ZoneId.of("Asia/Shanghai");var today=java.time.LocalDate.now(zone);
            for(int i=6;i>=0;i--){var date=today.minusDays(i);double start=date.atStartOfDay(zone).toEpochSecond(),end=date.plusDays(1).atStartOfDay(zone).toEpochSecond();days.add(Map.of("date",date.toString(),"count",db.queryForObject("SELECT COUNT(*) FROM delivery_orders WHERE created_at>=? AND created_at<?",Long.class,start,end)));}
            value.put("daily_orders",days);value.put("business_timezone","Asia/Shanghai");
            value.put("orders",orderCounts);value.put("online_couriers",db.queryForObject("SELECT COUNT(*) FROM courier_profiles WHERE online=TRUE",Long.class));
            value.put("mock_net_collected",db.queryForObject("SELECT COALESCE(SUM(CASE WHEN kind='charge' THEN amount ELSE -amount END),0) FROM mock_payments",java.math.BigDecimal.class));
            value.put("applications",counts);value.put("verified_couriers",db.queryForObject("SELECT COUNT(*) FROM student_identities",Long.class));cache.put(key,value);
        }
        var result=new LinkedHashMap<>(value);result.put("cache_hit",hit);result.put("revision",revision);return result;
    }
}
