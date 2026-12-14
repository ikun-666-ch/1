package cn.qinghe.campus.business;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.*;
import java.util.Map;
import static cn.qinghe.campus.api.Security.principal;

/** Customer namespace always scopes records to their owner, including admin accounts. */
@RestController @Validated @RequestMapping("/api/customer")
public class CustomerController {
    private final DispatchService service;
    public CustomerController(DispatchService service){this.service=service;}
    @GetMapping("/summary") public Map<String,Object> summary(HttpServletRequest r){return service.customerSummary(principal(r));}
    @Operation(summary = "分页查看本人的订单")
    @GetMapping("/orders")
    public CustomerOrderPage orders(HttpServletRequest request,
                                    @RequestParam(defaultValue = "10") @Min(1) @Max(100) int limit,
                                    @RequestParam(defaultValue = "0") @Min(0) int offset,
                                    @Parameter(description = "active 包含已付款待分配和取送中的订单",
                                        schema = @Schema(allowableValues = {
                                            "all", "unpaid", "active", "delivered", "completed", "cancelled"
                                        }))
                                    @RequestParam(defaultValue = "all") String filter) {
        return service.customerOrders(principal(request), limit, offset, filter);
    }
    @Operation(summary = "核算当前取送点的报价")
    @PostMapping("/orders/quote") public Map<String,Object> quote(@Valid @RequestBody BusinessInputs.OrderInput input){return service.quote(input);}
    @Operation(summary = "创建未付款订单；同一用户必须使用下单幂等键")
    @PostMapping("/orders") @ResponseStatus(org.springframework.http.HttpStatus.CREATED)
    public Map<String,Object> create(HttpServletRequest r,@Parameter(required=true, description="8 到 64 位字母、数字、下划线或连字符") @RequestHeader(value="Idempotency-Key",required=false) String key,@Valid @RequestBody BusinessInputs.OrderInput input){return service.create(principal(r),key,input);}
    @GetMapping("/order-requests/{key}") public Map<String,Object> lookup(HttpServletRequest r,@PathVariable String key){return service.customerRequest(principal(r),key);}
    @GetMapping("/orders/{id}") public Map<String,Object> detail(HttpServletRequest r,@PathVariable String id){return service.customerDetail(principal(r),id);}
    @GetMapping("/orders/{id}/tracking") public Map<String,Object> tracking(HttpServletRequest r,@PathVariable String id){return service.customerTracking(principal(r),id);}
    @PostMapping("/orders/{id}/pay") public Map<String,Object> walletPay(HttpServletRequest r,@PathVariable String id){return service.customerWalletPay(principal(r),id);}
    @PostMapping("/orders/{id}/mock-pay") public Map<String,Object> pay(HttpServletRequest r,@PathVariable String id){return service.customerPay(principal(r),id);}
    @PostMapping("/orders/{id}/cancel") public Map<String,Object> cancel(HttpServletRequest r,@PathVariable String id,@Valid @RequestBody BusinessInputs.Cancel input){return service.customerCancel(principal(r),id,input.reason());}
    @PostMapping("/orders/{id}/confirm") public Map<String,Object> confirm(HttpServletRequest r,@PathVariable String id){return service.customerConfirm(principal(r),id);}
    @PostMapping("/orders/{id}/reviews") @ResponseStatus(org.springframework.http.HttpStatus.CREATED)
    public Map<String,Object> review(HttpServletRequest r,@PathVariable String id,@Valid @RequestBody BusinessInputs.Review input){return service.customerReview(principal(r),id,input);}
}
