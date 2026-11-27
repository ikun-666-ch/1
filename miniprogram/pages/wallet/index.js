const api = require('../../api');

const requestStates = { pending: '待处理', processing: '待打款', completed: '已完成', rejected: '已驳回' };
const qrPattern = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/;
const qrLimits = '请选择 200 KB 以内、边长 80 至 1400 像素的 PNG 或 JPG 收款码';

function cents(input) {
  const value = String(input || '').trim();
  if (!/^\d{1,5}(?:\.\d{1,2})?$/.test(value)) throw new Error('请输入金额，最多保留两位小数');
  const [yuan, fraction = ''] = value.split('.');
  const amount = Number(yuan) * 100 + Number((fraction + '00').slice(0, 2));
  if (!amount) throw new Error('金额必须大于 0 元');
  return amount;
}

function invoke(target, method, options) {
  return new Promise((resolve, reject) => target[method]({ ...options, success: resolve, fail: reject }));
}

function fingerprint(text) {
  let value = 2166136261;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  return text.length + ':' + (value >>> 0).toString(16);
}

Page({
  data: { action: 'recharge', wallet: null, amount: '', reference: '', payoutPath: '', rechargePath: '',
    busy: false, error: '', notice: '' },

  onLoad(options) {
    if (options.action === 'withdrawal') this.setData({ action: 'withdrawal' });
  },
  onShow() { if (!this.data.busy) return this.refresh(); },
  onPullDownRefresh() { this.refresh().finally(() => wx.stopPullDownRefresh()); },
  onUnload() {
    this.unloaded = true;
    this.clearRechargeQr();
    this.payoutImage = '';
  },

  async perform(work) {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try { await work(); }
    catch (error) {
      if (this.unloaded) return;
      this.setData({ error: error.message || error.errMsg || '操作失败，请重试' });
      if (error.status === 401) wx.navigateBack();
    } finally {
      if (!this.unloaded) this.setData({ busy: false });
    }
  },

  refresh() { return this.perform(() => this.load()); },

  async load() {
    const [wallet, me] = await Promise.all([
      api.request('/api/wallet'), this.userId ? Promise.resolve(null) : api.request('/api/me')
    ]);
    if (this.unloaded) return;
    if (me) this.userId = me.id;
    this.setData({ wallet: {
      available: api.money(wallet.available_cents), earnings: api.money(wallet.earnings_cents),
      earningsCents: wallet.earnings_cents, canWithdraw: wallet.can_withdraw,
      rechargeConfigured: Boolean(wallet.recharge_qr),
      requests: (wallet.requests || []).map(row => ({
        id: row.id, label: row.kind === 'withdrawal' ? '提现' : '充值',
        amount: api.money(row.amount_cents), status: requestStates[row.status] || '处理中', note: row.note
      }))
    } });
    if (wallet.recharge_qr !== this.rechargeImage) await this.showRechargeQr(wallet.recharge_qr);
  },

  clearRechargeQr() {
    if (this.rechargeFile) wx.getFileSystemManager().unlink({ filePath: this.rechargeFile });
    this.rechargeFile = '';
    this.rechargeImage = '';
  },

  async showRechargeQr(image) {
    this.clearRechargeQr();
    this.setData({ rechargePath: '' });
    if (!image) return;
    const match = qrPattern.exec(image);
    if (!match) throw new Error('平台收款码无法读取，请联系管理员');
    const filePath = wx.env.USER_DATA_PATH + '/qinghe-recharge-' + api.requestKey() + '.' + match[1];
    const fs = wx.getFileSystemManager();
    try { await invoke(fs, 'writeFile', { filePath, data: match[2], encoding: 'base64' }); }
    catch { throw new Error('平台收款码加载失败，请刷新重试'); }
    if (this.unloaded) { fs.unlink({ filePath }); return; }
    this.rechargeFile = filePath;
    this.rechargeImage = image;
    this.setData({ rechargePath: filePath });
  },

  setAction(event) {
    const action = event.currentTarget.dataset.action;
    if (this.data.busy || !['recharge', 'withdrawal'].includes(action) || action === this.data.action) return;
    this.payoutImage = '';
    this.setData({ action, amount: '', reference: '', payoutPath: '', error: '', notice: '' });
  },

  input(event) { this.setData({ [event.currentTarget.dataset.field]: event.detail.value }); },

  previewRechargeQr() {
    if (this.data.rechargePath) wx.previewImage({ urls: [this.data.rechargePath] });
  },

  choosePayoutQr() { return this.perform(async () => {
    if (!this.data.wallet?.canWithdraw) return;
    let selection;
    try {
      selection = await invoke(wx, 'chooseMedia', { count: 1, mediaType: ['image'], sourceType: ['album'], sizeType: ['original'] });
    } catch (error) {
      if (String(error.errMsg).includes('cancel')) return;
      throw new Error('无法打开相册，请检查权限');
    }
    const file = selection.tempFiles?.[0];
    if (!file?.tempFilePath || !file.size || file.size > 200000) throw new Error(qrLimits);
    const info = await invoke(wx, 'getImageInfo', { src: file.tempFilePath });
    const format = info.type === 'jpg' ? 'jpeg' : info.type;
    if (!['jpeg', 'png'].includes(format) || [info.width, info.height].some(n => !Number.isFinite(n) || n < 80 || n > 1400))
      throw new Error(qrLimits);
    const { data } = await invoke(wx.getFileSystemManager(), 'readFile', { filePath: file.tempFilePath, encoding: 'base64' });
    if (!data || data.length > 266668) throw new Error(qrLimits);
    if (this.unloaded) return;
    this.payoutImage = 'data:image/' + format + ';base64,' + data;
    this.setData({ payoutPath: file.tempFilePath });
  }); },

  submit() { return this.perform(async () => {
    const { action, wallet, reference } = this.data;
    if (!wallet || !this.userId) return;
    const amount = cents(this.data.amount);
    const payload = { amount_cents: amount };
    const recharge = action === 'recharge';
    if (recharge) {
      if (!this.data.rechargePath) throw new Error('平台收款码尚不可用');
      payload.payment_reference = reference.trim();
      if (!payload.payment_reference) throw new Error('请输入实际转账的交易单号');
    } else {
      if (!wallet.canWithdraw) throw new Error('未开通骑手提现权限');
      if (!this.payoutImage) throw new Error('请选择自己的收款码');
      payload.qr_image = this.payoutImage;
    }

    const identity = fingerprint(JSON.stringify(payload));
    const pendingKey = 'qinghe-wallet-request-' + this.userId + '-' + action;
    const previous = wx.getStorageSync(pendingKey);
    const retry = previous?.identity === identity && previous.key;
    if (!recharge && !retry && amount > wallet.earningsCents) throw new Error('超出可提现余额');
    const key = retry || api.requestKey();
    wx.setStorageSync(pendingKey, { identity, key });
    await api.request('/api/wallet/' + (recharge ? 'recharges' : 'withdrawals'), { method: 'POST', data: payload, key });
    wx.removeStorageSync(pendingKey);
    if (this.unloaded) return;
    this.payoutImage = '';
    this.setData({ amount: '', reference: '', payoutPath: '', notice: '申请已提交，等待管理员处理。' });
    await this.load();
  }); }
});
