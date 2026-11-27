const api = require('../../api');
const { temporaryImage, removeImage } = require('../../media');
const { toGcj02 } = require('../../coordinates');

const progressLabels = ['下单', '接单', '配送', '送达', '完成'];
const progressStage = { pending: 0, accepted: 1, picked: 2, delivering: 2, delivered: 3, completed: 4 };

Page({
  data: { order: null, courier: null, markers: [], error: '', busy: false, walletEnabled: false, reviewScore: 5, reviewComment: '', reviewError: '' },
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
    if (courier?.location_status === 'available' && ['accepted', 'picked', 'delivering'].includes(order.status)) {
      const { longitude, latitude } = courier.location || {};
      if (Number.isFinite(longitude) && Number.isFinite(latitude)) {
        const [x, y] = toGcj02([longitude, latitude]);
        markers.push({ id: 1, longitude: x, latitude: y, iconPath: '/assets/rider-marker.png', width: 24, height: 24 });
      }
    }
    const reviews = (order.reviews || []).map(review => ({ ...review, mine: review.reviewer_id === order.owner_id }));
    this.setData({ order, reviews, courier, markers, progressLabels, stage: progressStage[order.status] ?? -1, long: markers[0]?.longitude || 0, lat: markers[0]?.latitude || 0,
      stateLabel: order.status === 'pending' && order.payment_status === 'unpaid' ? '待付款' : api.statuses[order.status],
      walletEnabled: health.wallet_enabled, communication: health.order_communication_required,
      hasPhoto: health.order_communication_required && ['delivered', 'completed'].includes(order.status), error: '',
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
  chooseReviewScore(event) {
    this.setData({ reviewScore: Number(event.currentTarget.dataset.score) });
  },
  inputReview(event) { this.setData({ reviewComment: event.detail.value }); },
  async submitReview() {
    if (this.data.busy || !this.data.order?.can_review) return;
    this.setData({ busy: true, reviewError: '' });
    clearTimeout(this.poll);
    ++this.generation;
    try {
      await api.request(this.path() + '/reviews', { method: 'POST',
        data: { score: this.data.reviewScore, comment: this.data.reviewComment.trim() } });
      if (this.visible) wx.showToast({ title: '评价已提交' });
    } catch (error) {
      if (this.visible) this.setData({ reviewError: error.message });
    } finally {
      if (!this.unloaded) this.setData({ busy: false });
      if (this.visible) await this.refresh();
    }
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
