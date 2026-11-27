package cn.qinghe.campus.wallet;

import cn.qinghe.campus.api.ApiException;
import cn.qinghe.campus.api.Security.Principal;
import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import static cn.qinghe.campus.api.Security.*;

@Service
public class WalletService {
    private record Balance(long recharge, long gift, long earnings) {}
    private static final String REQUEST_FIELDS = """
        r.id,r.user_id,r.kind,r.status,r.amount_cents,r.payment_reference,r.bank_reference,
        r.note,r.handled_by,r.requested_at,r.updated_at
        """;
    private final JdbcTemplate db;
    private final boolean enabled;
    private final boolean studentVerificationRequired;

    public WalletService(JdbcTemplate db, @Value("${app.wallet-enabled}") boolean enabled,
                         @Value("${app.student-verification-required}") boolean studentVerificationRequired) {
        this.db = db;
        this.enabled = enabled;
        this.studentVerificationRequired = studentVerificationRequired;
    }

    public boolean enabled() { return enabled; }

    public void requireEnabled() {
        if (!enabled) throw new ApiException(503,"钱包暂未开放");
    }

    @Transactional(readOnly=true)
    public Map<String,Object> overview(Principal actor) {
        requireEnabled();
        String user = actor.id();
        var balances = db.queryForList("SELECT recharge_cents,gift_cents,earnings_cents FROM wallet_balances WHERE user_id=?",user);
        Balance balance = balances.isEmpty() ? new Balance(0,0,0) : balance(balances.getFirst());
        var result = new LinkedHashMap<String,Object>();
        result.put("available_cents",balance.recharge()+balance.gift());
        result.put("recharge_cents",balance.recharge());
        result.put("gift_cents",balance.gift());
        result.put("earnings_cents",balance.earnings());
        result.put("can_withdraw", canWithdraw(actor));
        result.put("recharge_qr", rechargeQr());
        result.put("requests",db.queryForList("SELECT "+REQUEST_FIELDS+" FROM wallet_requests r WHERE r.user_id=? ORDER BY r.requested_at DESC,r.id DESC LIMIT 30",user));
        result.put("ledger",db.queryForList("SELECT kind,recharge_delta,gift_delta,earnings_delta,occurred_at FROM wallet_ledger WHERE user_id=? ORDER BY occurred_at DESC,id DESC LIMIT 30",user));
        return result;
    }

    @Transactional
    public void signupGift(String user) {
        requireEnabled();
        lockBalance(user);
        move(user,"signup_gift",user,0,1_000,0);
    }

    @Transactional
    public void charge(String user, String order, BigDecimal amount) {
        requireEnabled();
        long cents = cents(amount);
        Balance balance = lockBalance(user);
        if (balance.recharge()+balance.gift()<cents) throw new ApiException(409,"钱包余额不足，请先充值");
        long gift = Math.min(balance.gift(),cents);
        long recharge = cents-gift;
        move(user,"order_charge",order,-recharge,-gift,0);
        db.update("INSERT INTO wallet_order_charges(order_id,recharge_cents,gift_cents) VALUES(?,?,?)",order,recharge,gift);
    }

    @Transactional
    public boolean refundOrder(String user, String order) {
        var charges = db.queryForList("SELECT recharge_cents,gift_cents FROM wallet_order_charges WHERE order_id=?",order);
        if (charges.isEmpty()) return false;
        var charge = charges.getFirst();
        lockBalance(user);
        move(user,"order_refund",order,amount(charge,"recharge_cents"),amount(charge,"gift_cents"),0);
        return true;
    }

    @Transactional
    public void settleOrder(String rider, String order) {
        var charges = db.queryForList("SELECT recharge_cents+gift_cents AS rider_cents FROM wallet_order_charges WHERE order_id=?",order);
        if (charges.isEmpty()) return;
        long gross = amount(charges.getFirst(),"rider_cents");
        long commission = (gross+50)/100;
        lockBalance(rider);
        move(rider,"rider_earnings",order,0,0,gross);
        if (commission>0) move(rider,"platform_commission",order,0,0,-commission);
    }

    @Transactional
    public Map<String,Object> recharge(Principal actor, WalletInputs.Recharge input, String key) {
        requireEnabled();
        if (rechargeQr()==null) throw new ApiException(503,"管理员尚未设置充值收款码");
        return submit(actor.id(),"recharge",input.amountCents(),key,input.paymentReference().strip(),null);
    }

