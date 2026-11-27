package cn.qinghe.campus.wallet;

import jakarta.validation.constraints.*;

final class WalletInputs {
    private WalletInputs() {}

    record Recharge(@NotNull @Positive @Max(9_999_999) Long amountCents,
                    @NotBlank @Size(max=120) String paymentReference) {}
    record Withdrawal(@NotNull @Positive @Max(9_999_999) Long amountCents,
                      @NotBlank @Size(max=280_000) String qrImage) {}
    record RechargeQr(@NotBlank @Size(max=280_000) String qrImage) {}
    record Review(@NotBlank @Pattern(regexp="approve|reject|claim|paid") String action,
                  @Size(max=120) String bankReference,
                  @Size(max=240) String note) {}
}
