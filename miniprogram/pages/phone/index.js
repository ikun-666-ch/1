const api = require('../../api');
const { temporaryImage, removeImage } = require('../../media');

Page({
  data: { phone: '', code: '', position: 0, seconds: 0, busy: false, error: '', feedback: '', background: '', piece: '' },
  onUnload() { this.unloaded = true; clearTimeout(this.timer); this.clearChallenge(); },
  clearChallenge() {
    this.challenge = null;
    this.images?.forEach(removeImage);
    this.images = null;
    if (!this.unloaded) this.setData({ background: '', piece: '', position: 0 });
  },
  input(event) {
    const field = event.currentTarget.dataset.field;
    if (field === 'phone') {
      this.clearChallenge();
      this.setData({ code: '', feedback: '' });
    }
    this.setData({ [field]: event.detail.value });
  },
  move(event) { this.setData({ position: event.detail.value }); },
  async run(action) {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '', feedback: '' });
    try { await action(); }
    catch (error) { if (!this.unloaded) this.setData({ error: error.message }); }
    finally { if (!this.unloaded) this.setData({ busy: false }); }
  },
  challengePhone() { return this.run(async () => {
    if (this.data.seconds) return;
    const phone = this.data.phone;
    if (!/^1[3-9]\d{9}$/.test(phone)) throw new Error('请输入有效手机号');
    this.clearChallenge();
    const challenge = await api.request('/api/profile/phone/challenge', { method: 'POST', data: { phone } });
    const files = await Promise.allSettled([temporaryImage(challenge.background, 'png'), temporaryImage(challenge.piece, 'png')]);
    const images = files.filter(file => file.status === 'fulfilled').map(file => file.value);
    if (images.length !== 2 || this.unloaded) {
      images.forEach(removeImage);
      if (!this.unloaded) throw new Error('滑块图片加载失败，请重试');
      return;
    }
    this.images = images;
    this.challenge = { id: challenge.id, phone };
    this.setData({ background: images[0], piece: images[1], position: 0 });
  }); },
  sendCode() { return this.run(async () => {
    const challenge = this.challenge;
    if (!challenge || challenge.phone !== this.data.phone) throw new Error('请重新获取滑块');
    try {
      await api.request('/api/profile/phone/code', { method: 'POST',
        data: { phone: challenge.phone, challenge_id: challenge.id, slider_position: this.data.position } });
    } finally { this.clearChallenge(); }
    if (this.unloaded) return;
    this.resendAt = Date.now() + 60000;
    this.setData({ feedback: '验证码已发送' });
    this.countdown();
  }); },
  countdown() {
    const seconds = Math.max(0, Math.ceil((this.resendAt - Date.now()) / 1000));
    this.setData({ seconds });
    if (seconds) this.timer = setTimeout(() => this.countdown(), 1000);
  },
  bindPhone() { return this.run(async () => {
    const { phone, code } = this.data;
    if (!/^1[3-9]\d{9}$/.test(phone) || !/^\d{6}$/.test(code)) throw new Error('请填写手机号和 6 位短信验证码');
    await api.request('/api/profile/phone', { method: 'PUT', data: { phone, code } });
    if (this.unloaded) return;
    const result = await new Promise(resolve => wx.showModal({ title: '手机号验证成功', content: '配送期间，本单骑手可以拨打该号码。', showCancel: false, complete: resolve }));
    if (result.confirm && !this.unloaded) wx.navigateBack();
  }); }
});
