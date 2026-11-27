package cn.qinghe.campus.business;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.Map;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.validation.annotation.Validated;
import static cn.qinghe.campus.api.Security.principal;

@RestController @Validated @RequestMapping("/api/orders/{id}")
class OrderCommunicationController {
    record Message(@NotBlank @Size(max=500) String message,
                   @NotBlank @Pattern(regexp="[A-Za-z0-9_-]{8,64}") String requestKey) {}
    private final OrderCommunication communication;
    OrderCommunicationController(OrderCommunication communication){this.communication=communication;}

    @GetMapping("/contact")
    ResponseEntity<Map<String,String>> phone(HttpServletRequest request,@PathVariable String id){
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(communication.phone(principal(request),id));
    }

    @GetMapping("/courier-contact")
    ResponseEntity<Map<String,String>> courierPhone(HttpServletRequest request,@PathVariable String id){
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(communication.courierPhone(principal(request),id));
    }

    @GetMapping("/messages")
    ResponseEntity<Map<String,Object>> messages(HttpServletRequest request,@PathVariable String id,
        @RequestParam(defaultValue="9223372036854775807") @Min(1) long before){
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(communication.messages(principal(request),id,before));
    }

    @PostMapping("/messages") @ResponseStatus(HttpStatus.NO_CONTENT)
    void send(HttpServletRequest request,@PathVariable String id,@Valid @RequestBody Message message){
        communication.send(principal(request),id,message.requestKey(),message.message());
    }

    @GetMapping("/delivery-photo")
    ResponseEntity<Map<String,Object>> photo(HttpServletRequest request,@PathVariable String id){
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(communication.photo(principal(request),id));
    }
}
