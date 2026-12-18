package cn.qinghe.campus.business;

import java.util.List;

public record CustomerOrderPage(List<CustomerOrderItem> items, long total, boolean example) {}
