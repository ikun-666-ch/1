package cn.qinghe.campus;
import cn.qinghe.campus.business.Pricing;
import org.junit.jupiter.api.Test;
import java.math.BigDecimal;
import static org.junit.jupiter.api.Assertions.*;
class PricingTest {
    final Pricing pricing=new Pricing(new BigDecimal("2"),500,500,new BigDecimal("0.50"));
    @Test void startedStepsAndMoneyPrecision(){
        assertEquals(new BigDecimal("2.00"),pricing.quote(0));assertEquals(new BigDecimal("2.00"),pricing.quote(500));
        assertEquals(new BigDecimal("2.50"),pricing.quote(500.01));assertEquals(new BigDecimal("2.50"),pricing.quote(1000));
        assertEquals(new BigDecimal("3.00"),pricing.quote(1000.01));
    }
    @Test void invalidRulesAndDistances(){
        for(double d:new double[]{-1,Double.NaN,Double.POSITIVE_INFINITY})assertThrows(IllegalArgumentException.class,()->pricing.quote(d));
        assertThrows(IllegalArgumentException.class,()->new Pricing(BigDecimal.ZERO,0,0,BigDecimal.ONE));
    }
}
