package cn.qinghe.campus.business;

import jakarta.validation.constraints.*;
import java.math.BigDecimal;

public final class BusinessInputs {
    private BusinessInputs() {}
    public record OrderInput(@NotBlank @Size(max=64) String pickupPoiId,@NotBlank @Size(max=64) String deliveryPoiId,
        @Size(max=80) String pickupCode,@Size(max=500) String note) {}
    public record AccountState(@NotNull Boolean disabled,@NotBlank @Size(max=500) String reason) {}
    public record Offline(@NotBlank @Size(max=500) String reason) {}
    public record Availability(@NotNull Boolean online) {}
    public record Location(@NotNull @DecimalMin("-180") @DecimalMax("180") Double longitude,
        @NotNull @DecimalMin("-90") @DecimalMax("90") Double latitude,@NotNull @Min(0) Long sequence) {}
    public record StopConfirmation(Boolean confirmOutsideRadius,@Size(max=667_000) String deliveryPhoto) {}
    public record Cancel(@Size(max=500) String reason) {}
    public record Review(@NotNull @Min(1) @Max(5) Integer score,@Size(max=500) String comment) {}
    public record Settings(@NotNull @Min(1) Integer expectedVersion,@NotNull @Min(1) @Max(20) Integer capacity,
        @NotNull @DecimalMin("0.3") @DecimalMax("3.0") Double walkingSpeedMps,
        @NotNull @DecimalMin("0") @DecimalMax("1000") @Digits(integer=4,fraction=2) BigDecimal basePrice,
        @NotNull @DecimalMin("0") @DecimalMax("100000") Double includedDistanceM,
        @NotNull @DecimalMin("1") @DecimalMax("100000") Double stepDistanceM,
        @NotNull @DecimalMin("0") @DecimalMax("1000") @Digits(integer=4,fraction=2) BigDecimal stepPrice) {}
    public record Poi(@NotBlank @Pattern(regexp="[A-Za-z0-9_-]{1,64}") String id,@NotBlank @Size(max=100) String name,
        @NotNull @Pattern(regexp="pickup|delivery|reference") String type,
        @DecimalMin("-180") @DecimalMax("180") Double longitude,@DecimalMin("-90") @DecimalMax("90") Double latitude,
        @NotNull Boolean routingEnabled,@NotBlank @Size(max=1000) String source,
        @NotNull Boolean coordinatesVerified,@NotNull @Min(0) Integer expectedVersion) {}
}
