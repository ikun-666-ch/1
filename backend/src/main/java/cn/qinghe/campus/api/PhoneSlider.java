package cn.qinghe.campus.api;

import jakarta.validation.constraints.*;
import java.awt.*;
import java.awt.geom.Path2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import javax.imageio.ImageIO;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

@Service
class PhoneSlider {
    record Proof(@NotBlank @Pattern(regexp="1[3-9][0-9]{9}") String phone,
                 @NotNull @Pattern(regexp="[a-f0-9]{32}") String challengeId,
                 @NotNull @Min(0) @Max(244) Integer sliderPosition) {}

    private static final SecureRandom RANDOM=new SecureRandom();
    private static final int WIDTH=280, HEIGHT=100, PIECE=36, TOP=32;
    private final JdbcTemplate db;
    private final PhoneCodes codes;
    private final TransactionTemplate transaction;
    PhoneSlider(JdbcTemplate db,PhoneCodes codes,TransactionTemplate transaction){
        this.db=db;this.codes=codes;this.transaction=transaction;
    }

    Map<String,Object> issue(String scope,String number){
        codes.requireConfigured();
        int position=48+RANDOM.nextInt(175);
        var source=new BufferedImage(WIDTH,HEIGHT,BufferedImage.TYPE_INT_RGB);
        var surface=source.createGraphics();
        surface.setRenderingHint(RenderingHints.KEY_ANTIALIASING,RenderingHints.VALUE_ANTIALIAS_ON);
        surface.setPaint(new GradientPaint(0,0,new Color(0x123e4c),WIDTH,HEIGHT,new Color(0x70b974)));
        surface.fillRect(0,0,WIDTH,HEIGHT);
        for(int i=0;i<60;i++){
            surface.setColor(new Color(RANDOM.nextInt(256),RANDOM.nextInt(256),RANDOM.nextInt(256),80+RANDOM.nextInt(100)));
            surface.fillOval(RANDOM.nextInt(WIDTH)-10,RANDOM.nextInt(HEIGHT)-10,8+RANDOM.nextInt(45),8+RANDOM.nextInt(45));
        }
        var shape=new Path2D.Double();
        shape.moveTo(3,3);shape.lineTo(12,3);shape.curveTo(13,-1,22,-1,23,3);shape.lineTo(32,3);
        shape.lineTo(32,12);shape.curveTo(37,12,37,22,32,22);shape.lineTo(32,32);
        shape.lineTo(22,32);shape.curveTo(21,26,13,26,12,32);shape.lineTo(3,32);shape.closePath();
        var piece=new BufferedImage(PIECE,PIECE,BufferedImage.TYPE_INT_ARGB);
        var clip=piece.createGraphics();
        clip.setClip(shape);
        clip.drawImage(source,-position,-TOP,null);
        clip.dispose();
        surface.translate(position,TOP);
        surface.setColor(new Color(6,29,24,165));surface.fill(shape);
        surface.setColor(new Color(255,255,255,200));surface.draw(shape);
        surface.dispose();
        String id=storeChallenge(scope,number,position);
        return Map.of("id",id,"background",png(source),"piece",png(piece));
    }

    private String storeChallenge(String scope,String number,int position) {
        long now=Instant.now().getEpochSecond();
        String id=Security.id();
        // Only the challenge insert and quota check hold the database mutex.
        transaction.executeWithoutResult(status->{
            db.queryForObject("SELECT id FROM phone_sms_limits WHERE id=1 FOR UPDATE",Integer.class);
            db.update("DELETE FROM phone_slider_challenges WHERE expires_at<=?",now);
            if(db.queryForObject("SELECT COUNT(*) FROM phone_slider_challenges",Integer.class)>=600)
                throw new ApiException(429,"滑块请求过多，请稍后再试");
            db.update("INSERT INTO phone_slider_challenges(id,context_hash,position,expires_at) VALUES(?,?,?,?)",
                id,context(scope,number),position,now+120);
        });
        return id;
    }

    @Transactional(noRollbackFor=ApiException.class)
    public void verify(String scope,Proof proof) {
        var rows=db.queryForList("SELECT position FROM phone_slider_challenges WHERE id=? AND context_hash=? AND expires_at>? FOR UPDATE",
            proof.challengeId(),context(scope,proof.phone()),Instant.now().getEpochSecond());
        if(rows.isEmpty())throw new ApiException(422,"滑块已失效，请重新获取");
        db.update("DELETE FROM phone_slider_challenges WHERE id=?",proof.challengeId());
        int target=((Number)rows.getFirst().get("position")).intValue();
        if(Math.abs(proof.sliderPosition()-target)>4)
            throw new ApiException(422,"滑块未对齐，请重试");
    }

    private static String context(String scope,String number){return Security.hash(scope+":"+number);}
    private static String png(BufferedImage image){
        try{
            var bytes=new ByteArrayOutputStream();
            ImageIO.write(image,"png",bytes);
            return "data:image/png;base64,"+Base64.getEncoder().encodeToString(bytes.toByteArray());
        }catch(IOException e){throw new IllegalStateException(e);}
    }
}
