package cn.qinghe.campus.api;

public interface PrivacyNumbers {
    record Binding(String bindingId,String orderId,String number,double expiresAt) {}
    Binding bind(String orderId,String userPhone,String courierPhone,double expiresAt);
    void release(String bindingId);
    final class Disabled implements PrivacyNumbers {
        public Binding bind(String orderId,String userPhone,String courierPhone,double expiresAt){throw new IllegalStateException("号码服务尚未开通，不生成假号码");}
        public void release(String bindingId){throw new IllegalStateException("号码服务尚未开通");}
    }
}
