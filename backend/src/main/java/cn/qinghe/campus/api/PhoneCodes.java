package cn.qinghe.campus.api;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Locale;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import static cn.qinghe.campus.api.Security.id;

@Service
class PhoneCodes {
    enum Purpose {
        BINDING, LOGIN;
        String value(){return name().toLowerCase(Locale.ROOT);}
        ApiException invalid(){
            return this==LOGIN ? new ApiException(401,"手机号或验证码无效，请检查手机号是否已绑定，或重新获取验证码")
                : new ApiException(422,"验证码无效或已过期");
        }
    }

    private static final SecureRandom RANDOM=new SecureRandom();
    private static final int TTL_SECONDS=300;
    private final JdbcTemplate db;
    private final IhuyiSms sms;
    private final TransactionTemplate transaction;

    PhoneCodes(JdbcTemplate db, IhuyiSms sms, TransactionTemplate transaction) {
        this.db=db;
        this.sms=sms;
        this.transaction=transaction;
    }

    boolean configured(){return sms.configured();}

    void requireConfigured(){
        if(!configured()) throw new ApiException(503,"短信服务尚未配置，请使用账号密码登录");
    }

    void send(String owner,String phone,Purpose purpose) {
        requireConfigured();
        String code=String.format(Locale.ROOT,"%06d",RANDOM.nextInt(1_000_000));
        String request=id();
        boolean reserved=Boolean.TRUE.equals(transaction.execute(status->{
            db.queryForObject("SELECT id FROM phone_sms_limits WHERE id=1 FOR UPDATE",Integer.class);
            var users=owner==null
                ? db.queryForList("SELECT id FROM users WHERE phone=? AND phone_verified_at IS NOT NULL AND disabled=FALSE FOR UPDATE",phone)
                : db.queryForList("SELECT id FROM users WHERE id=? AND disabled=FALSE FOR UPDATE",owner);
            if(users.isEmpty()){
                if(owner!=null)throw new ApiException(403,"账号不可用");
                return false;
            }
            String user=(String)users.getFirst().get("id");
            long now=Instant.now().getEpochSecond();
            db.update("DELETE FROM phone_verifications WHERE created_at<?",now-86_400);
            int recent=db.queryForObject("SELECT COUNT(*) FROM phone_verifications WHERE (user_id=? OR phone=?) AND created_at>?",Integer.class,user,phone,now-60);
            if(recent>0||daily("user_id",user)>=5||daily("phone",phone)>=5||
                db.queryForObject("SELECT COUNT(*) FROM phone_verifications",Integer.class)>=200)
                throw new ApiException(429,"验证码发送过于频繁，请稍后重试");
            db.update("UPDATE phone_verifications SET consumed=TRUE WHERE user_id=? AND purpose=? AND consumed=FALSE",user,purpose.value());
            db.update("""
                INSERT INTO phone_verifications(id,user_id,phone,purpose,code_hash,created_at,expires_at)
                VALUES(?,?,?,?,?,?,?)
                """,request,user,phone,purpose.value(),codeHash(request,phone,code),now,now+TTL_SECONDS);
            return true;
        }));
        if(reserved){
            sms.send(phone,code);
            db.update("UPDATE phone_verifications SET sent=TRUE WHERE id=?",request);
        }
    }

    // Call with the account row locked so attempts and consumption are committed exactly once.
    void consume(String user,String phone,String code,Purpose purpose) {
        requireConfigured();
        var rows=db.queryForList("""
            SELECT id,code_hash,failed_attempts FROM phone_verifications
            WHERE user_id=? AND phone=? AND purpose=? AND sent=TRUE AND consumed=FALSE AND expires_at>?
            ORDER BY created_at DESC LIMIT 1 FOR UPDATE
            """,user,phone,purpose.value(),Instant.now().getEpochSecond());
        if(rows.isEmpty())throw purpose.invalid();
        var row=rows.getFirst();
        String request=(String)row.get("id");
        byte[] expected=HexFormat.of().parseHex((String)row.get("code_hash"));
        byte[] actual=HexFormat.of().parseHex(codeHash(request,phone,code));
        if(!MessageDigest.isEqual(expected,actual)){
            int failures=((Number)row.get("failed_attempts")).intValue()+1;
            db.update("UPDATE phone_verifications SET failed_attempts=?,consumed=? WHERE id=?",failures,failures>=5,request);
            throw purpose.invalid();
        }
        db.update("UPDATE phone_verifications SET consumed=TRUE WHERE id=?",request);
    }

    private int daily(String column,String value) {
        return db.queryForObject("SELECT COUNT(*) FROM phone_verifications WHERE "+column+"=?",Integer.class,value);
    }

    private String codeHash(String request,String phone,String code) {
        try{
            var mac=Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(sms.signingKey().getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
            return HexFormat.of().formatHex(mac.doFinal((request+":"+phone+":"+code).getBytes(StandardCharsets.UTF_8)));
        }catch(GeneralSecurityException error){throw new IllegalStateException(error);}
    }
}