    @Transactional
    public Map<String,Object> withdraw(Principal actor, WalletInputs.Withdrawal input, String key) {
        requireEnabled();
        if (!canWithdraw(actor)) throw new ApiException(403,"只有骑手可申请提现");
        return submit(actor.id(),"withdrawal",input.amountCents(),key,null,WalletQr.normalize(input.qrImage()));
    }

    @Transactional(readOnly=true)
    public Map<String,Object> adminRequests(Principal actor, int offset) {
        requireAdmin(actor);
        var result = new LinkedHashMap<String,Object>();
        result.put("recharge_qr",rechargeQr());
        result.put("requests",db.queryForList("SELECT "+REQUEST_FIELDS+",u.display_name FROM wallet_requests r JOIN users u ON u.id=r.user_id "
            +"ORDER BY FIELD(r.status,'pending','processing','completed','rejected'),r.requested_at DESC,r.id DESC LIMIT 25 OFFSET ?",offset));
        return result;
    }

    @Transactional(readOnly=true)
    public Map<String,Object> adminRequest(Principal actor, String requestId) {
        requireAdmin(actor);
        return getRequest(requestId,actor.id(),false);
    }

    @Transactional
    public void saveRechargeQr(Principal actor, String qr) {
        requireAdmin(actor);
        db.update("UPDATE wallet_settings SET recharge_qr=? WHERE id=1",WalletQr.normalize(qr));
    }

    @Transactional
    public Map<String,Object> review(Principal actor, String requestId, WalletInputs.Review input) {
        requireAdmin(actor);
        String owner = (String)getRequest(requestId,null,false).get("user_id");
        lockBalance(owner);
        var request = db.queryForMap("SELECT kind,status,amount_cents,handled_by,bank_reference FROM wallet_requests WHERE id=? FOR UPDATE",requestId);
        boolean withdrawal = request.get("kind").equals("withdrawal");
        String status = (String)request.get("status");
        String reference = input.bankReference()==null ? "" : input.bankReference().strip();
        String note = input.note()==null ? "" : input.note().strip();
        long cents = amount(request,"amount_cents");
        switch (input.action()) {
            case "claim" -> {
                if (withdrawal && status.equals("processing") && actor.id().equals(request.get("handled_by"))) return getRequest(requestId,actor.id(),true);
                expect(withdrawal && status.equals("pending"));
                update(requestId,actor.id(),"processing",null,null);
            }
            case "approve" -> {
                expect(!withdrawal);
                if (status.equals("completed") && reference.equals(request.get("bank_reference"))) return getRequest(requestId,actor.id(),true);
                expect(status.equals("pending"));
                requireReference(reference);
                update(requestId,actor.id(),"completed",reference,note);
                move(owner,"recharge",requestId,cents,0,0);
            }
            case "paid" -> {
                expect(withdrawal);
                if (status.equals("completed") && reference.equals(request.get("bank_reference"))) return getRequest(requestId,actor.id(),true);
                expect(status.equals("processing") && actor.id().equals(request.get("handled_by")));
                requireReference(reference);
                update(requestId,actor.id(),"completed",reference,note);
                move(owner,"withdrawal_paid",requestId,0,0,0);
            }
            case "reject" -> {
                if (status.equals("rejected")) return getRequest(requestId,actor.id(),true);
                expect(status.equals("pending") || (withdrawal && status.equals("processing") && actor.id().equals(request.get("handled_by"))));
                if (note.isEmpty()) throw new ApiException(422,"请填写驳回原因");
                update(requestId,actor.id(),"rejected",null,note);
                if (withdrawal) move(owner,"withdrawal_release",requestId,0,0,cents);
            }
            default -> throw new ApiException(422,"无效的审核操作");
        }
        return getRequest(requestId,actor.id(),true);
    }

