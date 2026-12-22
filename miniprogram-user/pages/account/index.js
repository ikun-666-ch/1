const api = require('../../utils/api');
const store = require('../../utils/store');

Page({
  data: {
    me: null,
    studentNumber: '',
    phone: '',
    code: '',
    position: 0,
    challengeId: '',
    background: '',
    piece: '',
    busy: false,
    error: '',
    feedback: ''
  },

  onLoad() { this.refresh(); },

  async refresh() {
    const result = await store.me();
    if (result.error) {
      this.setData({ error: result.message });
      if (result.action === 'login') wx.redirectTo({ url: '/pages/login/index' });
      return;
    }
    this.setData({ me: result.data, error: '' });
  },

  input(event) {
    const patch = {};
    patch[event.currentTarget.dataset.field] = event.detail.value;
    this.setData(patch);
  },

  move(event) { this.setData({ position: event.detail.value }); },

  async run(fn) {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '', feedback: '' });
    try { await fn(); }
    catch (e) { this.setData({ error: e.message || '操作失败' }); }
    this.setData({ busy: false });
  },

  saveStudent() {
    const self = this;
    return this.run(async function () {
      const value = String(self.data.studentNumber || '').trim();
      if (!/^[0-9]{14}$/.test(value)) throw new Error('学号须为 14 位数字');
      const r = await store.saveStudentNumber(value);
      if (r.error) throw new Error(r.message);
      self.setData({ studentNumber: '', feedback: '学号已保存，校园业务接口已解锁' });
      await self.refresh();
    });
  },

  /** 第一步：向后端申请真实滑块挑战，返回背景图与拼图（base64 PNG）。 */
  getChallenge() {
    const self = this;
    return this.run(async function () {
      const phone = String(self.data.phone || '').trim();
      if (!/^1[3-9][0-9]{9}$/.test(phone)) throw new Error('请输入有效手机号');
      const r = await store.phoneChallenge(phone);
      if (r.error) throw new Error(r.message);
      self.setData({
        challengeId: r.data.id,
        background: r.data.background,
        piece: r.data.piece,
        position: 0,
        feedback: '拖动滑块使拼图与缺口对齐，然后发送验证码'
      });
    });
  },

  /** 第二步：滑块对齐后由后端发送真实短信验证码。 */
  sendCode() {
    const self = this;
    return this.run(async function () {
      if (!self.data.challengeId) throw new Error('请先获取滑块');
      const r = await store.phoneCode(self.data.phone.trim(), self.data.challengeId, self.data.position);
      if (r.error) throw new Error(r.message);
      self.setData({ feedback: '短信验证码已发送，请查收后填写', challengeId: '', background: '', piece: '' });
    });
  },

  /** 第三步：用短信验证码完成绑定，绑定后才可下单。 */
  bindPhone() {
    const self = this;
    return this.run(async function () {
      const phone = String(self.data.phone || '').trim();
      const code = String(self.data.code || '').trim();
      if (!/^1[3-9][0-9]{9}$/.test(phone) || !/^[0-9]{6}$/.test(code)) throw new Error('请填写手机号和 6 位验证码');
      const r = await store.bindPhone(phone, code);
      if (r.error) throw new Error(r.message);
      self.setData({ code: '', feedback: '手机号验证成功，现在可以下单了' });
      await self.refresh();
    });
  },

  async logout() {
    await api.signOut();
    wx.reLaunch({ url: '/pages/login/index' });
  }
});
