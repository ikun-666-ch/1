package cn.qinghe.campus.api;

import java.time.Instant;
import java.util.Map;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import static cn.qinghe.campus.api.Security.hash;

@Service
class ProfileService {
    private final JdbcTemplate db;
    private final PhoneCodes codes;

    ProfileService(JdbcTemplate db,PhoneCodes codes) {
        this.db=db;
        this.codes=codes;
    }

    Map<String,Object> get(String user) {
        var row=db.queryForMap("SELECT username,display_name,phone,student_number,courier_full_name,password_hash IS NOT NULL AS can_change_password FROM users WHERE id=?",user);
        String number=(String)row.remove("phone");
        row.put("phone_masked",number==null?null:number.substring(0,3)+"****"+number.substring(7));
        row.put("sms_enabled",codes.configured());
        return row;
    }

    @Transactional
    public void saveStudentNumber(Security.Principal actor,String studentNumber,String fullName){
        lockUser(actor.id());
        if(fullName==null){
            db.update("UPDATE users SET student_number=? WHERE id=?",studentNumber,actor.id());
            return;
        }
        boolean courier=actor.role().equals("courier")||db.queryForObject(
            "SELECT EXISTS(SELECT 1 FROM student_identities WHERE user_id=? AND courier_approved=TRUE)",Boolean.class,actor.id());
        if(!courier) throw new ApiException(403,"当前账号未开通骑手权限");
        String name=fullName.strip();
        if(name.codePoints().filter(Character::isLetter).count()<2||name.codePoints().anyMatch(Character::isDigit))
            throw new ApiException(422,"请填写完整姓名");
        db.update("UPDATE users SET student_number=?,courier_full_name=? WHERE id=?",studentNumber,name,actor.id());
    }

    @Transactional
    public void changeName(String user,String displayName) {
        lockUser(user);
        if(displayName.strip().isEmpty()) throw new ApiException(422,"请输入昵称");
        db.update("UPDATE users SET display_name=? WHERE id=?",displayName.strip(),user);
    }

    @Transactional
    public void changePassword(String user,String current,String next,String token) {
        var row=lockUser(user);
        var session=db.queryForList("SELECT expires_at FROM login_sessions WHERE token_hash=? AND user_id=? FOR UPDATE",hash(token),user);
        if(session.isEmpty() || ((Number)session.getFirst().get("expires_at")).doubleValue()<=Security.now())
            throw new ApiException(401,"请重新登录");
        String saved=(String)row.get("password_hash");
        if(saved==null) throw new ApiException(409,"该账号未设置密码");
        if(!AccountPasswords.matches(current,saved)) throw new ApiException(422,"当前密码错误");
        if(next.equals(current)||next.equalsIgnoreCase((String)row.get("username")))
            throw new ApiException(422,"新密码须与账号和当前密码不同");
        db.update("UPDATE users SET password_hash=? WHERE id=?",AccountPasswords.encode(next),user);
        db.update("DELETE FROM login_sessions WHERE user_id=?",user);
        db.update("UPDATE phone_verifications SET consumed=TRUE WHERE user_id=? AND consumed=FALSE",user);
    }

    void sendCode(String user,String phone) {
        codes.send(user,phone,PhoneCodes.Purpose.BINDING);
    }

    @Transactional(noRollbackFor=ApiException.class)
    public void bindPhone(String user,String phone,String code) {
        lockUser(user);
        codes.consume(user,phone,code,PhoneCodes.Purpose.BINDING);
        try{
            db.update("UPDATE users SET phone=?,phone_verified_at=? WHERE id=?",phone,Instant.now().getEpochSecond(),user);
        }catch(DuplicateKeyException error){
            throw new ApiException(409,"该手机号已绑定其他账号");
        }
        db.update("UPDATE phone_verifications SET consumed=TRUE WHERE user_id=? AND purpose='login' AND consumed=FALSE",user);
    }

    private Map<String,Object> lockUser(String user) {
        var row=db.queryForMap("SELECT username,password_hash,disabled FROM users WHERE id=? FOR UPDATE",user);
        Object disabled=row.get("disabled");
        if(Boolean.TRUE.equals(disabled)||"1".equals(String.valueOf(disabled))) throw new ApiException(403,"账号不可用");
        return row;
    }

}