    private Map<String,Object> submit(String user, String kind, long amount, String key, String reference, String qr) {
        if (key==null || !key.matches("[A-Za-z0-9_-]{8,64}")) throw new ApiException(422,"无效的钱包请求编号");
        Balance balance = lockBalance(user);
        String requestHash = hash(amount+"\n"+(reference==null?qr:reference));
        var previous = db.queryForList("SELECT id,request_hash FROM wallet_requests WHERE user_id=? AND kind=? AND request_key=? FOR UPDATE",user,kind,key);
        if (!previous.isEmpty()) {
            var row = previous.getFirst();
            if (!requestHash.equals(row.get("request_hash"))) throw new ApiException(409,"同一申请编号不能用于不同申请");
            return getRequest((String)row.get("id"),null,false);
        }
        if (kind.equals("withdrawal") && balance.earnings()<amount) throw new ApiException(409,"可提现余额不足");
        String requestId = id();
        double time = now();
        db.update("INSERT INTO wallet_requests(id,user_id,kind,amount_cents,request_key,request_hash,payment_reference,payout_qr,requested_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
            requestId,user,kind,amount,key,requestHash,reference,qr,time,time);
        if (kind.equals("withdrawal")) move(user,"withdrawal_hold",requestId,0,0,-amount);
        return getRequest(requestId,null,false);
    }

    private void update(String request, String admin, String state, String reference, String note) {
        try {
            db.update("UPDATE wallet_requests SET status=?,handled_by=?,bank_reference=?,note=?,updated_at=?,payout_qr=CASE WHEN ? IN ('completed','rejected') THEN NULL ELSE payout_qr END WHERE id=?",
                state,admin,reference,note,now(),state,request);
        } catch (DuplicateKeyException error) {
            throw new ApiException(409,"该实际交易单号已用于钱包入账或提现");
        }
    }

    private void requireAdmin(Principal actor) {
        requireEnabled();
        if (!actor.role().equals("admin")) throw new ApiException(403,"需要管理员权限");
    }

    private static void requireReference(String reference) {
        if (reference.isEmpty()) throw new ApiException(422,"请填写实际到账或打款的交易单号");
    }

    private static void expect(boolean permitted) {
        if (!permitted) throw new ApiException(409,"申请状态已变化或由其他管理员处理，请刷新");
    }

    private boolean canWithdraw(Principal actor) {
        return db.queryForObject("""
            SELECT EXISTS(SELECT 1 FROM users u LEFT JOIN student_identities s ON s.user_id=u.id
            WHERE u.id=? AND (u.role='courier' OR s.courier_approved=TRUE)
              AND (? OR (u.student_number IS NOT NULL AND u.courier_full_name IS NOT NULL)))
            """,Boolean.class,actor.id(),!studentVerificationRequired);
    }

    private String rechargeQr() {
        return db.queryForObject("SELECT recharge_qr FROM wallet_settings WHERE id=1",String.class);
    }

    private Map<String,Object> getRequest(String id, String admin, boolean current) {
        String base="SELECT "+REQUEST_FIELDS+",(SELECT u.display_name FROM users u WHERE u.id=r.user_id) AS display_name";
        String suffix=" FROM wallet_requests r WHERE r.id=?"+(current?" FOR UPDATE":"");
        var requests=admin==null
            ? db.queryForList(base+suffix,id)
            : db.queryForList(base+",CASE WHEN r.status='processing' AND r.handled_by=? THEN r.payout_qr END AS payout_qr"+suffix,admin,id);
        if (requests.isEmpty()) throw new ApiException(404,"钱包申请不存在");
        return requests.getFirst();
    }

    private Balance lockBalance(String user) {
        db.update("INSERT INTO wallet_balances(user_id) VALUES(?) ON DUPLICATE KEY UPDATE user_id=wallet_balances.user_id",user);
        return balance(db.queryForMap("SELECT recharge_cents,gift_cents,earnings_cents FROM wallet_balances WHERE user_id=? FOR UPDATE",user));
    }

    private void move(String user, String kind, String reference, long recharge, long gift, long earnings) {
        db.update("UPDATE wallet_balances SET recharge_cents=recharge_cents+?,gift_cents=gift_cents+?,earnings_cents=earnings_cents+? WHERE user_id=?",
            recharge,gift,earnings,user);
        db.update("INSERT INTO wallet_ledger(id,user_id,kind,ref_id,recharge_delta,gift_delta,earnings_delta,occurred_at) VALUES(?,?,?,?,?,?,?,?)",
            id(),user,kind,reference,recharge,gift,earnings,now());
    }

    private static Balance balance(Map<String,Object> row) {
        return new Balance(amount(row,"recharge_cents"),amount(row,"gift_cents"),amount(row,"earnings_cents"));
    }

    private static long amount(Map<String,Object> row, String column) {
        return ((Number)row.get(column)).longValue();
    }

    private static long cents(BigDecimal amount) {
        return amount.movePointRight(2).longValueExact();
    }
}
