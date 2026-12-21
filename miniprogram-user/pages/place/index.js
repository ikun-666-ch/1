const api = require('../../utils/api');
const store = require('../../utils/store');
const logic = require('../../utils/logic');

Page({
  data: {
    pickups: [],
    deliveries: [],
    pickupNames: [],
    deliveryNames: [],
    pickupIndex: -1,
    deliveryIndex: -1,
    pickupCode: '',
    note: '',
    quote: null,
    quoting: false,
    busy: false,
    error: '',
    pointsReady: false
  },

  async onLoad() {
    if (!api.isSignedIn()) { wx.redirectTo({ url: '/pages/login/index' }); return; }
    const result = await store.loadPoints();
    if (result.error) {
      this.setData({ error: result.message });
      return;
    }
    const pickups = result.data.pickups;
    const deliveries = result.data.deliveries;
    this.setData({
      pickups: pickups,
      deliveries: deliveries,
      pickupNames: pickups.map(function (p) { return p.short + ' · ' + p.name; }),
      deliveryNames: deliveries.map(function (p) { return p.name; }),
      pointsReady: true,
      error: ''
    });
  },

  input(event) {
    const patch = {};
    patch[event.currentTarget.dataset.field] = event.detail.value;
    this.setData(patch);
  },

  selectPoint(event) {
    const patch = {};
    patch[event.currentTarget.dataset.field] = Number(event.detail.value);
    this.setData(patch, this.recalcQuote.bind(this));
  },

  draft() {
    return {
      pickupId: this.data.pickupIndex >= 0 ? this.data.pickups[this.data.pickupIndex].id : '',
      deliveryId: this.data.deliveryIndex >= 0 ? this.data.deliveries[this.data.deliveryIndex].id : '',
      pickupCode: this.data.pickupCode,
      note: this.data.note
    };
  },

  /** 真实报价：调用服务端 /api/customer/orders/quote。 */
  async recalcQuote() {
    const d = this.draft();
    if (!d.pickupId || !d.deliveryId) {
      this.setData({ quote: null, error: '' });
      return;
    }
    this.setData({ quoting: true, error: '' });
    const result = await store.quote(d);
    this.setData({ quoting: false });
    if (result.error) {
      this.setData({ quote: null, error: result.message });
      return;
    }
    this.setData({ quote: result.data });
  },

  async create() {
    const d = this.draft();
    const err = logic.validateDraft(d);
    if (err) { wx.showToast({ title: err, icon: 'none' }); return; }
    if (!String(d.pickupCode).trim()) { wx.showToast({ title: '请填写取件码', icon: 'none' }); return; }
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    const result = await store.createOrder(d);
    this.setData({ busy: false });
    if (result.error) {
      this.setData({ error: result.message || '下单失败，请重试' });
      if (result.action === 'student' || result.action === 'phone') {
        wx.showModal({
          title: '需要完善账号信息', content: result.message, confirmText: '去设置',
          success(res) { if (res.confirm) wx.navigateTo({ url: '/pages/account/index' }); }
        });
      }
      return;
    }
    wx.showToast({ title: '下单成功', icon: 'success' });
    const id = result.data.id;
    setTimeout(function () { wx.redirectTo({ url: '/pages/order-detail/index?id=' + id }); }, 600);
  },

  goOrders() { wx.switchTab({ url: '/pages/orders/index' }); }
});
