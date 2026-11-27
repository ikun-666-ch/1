package cn.qinghe.campus.business;

import cn.qinghe.campus.planner.Models.Kind;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.*;
import java.util.*;
import static cn.qinghe.campus.api.Security.principal;

@RestController @Validated
public class BusinessController {
    private final DispatchService service;
    public BusinessController(DispatchService service){this.service=service;}
    @PostMapping("/api/orders/quote") public Map<String,Object> quote(@Valid @RequestBody BusinessInputs.OrderInput input){return service.quote(input);}
    @PostMapping("/api/orders") @ResponseStatus(org.springframework.http.HttpStatus.CREATED)
    public Map<String,Object> create(HttpServletRequest r,@RequestHeader(value="Idempotency-Key",required=false) String key,@Valid @RequestBody BusinessInputs.OrderInput input){return service.create(principal(r),key,input);}
    @GetMapping("/api/orders") public Map<String,Object> orders(HttpServletRequest r,@RequestParam(defaultValue="20") @Min(1) @Max(100) int limit,@RequestParam(defaultValue="0") @Min(0) int offset,@RequestParam(required=false) String status,@RequestParam(required=false) @Size(max=100) String q){return service.orders(principal(r),limit,offset,status,q);}
    @GetMapping("/api/orders/{id}") public Map<String,Object> detail(HttpServletRequest r,@PathVariable String id){return service.detail(principal(r),id);}
    @PostMapping("/api/orders/{id}/mock-pay") public Map<String,Object> pay(HttpServletRequest r,@PathVariable String id){return service.pay(principal(r),id);}
    @PostMapping("/api/orders/{id}/cancel") public Map<String,Object> cancel(HttpServletRequest r,@PathVariable String id,@Valid @RequestBody BusinessInputs.Cancel input){return service.cancel(principal(r),id,input.reason());}
    @PostMapping("/api/orders/{id}/pickup/check") public Map<String,Object> checkPickup(HttpServletRequest r,@PathVariable String id){return service.checkStop(principal(r),id,Kind.PICKUP);}
    @PostMapping("/api/orders/{id}/pickup") public Map<String,Object> pickup(HttpServletRequest r,@PathVariable String id,@Valid @RequestBody(required=false) BusinessInputs.StopConfirmation body){return service.stop(principal(r),id,Kind.PICKUP,body);}
    @PostMapping("/api/orders/{id}/start-delivery") public Map<String,Object> start(HttpServletRequest r,@PathVariable String id){return service.startDelivery(principal(r),id);}
    @PostMapping("/api/orders/{id}/deliver/check") public Map<String,Object> checkDelivery(HttpServletRequest r,@PathVariable String id){return service.checkStop(principal(r),id,Kind.DELIVERY);}
    @PostMapping("/api/orders/{id}/deliver") public Map<String,Object> deliver(HttpServletRequest r,@PathVariable String id,@Valid @RequestBody(required=false) BusinessInputs.StopConfirmation body){return service.stop(principal(r),id,Kind.DELIVERY,body);}
    @PostMapping("/api/orders/{id}/confirm") public Map<String,Object> confirm(HttpServletRequest r,@PathVariable String id){return service.confirm(principal(r),id);}
    @PostMapping("/api/orders/{id}/reviews") @ResponseStatus(org.springframework.http.HttpStatus.CREATED)
    public Map<String,Object> review(HttpServletRequest r,@PathVariable String id,@Valid @RequestBody BusinessInputs.Review input){return service.review(principal(r),id,input);}
    @PostMapping("/api/couriers/me/location") public Map<String,Object> location(HttpServletRequest r,@Valid @RequestBody BusinessInputs.Location input){return service.location(principal(r),input);}
    @PostMapping("/api/couriers/me/availability") public Map<String,Object> availability(HttpServletRequest r,@Valid @RequestBody BusinessInputs.Availability input){return service.availability(principal(r),input.online());}
    @GetMapping("/api/couriers/me/tasks") public Map<String,Object> tasks(HttpServletRequest r){return service.tasks(principal(r));}
    @GetMapping("/api/couriers/me/route") public Map<String,Object> route(HttpServletRequest r,@RequestParam(defaultValue="wgs84") String coordinate_system){return service.route(principal(r),principal(r).id(),coordinate_system);}
    @GetMapping("/api/pois") public Map<String,Object> pois(@RequestParam(defaultValue="wgs84") String coordinate_system){return service.pois(coordinate_system);}
    @GetMapping("/api/admin/pois") public Map<String,Object> adminPois(){return service.pois("wgs84");}
    @PutMapping("/api/admin/pois") public Map<String,Object> savePoi(HttpServletRequest r,@Valid @RequestBody BusinessInputs.Poi input){return service.savePoi(principal(r),input);}
    @GetMapping("/api/admin/settings") public Map<String,Object> settings(){return service.settings();}
    @PutMapping("/api/admin/settings") public Map<String,Object> settings(HttpServletRequest r,@Valid @RequestBody BusinessInputs.Settings input){return service.saveSettings(principal(r),input);}
    @GetMapping("/api/admin/couriers") public Map<String,Object> couriers(){return service.couriers();}
    @GetMapping("/api/admin/couriers/{id}/route") public Map<String,Object> courierRoute(HttpServletRequest r,@PathVariable String id,@RequestParam(defaultValue="wgs84") String coordinate_system){return service.route(principal(r),id,coordinate_system);}
    @PostMapping("/api/admin/dispatch/replan") public Map<String,Object> replan(HttpServletRequest r){return service.replan(principal(r));}
    @GetMapping("/api/admin/dispatch/routes") public Map<String,Object> routes(HttpServletRequest r){return service.allRoutes(principal(r));}
    @PostMapping("/api/admin/couriers/{id}/offline") public Map<String,Object> offline(HttpServletRequest r,@PathVariable String id,@Valid @RequestBody BusinessInputs.Offline input){return service.forceOffline(principal(r),id,input.reason());}
    @GetMapping("/api/admin/users") public Map<String,Object> users(@RequestParam(defaultValue="20") @Min(1) @Max(100) int limit,@RequestParam(defaultValue="0") @Min(0) int offset,@RequestParam(required=false) @Size(max=100) String q){return service.users(limit,offset,q);}
    @GetMapping("/api/admin/users/{id}") public Map<String,Object> user(@PathVariable String id){return service.user(id);}
    @PutMapping("/api/admin/users/{id}/state") public Map<String,Object> account(HttpServletRequest r,@PathVariable String id,@Valid @RequestBody BusinessInputs.AccountState input){return service.setAccountState(principal(r),id,input.disabled(),input.reason());}

    @PostMapping("/api/couriers/me/offers/{id}/claim") public Map<String,Object> claim(HttpServletRequest r,@PathVariable String id){return service.claim(principal(r),id);}
    @GetMapping("/api/couriers/me/dashboard") public Map<String,Object> riderDashboard(HttpServletRequest r){return service.riderDashboard(principal(r));}
    @GetMapping("/api/couriers/me/history") public Map<String,Object> riderHistory(HttpServletRequest r,@RequestParam(defaultValue="10") @Min(1) @Max(100) int limit,@RequestParam(defaultValue="0") @Min(0) int offset,@RequestParam(defaultValue="all") String status){return service.riderHistory(principal(r),limit,offset,status);}

}
