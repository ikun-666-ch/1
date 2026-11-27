package cn.qinghe.campus.api;

import jakarta.validation.constraints.*;

public final class Inputs {
    private Inputs() {}
    public record Login(@NotBlank @Size(min=8,max=200) String code,@Size(max=50) String displayName) {}
    public record Signup(@NotBlank @Pattern(regexp="[a-z0-9_.-]{3,50}") String username,
        @NotBlank @Size(min=6,max=128) String password) {}
    public record PasswordLogin(@NotBlank @Pattern(regexp="[A-Za-z0-9_.-]{1,50}") String username,
        @NotBlank @Size(max=128) String password) {}
    public record Application(@NotNull @Size(min=14,max=14) @Pattern(regexp="[0-9]{14}") String studentId,
        @NotBlank @Size(max=50) String fullName,@NotBlank @Size(max=80) String college,
        @NotNull @Pattern(regexp="student_card|enrollment_record") String evidenceType,
        @NotBlank @Size(min=3,max=200) String evidenceReference) {}
    public record StudentApplication(@NotNull @Pattern(regexp="[0-9]{14}") String studentId,
        @NotNull @Pattern(regexp="student_card|enrollment_record") String evidenceType,
        @NotBlank @Size(min=3,max=200) String evidenceReference) {}
    public record Review(@NotNull @Pattern(regexp="approved|rejected") String decision,
        @NotNull @Min(1) Integer expectedVersion,Boolean campusStudentVerified,@Size(max=500) String reason) {}
}
