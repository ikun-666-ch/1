const api = require('../../utils/api');
const store = require('../../utils/store');

Page({
  data: {
    campus: '西安欧亚学院',
    stats: { total: 0, active: 0, completed: 0 },
    activeOrders: [],
    viewState: 'loading',
    error: ''
  },

  onShow() {
    if (!api.isSignedIn()) {
      wx.redirectTo({ url: '/pages/login/index' });
      return;
    }
    this.refresh();
  },

  onPullDownRefresh() {
    this.refresh().then(function () { wx.stopPullDownRefresh(); });
  },

  async refresh() {
    const result = await store.listOrders();
    if (result.error) {
      this.setData({ viewState: 'error', error: result.message });
      this.guide(result.action);
      return;
    }
    const orders = result.data || [];
    let active = 0;
    let completed = 0;
    const activeOrders = [];
    orders.forEach(function (o) {
      if (o.status === 'completed') completed++;
      if (['pending', 'accepted', 'picked', 'delivering', 'delivered'].indexOf(o.status) >= 0) {
        active++;
        activeOrders.push(o);
      }
    });
    this.setData({
      stats: { total: orders.length, active: active, completed: completed },
      activeOrders: activeOrders.slice(0, 3),
      viewState: 'ready',
      error: ''
    });
  },

  guide(action) {
    if (action === 'login') wx.redirectTo({ url: '/pages/login/index' });
    else if (action === 'student' || action === 'phone') {
      wx.showModal({
        title: '需要完善账号信息',
        content: '请先完成 14 位学号与手机号验证，才能使用校园代取服务。',
        confirmText: '去设置',
        success(res) { if (res.confirm) wx.navigateTo({ url: '/pages/account/index' }); }
      });
    }
  },

  goPlace() { wx.navigateTo({ url: '/pages/place/index' }); },
  goOrders() { wx.switchTab({ url: '/pages/orders/index' }); },
  goAccount() { wx.navigateTo({ url: '/pages/account/index' }); },
  openOrder(event) {
    wx.navigateTo({ url: '/pages/order-detail/index?id=' + event.currentTarget.dataset.id });
  }
});
