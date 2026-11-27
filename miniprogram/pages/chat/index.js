const api = require('../../api');

function messageTime(seconds) {
  const date = new Date(seconds * 1000);
  if (!Number.isFinite(date.getTime())) return '';
  const time = [date.getHours(), date.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
  return date.toDateString() === new Date().toDateString() ? time : (date.getMonth() + 1) + '月' + date.getDate() + '日 ' + time;
}

Page({
  data: { loaded: false, courierName: '', customerName: '', canCall: false, calling: false, items: [], canSend: false, hasOlder: false, message: '', error: '', sending: false, scrollTarget: '' },
  onLoad(options) { this.orderPath = '/api/orders/' + encodeURIComponent(options.id); this.path = this.orderPath + '/messages'; this.messages = new Map(); },
  onShow() { this.visible = true; this.refresh(); },
  onHide() { this.stop(); },
  onUnload() { this.unloaded = true; this.stop(); },
  stop() { this.visible = false; clearTimeout(this.timer); },
  async refresh(before) {
    if (this.loading || !this.visible) return;
    clearTimeout(this.timer);
    this.loading = true;
    try {
      const page = await api.request(this.path + (before ? '?before=' + before : ''));
      if (!this.visible) return;
      const previous = this.data.items[this.data.items.length - 1]?.id;
      for (const message of page.items) this.messages.set(message.id, { ...message, time: messageTime(message.created_at) });
      const items = [...this.messages.values()].sort((a, b) => a.id - b.id);
      const last = items[items.length - 1]?.id;
      this.setData({ loaded: true, items, courierName: page.participants?.courier_name || '',
        customerName: page.participants?.customer_name || '', canCall: Boolean(page.can_call_courier), canSend: page.can_send, error: '',
        ...((before || !previous) ? { hasOlder: page.has_older } : {}),
        ...(!before && last && previous !== last ? { scrollTarget: 'message-' + last } : {}) });
    } catch (error) {
      if (this.visible) {
        if (error.status === 401 || error.status === 404) {
          this.messages.clear();
          this.setData({ items: [], canSend: false, hasOlder: false, courierName: '', customerName: '', canCall: false });
        }
        this.setData({ error: error.message });
      }
    } finally {
      this.loading = false;
      if (this.visible) this.timer = setTimeout(() => this.refresh(), 5000);
    }
  },
  async callCourier() {
    if (!this.data.canCall || this.data.calling) return;
    this.setData({ calling: true });
    try {
      const { phone } = await api.request(this.orderPath + '/courier-contact');
      if (!this.visible) return;
      if (!/^1[3-9]\d{9}$/.test(phone)) throw new Error('骑手号码暂不可用，可以留言联系');
      await new Promise((resolve, reject) => wx.makePhoneCall({ phoneNumber: phone, success: resolve, fail: reject }));
    } catch (error) {
      if (this.visible && !String(error.errMsg || '').includes('cancel')) {
        wx.showModal({ title: '暂时无法呼叫', content: error.message || '请稍后重试，或给骑手留言。', showCancel: false });
      }
    } finally {
      if (!this.unloaded) this.setData({ calling: false });
    }
  },
  older() { const first = this.data.items[0]; if (first) this.refresh(first.id); },
  input(event) { this.setData({ message: event.detail.value }); },
  async send() {
    const message = this.data.message.trim();
    if (!message || this.data.sending || !this.data.canSend) return;
    if (this.draft?.message !== message) this.draft = { message, request_key: api.requestKey() };
    this.setData({ sending: true, error: '' });
    try {
      await api.request(this.path, { method: 'POST', data: this.draft });
      this.draft = null;
      if (this.visible) {
        if (this.data.message.trim() === message) this.setData({ message: '' });
        await this.refresh();
      }
    } catch (error) { if (this.visible) this.setData({ error: error.message }); }
    finally { if (!this.unloaded) this.setData({ sending: false }); }
  }
});
