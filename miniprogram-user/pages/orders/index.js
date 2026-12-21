const api = require('../../utils/api');
const store = require('../../utils/store');
const logic = require('../../utils/logic');

Page({
  data: {
    filters: logic.ORDER_FILTERS,
    filter: 'all',
    orders: [],
    filtered: [],
    viewState: 'loading',
    error: ''
  },

  onShow() {
    if (!api.isSignedIn()) { wx.redirectTo({ url: '/pages/login/index' }); return; }
    const filter = getApp().globalData.orderFilter;
    if (filter && filter !== this.data.filter) this.setData({ filter: filter });
    getApp().globalData.orderFilter = null;
    this.refresh();
  },

  onPullDownRefresh() {
    this.refresh().then(function () { wx.stopPullDownRefresh(); });
  },

  async refresh() {
    const result = await store.listOrders();
    if (result.error) {
      this.setData({ viewState: 'error', error: result.message });
      if (result.action === 'student' || result.action === 'phone') {
        wx.showModal({
          title: '需要完善账号信息', content: result.message, confirmText: '去设置',
          success(res) { if (res.confirm) wx.navigateTo({ url: '/pages/account/index' }); }
        });
      }
      return;
    }
    this.setData({ orders: result.data || [], viewState: 'ready', error: '' }, this.applyFilter.bind(this));
  },

  selectFilter(event) {
    this.setData({ filter: event.currentTarget.dataset.filter }, this.applyFilter.bind(this));
  },

  applyFilter() {
    const filter = this.data.filter;
    const orders = this.data.orders;
    let list = orders;
    if (filter === 'active') {
      list = orders.filter(function (o) {
        return ['pending', 'accepted', 'picked', 'delivering'].indexOf(o.status) >= 0;
      });
    } else if (filter === 'delivered') {
      list = orders.filter(function (o) { return o.status === 'delivered'; });
    } else if (filter === 'completed') {
      list = orders.filter(function (o) { return o.status === 'completed' || o.status === 'cancelled'; });
    }
    this.setData({ filtered: list });
  },

  openOrder(event) {
    wx.navigateTo({ url: '/pages/order-detail/index?id=' + event.currentTarget.dataset.id });
  },

  goPlace() { wx.navigateTo({ url: '/pages/place/index' }); }
});
