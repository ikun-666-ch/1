package cn.qinghe.campus.business;

import cn.qinghe.campus.api.ApiException;
import cn.qinghe.campus.api.Security.Principal;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.util.Base64;
import java.util.Collections;
import java.util.Map;
import java.util.Set;
import static cn.qinghe.campus.api.Security.now;

@Service
class OrderCommunication {
    private static final Set<String> CONTACT_STATES=Set.of("accepted","picked","delivering");
    private static final Set<String> CHAT_STATES=Set.of("accepted","picked","delivering","delivered");
    private final JdbcTemplate db;

    OrderCommunication(JdbcTemplate db){this.db=db;}

    private Map<String,Object> participant(Principal actor,String id,boolean locked){
        var rows=db.queryForList("SELECT owner_id,courier_id,status FROM delivery_orders WHERE id=?"+(locked?" FOR UPDATE":""),id);
        if(rows.isEmpty())throw new ApiException(404,"订单不存在");
        var order=rows.getFirst();
        if(!actor.id().equals(order.get("owner_id"))&&!actor.id().equals(order.get("courier_id")))
            throw new ApiException(404,"订单不存在");
        return order;
    }

    @Transactional(readOnly=true)
    public Map<String,String> phone(Principal actor,String id){
        var order=participant(actor,id,false);
        if(!actor.id().equals(order.get("courier_id"))||!CONTACT_STATES.contains(order.get("status")))
            throw new ApiException(403,"仅配送中的本单骑手可呼叫用户");
        return verifiedPhone(order.get("owner_id"),"用户");
    }

    @Transactional(readOnly=true)
    public Map<String,String> courierPhone(Principal actor,String id){
        var order=participant(actor,id,false);
        if(!actor.id().equals(order.get("owner_id")) || order.get("courier_id")==null || !CONTACT_STATES.contains(order.get("status")))
            throw new ApiException(403,"仅配送期间的下单用户可呼叫本单骑手");
        return verifiedPhone(order.get("courier_id"),"骑手");
    }

    private Map<String,String> verifiedPhone(Object userId,String role){
        var numbers=db.queryForList("SELECT phone FROM users WHERE id=? AND phone_verified_at IS NOT NULL AND disabled=FALSE",String.class,userId);
        if(numbers.isEmpty()||numbers.getFirst()==null)throw new ApiException(409,role+"暂无可用的已验证手机号，可通过订单聊天联系");
        return Map.of("phone",numbers.getFirst());
    }

    @Transactional(readOnly=true)
    public Map<String,Object> messages(Principal actor,String id,long before){
        var order=participant(actor,id,false);
        var rows=db.queryForList("""
            SELECT m.id,m.message,m.created_at,(m.sender_id=?) AS mine,
                CASE WHEN m.sender_id=? THEN u.display_name ELSE u.courier_full_name END AS sender_name
            FROM order_messages m JOIN users u ON u.id=m.sender_id
            WHERE order_id=? AND (sender_id=? OR recipient_id=?) AND m.id<?
            ORDER BY m.id DESC LIMIT 51
            """,actor.id(),order.get("owner_id"),id,actor.id(),actor.id(),before);
        boolean hasOlder=rows.size()>50;
        if(hasOlder)rows.removeLast();
        Collections.reverse(rows);
        for(var row:rows){
            var mine=row.get("mine");
            row.put("mine",Boolean.TRUE.equals(mine)||mine instanceof Number n&&n.intValue()==1);
        }
        var people=db.queryForMap("""
            SELECT customer.display_name AS customer_name, rider.courier_full_name AS courier_name,
                   CASE WHEN rider.disabled=FALSE AND rider.phone IS NOT NULL AND rider.phone_verified_at IS NOT NULL THEN 1 ELSE 0 END AS callable
            FROM users customer LEFT JOIN users rider ON rider.id=? WHERE customer.id=?
            """,order.get("courier_id"),order.get("owner_id"));
        boolean canCall=actor.id().equals(order.get("owner_id")) && CONTACT_STATES.contains(order.get("status"))
            && ((Number)people.remove("callable")).intValue()==1;
        return Map.of("participants",people,"can_call_courier",canCall,"items",rows,"has_older",hasOlder,"can_send",order.get("courier_id")!=null&&CHAT_STATES.contains(order.get("status")));
    }

    @Transactional
    public void send(Principal actor,String id,String key,String input){
        var order=participant(actor,id,true);
        String message=input.strip();
        String recipient=(String)(actor.id().equals(order.get("owner_id"))?order.get("courier_id"):order.get("owner_id"));
        var previous=db.queryForList("SELECT message,recipient_id FROM order_messages WHERE order_id=? AND sender_id=? AND request_key=?",id,actor.id(),key);
        if(!previous.isEmpty()){
            if(!message.equals(previous.getFirst().get("message"))||!java.util.Objects.equals(recipient,previous.getFirst().get("recipient_id")))
                throw new ApiException(409,"聊天状态已变化，请刷新后重新发送");
            return;
        }
        if(recipient==null||!CHAT_STATES.contains(order.get("status")))throw new ApiException(409,"当前订单暂不能发送消息");
        db.update("INSERT INTO order_messages(order_id,sender_id,recipient_id,request_key,message,created_at) VALUES(?,?,?,?,?,?)",
            id,actor.id(),recipient,key,message,now());
    }

    @Transactional(readOnly=true)
    public Map<String,Object> photo(Principal actor,String id){
        participant(actor,id,false);
        var rows=db.queryForList("SELECT jpeg,created_at FROM order_delivery_photos WHERE order_id=?",id);
        if(rows.isEmpty())throw new ApiException(404,"这笔订单没有送达照片");
        var photo=rows.getFirst();
        return Map.of("image","data:image/jpeg;base64,"+Base64.getEncoder().encodeToString((byte[])photo.get("jpeg")),
            "created_at",photo.get("created_at"));
    }
}
