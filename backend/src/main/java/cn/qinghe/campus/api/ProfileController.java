package cn.qinghe.campus.api;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import static cn.qinghe.campus.api.Security.principal;

@RestController
@RequestMapping("/api/profile")
class ProfileController {
    private final ProfileService profile;
    private final PhoneSlider slider;

    ProfileController(ProfileService profile,PhoneSlider slider) { this.profile=profile;this.slider=slider; }

    record StudentNumber(@NotBlank @Pattern(regexp="[0-9]{14}") String studentNumber,
                         @Size(max=50) String fullName) {}
    record Name(@NotBlank @Size(max=50) String displayName) {}
    record Password(@NotBlank @Size(max=128) String currentPassword,
                    @NotBlank @Size(min=6,max=128) String newPassword) {}
    record Phone(@NotBlank @Pattern(regexp="1[3-9][0-9]{9}") String phone) {}
    record PhoneCode(@NotBlank @Pattern(regexp="1[3-9][0-9]{9}") String phone,
                     @NotBlank @Pattern(regexp="[0-9]{6}") String code) {}

    @GetMapping
    Map<String,Object> get(HttpServletRequest request) { return profile.get(principal(request).id()); }

    @PutMapping("/student-number")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void studentNumber(HttpServletRequest request,@Valid @RequestBody StudentNumber body){
        profile.saveStudentNumber(principal(request),body.studentNumber(),body.fullName());
    }

    @PutMapping("/name")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void name(HttpServletRequest request,@Valid @RequestBody Name body) {
        profile.changeName(principal(request).id(),body.displayName());
    }

    @PutMapping("/password")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void password(HttpServletRequest request,@Valid @RequestBody Password body) {
        profile.changePassword(principal(request).id(),body.currentPassword(),body.newPassword(),request.getHeader("Authorization").substring(7));
    }

    @PostMapping("/phone/challenge")
    Map<String,Object> challenge(HttpServletRequest request,@Valid @RequestBody Phone body) {
        return slider.issue("binding:"+principal(request).id(),body.phone());
    }

    @PostMapping("/phone/code")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void sendCode(HttpServletRequest request,@Valid @RequestBody PhoneSlider.Proof body) {
        slider.verify("binding:"+principal(request).id(),body);
        profile.sendCode(principal(request).id(),body.phone());
    }

    @PutMapping("/phone")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void phone(HttpServletRequest request,@Valid @RequestBody PhoneCode body) {
        profile.bindPhone(principal(request).id(),body.phone(),body.code());
    }
}
