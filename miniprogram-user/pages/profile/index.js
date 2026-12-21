const api = require('../../utils/api');
const store = require('../../utils/store');

/** 我的：真实账号信息、真实订单统计、账号设置入口与计价规则。 */
Page({
  data: {
    me: null,
    nickname: '同学',
    campus: '西安欧亚学院',
    mask: '',
    accountReady: false,
    stats: { total: 0, active: 0, completed: 0, unpaid: 0, delivered: 0 },
    menuGroups: [
      {
        key: 'orders', items: [
          { key: 'all', text: '全部订单', path: '/pages/orders/index', filter: 'all' },
          { key: 'active', text: '进行中的订单', path: '/pages/orders/index', filter: 'active' },
          { key: 'delivered', text: '待确认收货', path: '/pages/orders/index', filter: 'delivered' }
        ]
      },
      {
        key: 'service', items: [
          { key: 'account', text: '账号设置（学号 / 手机号）', path: '/pages/account/index' },
          { key: 'place', text: '发起代取', path: '/pages/place/index' },
          { key: 'rule', text: '计价说明', path: '' }
        ]
      }
    ],
    pricing: null,
    backend: null,
    viewState: 'loading',
    error: ''
  },

  onShow() {
    if (!api.isSignedIn()) { wx.redirectTo({ url: '/pages/login/index' }); return; }
    this.refresh();
  },

  async refresh() {
    const [me, counts, backend, profile] = await Promise.all([
      store.me(), store.summary(), store.health(), store.profile()
    ]);
    if (me.error) {
      this.setData({ viewState: 'error', error: me.message });
      if (me.action === 'login') wx.redirectTo({ url: '/pages/login/index' });
      return;
    }
    const identity = me.data || {};
    const extra = profile.error ? {} : (profile.data || {});
    const merged = Object.assign({}, identity, {
      sms_enabled: !!extra.sms_enabled,
      phone_masked: extra.phone_masked || ''
    });
    const c = counts.error ? {} : (counts.data || {});
    const patch = {
      me: merged,
      nickname: identity.display_name || '同学',
      campus: identity.campus || '西安欧亚学院',
      mask: identity.student_id_masked || '',
      accountReady: true,
      stats: {
        total: Number(c.total || 0), active: Number(c.active || 0),
        completed: Number(c.completed || 0), unpaid: Number(c.unpaid || 0),
        delivered: Number(c.delivered || 0)
      },
      viewState: 'ready',
      error: ''
    };
    if (!backend.error && backend.data) {
      patch.backend = { status: backend.data.status, data_mode: backend.data.data_mode,
        language: backend.data.language, database: backend.data.database };
    }
    this.setData(patch);
    if (!this.data.pricing) this.loadPricing();
  },

  /** 计价规则取自服务端真实报价接口，不在客户端写死金额。 */
  async loadPricing() {
    const r = await store.quote({ pickupId: 'EU-CN', deliveryId: 'ACTIVITY', pickupCode: '', note: '' });
    if (!r.error && r.data && r.data.pricing) {
      this.setData({ pricing: r.data.pricing, sampleAmount: r.data.amount, sampleDistance: r.data.distance_meters });
    }
  },

  handleMenuTap(event) {
    const path = event.currentTarget.dataset.path;
    const filter = event.currentTarget.dataset.filter;
    if (!path) {
      const p = this.data.pricing;
      const content = p
        ? '服务端计价规则：基础配送费 ¥' + Number(p.base_price).toFixed(2) + '，包含 ' +
          Math.round(p.included_distance_m) + ' 米；超出后每 ' + Math.round(p.step_distance_m) +
          ' 米加收 ¥' + Number(p.step_price).toFixed(2) + '。示例：菜鸟驿站 → 大学生活动中心约 ' +
          this.data.sampleDistance + ' 米，报价 ¥' + this.data.sampleAmount + '。'
        : '配送费由后端按校园路网最短距离与计价规则实时计算，客户端不参与定价。';
      wx.showModal({ title: '计价说明', content: content, showCancel: false });
      return;
    }
    if (filter) getApp().globalData.orderFilter = filter;
    wx.navigateTo({
      url: path,
      fail() { wx.switchTab({ url: path }); }
    });
  },

  goAccount() { wx.navigateTo({ url: '/pages/account/index' }); },

  async logout() {
    await api.signOut();
    wx.reLaunch({ url: '/pages/login/index' });
  }
});
