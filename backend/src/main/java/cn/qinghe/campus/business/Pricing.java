package cn.qinghe.campus.business;

import java.math.BigDecimal;
import java.math.RoundingMode;

/** Every started distance step is charged; existing orders keep their original quote. */
public record Pricing(BigDecimal basePrice,double includedDistanceM,double stepDistanceM,BigDecimal stepPrice) {
    public Pricing {
        if(basePrice==null||stepPrice==null||basePrice.signum()<0||stepPrice.signum()<0||
            !Double.isFinite(includedDistanceM)||includedDistanceM<0||!Double.isFinite(stepDistanceM)||stepDistanceM<=0)
            throw new IllegalArgumentException("Invalid pricing rules");
    }
    public BigDecimal quote(double distanceM) {
        if(!Double.isFinite(distanceM)||distanceM<0)throw new IllegalArgumentException("Invalid distance");
        var steps=BigDecimal.valueOf(distanceM).subtract(BigDecimal.valueOf(includedDistanceM)).max(BigDecimal.ZERO)
            .divide(BigDecimal.valueOf(stepDistanceM),0,RoundingMode.CEILING);
        return basePrice.add(stepPrice.multiply(steps)).setScale(2,RoundingMode.HALF_UP);
    }
}
