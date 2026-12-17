const api = require('../../api');
const logic = require('../../user-logic');
const { temporaryImage, removeImage } = require('../../media');
const { toGcj02 } = require('../../coordinates');

const progressLabels = logic.PROGRESS_LABELS;

Page({
  data: { order: null, courier: null, markers: [], error: '', busy: false, walletEnabled: false },
  onLoad(options) { this.orderId = options.id; },
  onShow() { this.visible = true; this.refresh(); },
  onHide() { this.stop(); },
  onUnload() { this.stop(); this.unloaded = true; removeImage(this.photoFile); },
  stop() { this.visible = false; this.generation = (this.generation || 0) + 1; clearTimeout(this.poll); },
  async refresh() {
    clearTimeout(this.poll);
    if (!this.visible || this.data.busy) return;
    const generation = this.generation = (this.generation || 0) + 1;
    try { await this.load(generation); }
    catch (error) {
      if (this.visible && generation === this.generation) {
        this.setData({ error: error.message, markers: [] });
        if (error.status === 401) wx.navigateBack();
      }
    } finally {
      if (this.visible && generation === this.generation) this.poll = setTimeout(() => this.refresh(), 10000);
    }
  },
  path() { return '/api/customer/orders/' + encodeURIComponent(this.orderId); },
  async load(generation) {
    const health = this.health || await api.request('/health', { auth: false });
    const [order, tracking] = await Promise.all([
      api.request(this.path()), api.request(this.path() + '/tracking')
    ]);
    if (!this.visible || generation !== this.generation) return;
    this.health = health;
    const courier = tracking.courier;
    const markers = [];
    if (logic.courierLocationVisible(order, courier)) {
      const { longitude, latitude } = courier.location;
      const [x, y] = toGcj02([longitude, latitude]);
      markers.push({ id: 1, longitude: x, latitude: y, iconPath: '/assets/rider-marker.png', width: 24, height: 24 });
    }
    this.setData({ order, courier, markers, progressLabels, stage: logic.progressStage(order), long: markers[0]?.longitude || 0, lat: markers[0]?.latitude || 0,
      stateLabel: logic.statusLabel(order),
      canPay: logic.canPay(order, health.wallet_enabled),
      canCancel: logic.canCancel(order),
      canConfirm: logic.canConfirm(order),
      walletEnabled: health.wallet_enabled, communication: health.order_communication_required,
      hasPhoto: logic.hasDeliveryPhoto(order, health.order_communication_required), error: '',
      locationTime: courier?.location_at ? new Date(courier.location_at * 1000).toLocaleString() : '' });
  },
  async change(endpoint, title, content, data) {
    if (this.data.busy) return;
    this.setData({ busy: true });
    clearTimeout(this.poll);
    ++this.generation;
    try {
      const confirmation = await new Promise((resolve, reject) => wx.showModal({ title, content, success: resolve, fail: reject }));
      if (confirmation.confirm) {
        await api.request(this.path() + endpoint, { method: 'POST', data });
        wx.showToast({ title: '操作成功' });
      }
    } catch (error) {
      this.setData({ error: error.message || '操作失败，请重试' });
      if (error.status === 401) wx.navigateBack();
      return;
    } finally {
      this.setData({ busy: false });
      if (this.visible) this.poll = setTimeout(() => this.refresh(), 10000);
    }
    this.refresh();
  },
  openChat() { wx.navigateTo({ url: '/pages/chat/index?id=' + encodeURIComponent(this.orderId) }); },
  async showPhoto() {
    if (this.readingPhoto) return;
    this.readingPhoto = true;
    try {
      if (!this.photoFile) {
        const photo = await api.request('/api/orders/' + encodeURIComponent(this.orderId) + '/delivery-photo');
        const path = await temporaryImage(photo.image, 'jpeg');
        if (this.unloaded) { removeImage(path); return; }
        this.photoFile = path;
      }
      wx.previewImage({ urls: [this.photoFile], fail: () => this.showPhotoError('无法打开送达照片') });
    } catch (error) { if (!this.unloaded) this.showPhotoError(error.message); }
    finally { this.readingPhoto = false; }
  },
  showPhotoError(content) { wx.showModal({ title: '送达照片', content, showCancel: false }); },
  pay() { return this.change('/pay', '确认钱包付款', '本单金额 ¥' + this.data.order.amount); },
  cancel() { return this.change('/cancel', '确认取消', '已付款订单会按原渠道退款。', { reason: '用户取消订单' }); },
  confirm() { return this.change('/confirm', '确认收货', '确认你已收到包裹？'); }
});
