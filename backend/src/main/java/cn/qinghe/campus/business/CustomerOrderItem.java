package cn.qinghe.campus.business;

import java.math.BigDecimal;

/** Projection for the customer list; sensitive order details are outside this response. */
public record CustomerOrderItem(
    String id, String pickupName, String deliveryName, BigDecimal amount,
    double distanceM, String status, String paymentStatus, double createdAt, int version, boolean reviewed
) {}
