package cn.qinghe.campus.wallet;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.*;

import static cn.qinghe.campus.api.Security.principal;

@RestController
@Validated
public class WalletController {
    private final WalletService wallet;

    public WalletController(WalletService wallet) { this.wallet = wallet; }

    @GetMapping("/api/wallet")
    public Map<String,Object> overview(HttpServletRequest request) {
        return wallet.overview(principal(request));
    }

    @PostMapping("/api/wallet/recharges")
    public Map<String,Object> recharge(HttpServletRequest request, @Valid @RequestBody WalletInputs.Recharge input,
                                      @RequestHeader("Idempotency-Key") String key) {
        return wallet.recharge(principal(request),input,key);
    }

    @PostMapping("/api/wallet/withdrawals")
    public Map<String,Object> withdraw(HttpServletRequest request, @Valid @RequestBody WalletInputs.Withdrawal input,
                                      @RequestHeader("Idempotency-Key") String key) {
        return wallet.withdraw(principal(request),input,key);
    }

    @GetMapping("/api/admin/wallet")
    public Map<String,Object> requests(HttpServletRequest request,
                                      @RequestParam(defaultValue="0") @Min(0) @Max(100000) int offset) {
        return wallet.adminRequests(principal(request),offset);
    }

    @GetMapping("/api/admin/wallet/requests/{id}")
    public Map<String,Object> request(HttpServletRequest request, @PathVariable String id) {
        return wallet.adminRequest(principal(request),id);
    }

    @PostMapping("/api/admin/wallet/requests/{id}/review")
    public Map<String,Object> review(HttpServletRequest request, @PathVariable String id, @Valid @RequestBody WalletInputs.Review input) {
        return wallet.review(principal(request),id,input);
    }

    @PutMapping("/api/admin/wallet/recharge-qr")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void rechargeQr(HttpServletRequest request, @Valid @RequestBody WalletInputs.RechargeQr input) {
        wallet.saveRechargeQr(principal(request),input.qrImage());
    }
}
