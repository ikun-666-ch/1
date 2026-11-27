package cn.qinghe.campus.api;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/auth/phone")
class PhoneAuthController {
    private final PhoneCodes codes;
    private final IdentityService identity;
    private final PhoneSlider slider;

    PhoneAuthController(PhoneCodes codes, IdentityService identity, PhoneSlider slider) {
        this.codes=codes;
        this.identity=identity;
        this.slider=slider;
    }

    record Phone(@NotBlank @Pattern(regexp="1[3-9][0-9]{9}") String phone) {}
    record Login(@NotBlank @Pattern(regexp="1[3-9][0-9]{9}") String phone,
                 @NotBlank @Pattern(regexp="[0-9]{6}") String code) {}

    @PostMapping("/challenge")
    Map<String,Object> challenge(@Valid @RequestBody Phone input) {
        return slider.issue("login",input.phone());
    }

    @PostMapping("/code")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void code(@Valid @RequestBody PhoneSlider.Proof input) {
        slider.verify("login",input);
        codes.send(null,input.phone(),PhoneCodes.Purpose.LOGIN);
    }

    @PostMapping("/login")
    Map<String,Object> login(@Valid @RequestBody Login input) {
        return identity.phoneLogin(input.phone(),input.code());
    }
}
