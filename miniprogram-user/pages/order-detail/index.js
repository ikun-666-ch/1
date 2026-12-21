const api = require('../../utils/api');
const store = require('../../utils/store');
const logic = require('../../utils/logic');

/**
 * 订单详情：下单、查看配送进度、确认收货。
 * 数据全部来自真实后端：/api/customer/orders/{id} + /tracking，
 * 进度时间轴来自 order_events，路径来自服务端动态路网最短参考路径。
 */
Page({
  data: {
    order: null,
    progressLabels: logic.PROGRESS_LABELS,
    stage: -1,
    events: [],
    canPay: false,
    canCancel: false,
    canConfirm: false,
    courierVisible: false,
    markers: [],
    polyline: [],
    centerLng: 108.9139956,
    centerLat: 34.1784738,
    pathReady: false,
    trackNote: '',
    busy: false,
    viewState: 'loading',
    error: ''
  },

  onLoad(query) {
    this.orderId = query.id;
    if (!api.isSignedIn()) { wx.redirectTo({ url: '/pages/login/index' }); return; }
    this.refresh();
  },

  onPullDownRefresh() {
    this.refresh().then(function () { wx.stopPullDownRefresh(); });
  },

  async refresh() {
    if (!this.orderId) {
      this.setData({ viewState: 'error', error: '缺少订单编号' });
      return;
    }
    const result = await store.getOrder(this.orderId);
    if (result.error) {
      this.setData({ viewState: 'error', error: result.message });
      this.guide(result.action);
      return;
    }
    const o = result.data;
    const stage = logic.progressStage(o);
    const courier = o.courier;
    const courierVisible = logic.courierLocationVisible(o, courier);

    // 服务端坐标为 WGS84，微信地图为 GCJ-02，统一转换后再渲染。
    const markers = [];
    const polyline = [];
    let centerLng = this.data.centerLng;
    let centerLat = this.data.centerLat;
    const pickup = o.pickup_point;
    const delivery = o.delivery_point;
    if (pickup && Number.isFinite(pickup.longitude) && Number.isFinite(pickup.latitude)) {
      const p = logic.wgs84ToGcj02(pickup.longitude, pickup.latitude);
      markers.push({ id: 1, longitude: p.longitude, latitude: p.latitude,
        callout: { content: '取 · ' + (pickup.name || o.pickup_name), color: '#d17b26', fontSize: 12, borderRadius: 8, padding: 6, display: 'ALWAYS' } });
    }
    if (delivery && Number.isFinite(delivery.longitude) && Number.isFinite(delivery.latitude)) {
      const p = logic.wgs84ToGcj02(delivery.longitude, delivery.latitude);
      markers.push({ id: 2, longitude: p.longitude, latitude: p.latitude,
        callout: { content: '送 · ' + (delivery.name || o.delivery_name), color: '#1f6f5c', fontSize: 12, borderRadius: 8, padding: 6, display: 'ALWAYS' } });
    }
    if (courierVisible) {
      const p = logic.wgs84ToGcj02(courier.location.longitude, courier.location.latitude);
      markers.push({ id: 3, longitude: p.longitude, latitude: p.latitude,
        callout: { content: '骑手 · ' + courier.display_name, color: '#1f6f5c', fontSize: 12, borderRadius: 8, padding: 6, display: 'ALWAYS' } });
      centerLng = p.longitude;
      centerLat = p.latitude;
    } else if (pickup && delivery) {
      const a = logic.wgs84ToGcj02(pickup.longitude, pickup.latitude);
      const b = logic.wgs84ToGcj02(delivery.longitude, delivery.latitude);
      centerLng = (a.longitude + b.longitude) / 2;
      centerLat = (a.latitude + b.latitude) / 2;
    }
    const points = (o.coordinates || []).map(function (pair) {
      return logic.wgs84ToGcj02(pair[0], pair[1]);
    });
    if (points.length > 1) {
      polyline.push({ points: points, color: '#1f6f5c', width: 6, dottedLine: false, arrowLine: true });
    }

    const distance = Math.round(Number(o.distance_m || 0));
    this.setData({
      order: o,
      stage: stage,
      events: o.events || [],
      canPay: logic.canPay(o),
      canCancel: logic.canCancel(o),
      canConfirm: logic.canConfirm(o),
      courierVisible: courierVisible,
      markers: markers,
      polyline: polyline,
      pathReady: polyline.length > 0,
      trackNote: distance ? '最短参考路径约 ' + distance + ' 米 · ' + (o.coordinate_system || 'WGS84') + ' 已转换为地图坐标' : '',
      centerLng: centerLng,
      centerLat: centerLat,
      viewState: 'ready',
      error: ''
    });
  },

  guide(action) {
    if (action === 'login') wx.redirectTo({ url: '/pages/login/index' });
    else if (action === 'student' || action === 'phone') {
      wx.showModal({
        title: '需要完善账号信息', content: '请先完成 14 位学号与手机号验证。', confirmText: '去设置',
        success(res) { if (res.confirm) wx.navigateTo({ url: '/pages/account/index' }); }
      });
    }
  },

  /** 统一处理确认弹窗 + 真实接口调用 + 刷新。 */
  async runAction(title, content, fn, successText) {
    if (this.data.busy) return;
    const confirmed = await new Promise(function (resolve) {
      wx.showModal({ title: title, content: content, success(res) { resolve(!!res.confirm); }, fail() { resolve(false); } });
    });
    if (!confirmed) return;
    this.setData({ busy: true });
    const result = await fn();
    this.setData({ busy: false });
    if (result.error) {
      wx.showToast({ title: result.message || '操作失败', icon: 'none' });
      this.guide(result.action);
      return;
    }
    wx.showToast({ title: successText, icon: 'success' });
    await this.refresh();
  },

  pay() {
    const amount = this.data.order.amount;
    this.runAction('确认付款', '使用钱包余额支付 ¥' + amount + '？',
      store.payOrder.bind(null, this.orderId), '付款成功');
  },

  cancel() {
    this.runAction('取消订单', '确定取消这笔代取订单吗？已支付订单将自动退款。',
      store.cancelOrder.bind(null, this.orderId), '订单已取消');
  },

  confirm() {
    this.runAction('确认收货', '确认已收到快递？确认后订单完成并结算给骑手。',
      store.confirmOrder.bind(null, this.orderId), '已确认收货');
  },

  goOrders() { wx.switchTab({ url: '/pages/orders/index' }); },
  goPlace() { wx.navigateTo({ url: '/pages/place/index' }); }
});
