const api = require('../../utils/api');
const store = require('../../utils/store');

Page({
  data: {
    username: '',
    password: '',
    busy: false,
    error: '',
    backend: null,
    mode: 'login'
  },

  onLoad() {
    if (api.isSignedIn()) {
      wx.switchTab({ url: '/pages/index/index' });
      return;
    }
    this.loadHealth();
  },

  async loadHealth() {
    const result = await store.health();
    if (!result.error && result.data) {
      this.setData({
        backend: {
          status: result.data.status,
          language: result.data.language,
          database: result.data.database,
          data_mode: result.data.data_mode
        }
      });
    }
  },

  input(event) {
    const field = event.currentTarget.dataset.field;
    const patch = {};
    patch[field] = event.detail.value;
    this.setData(patch);
  },

  switchMode(event) {
    this.setData({ mode: event.currentTarget.dataset.mode, error: '' });
  },

  async submit() {
    if (this.data.busy) return;
    const username = String(this.data.username || '').trim();
    const password = String(this.data.password || '');
    if (!username || !password) {
      this.setData({ error: '请输入账号和密码' });
      return;
    }
    if (this.data.mode === 'register' && password.length < 6) {
      this.setData({ error: '密码至少 6 位' });
      return;
    }
    this.setData({ busy: true, error: '' });
    try {
      if (this.data.mode === 'register') await api.signUp(username, password);
      else await api.signIn(username, password);
    } catch (e) {
      this.setData({ busy: false, error: e.message || '操作失败' });
      return;
    }
    this.setData({ busy: false });
    wx.showToast({ title: this.data.mode === 'register' ? '注册成功' : '登录成功', icon: 'success' });
    setTimeout(function () { wx.switchTab({ url: '/pages/index/index' }); }, 500);
  }
});
