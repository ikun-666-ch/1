const api = require('../../api');

const emptyAuthErrors = { username: '', password: '', confirmation: '' };

const orderFilters = [
  { key: 'all', label: '全部' }, { key: 'unpaid', label: '待付款' },
  { key: 'active', label: '进行中' }, { key: 'delivered', label: '待收货' }
];

function orderRow(order) {
  const unpaid = order.status === 'pending' && order.payment_status === 'unpaid';
  const date = new Date(Number(order.created_at) * 1000);
  const pad = n => String(n).padStart(2, '0');
  const placedAt = order.created_at && Number.isFinite(date.getTime())
    ? (date.getMonth() + 1) + '月' + date.getDate() + '日 ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) : '';
  return { ...order, placedAt, label: unpaid ? '待付款' : api.statuses[order.status],
    action: unpaid ? '去付款' : order.status === 'delivered' ? '查看并确认' : '查看详情' };
}

Page({
  data: { tabs: [{ key: 'orders', label: '订单' }, { key: 'new', label: '下单' }, { key: 'me', label: '我的' }], tab: 'orders', username: '', password: '', confirmation: '', register: false, me: null,
    authErrors: emptyAuthErrors, authPending: false,
    needsStudent: false, needsPhone: false, error: '', busy: false, pointsLoaded: false, pickups: [], deliveries: [],
    orderFilters, orderFilter: 'all', profileEditor: '', quoteBusy: false, quoteError: '', orders: [], pickupIndex: -1, deliveryIndex: -1, pickupCode: '', note: '',
    studentNumber: '', displayName: '', quote: null, wallet: null, health: null, currentPassword: '', newPassword: '' },

  onShow() { this.refresh(); },
  onPullDownRefresh() { this.refresh().finally(() => wx.stopPullDownRefresh()); },
  async perform(action) {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '' });
    try { await action(); }
    catch (error) {
      if (error.status === 401 && !api.session()) this.setData({ me: null, authPending: false });
      this.setData({ error: error.message });
    } finally { this.setData({ busy: false }); }
  },
  refresh() { return this.perform(() => this.load()); },
  async load() {
    if (api.session() && !this.data.me) this.setData({ authPending: true });
    const health = this.data.health || await api.request('/health', { auth: false });
    this.setData({ health });
    if (!api.session()) { this.setData({ me: null, authPending: false }); return; }
    const me = await api.request('/api/me');
    if (this.data.me?.id !== me.id) {
      this.deliveryDraftReady = false;
      this.quoteRevision = (this.quoteRevision || 0) + 1;
      this.setData({ pickupIndex: -1, deliveryIndex: -1, pickupCode: '', note: '', deliveryHint: '',
        quote: null, quoteBusy: false, quoteError: '', pickups: [], deliveries: [], pointsLoaded: false });
    }
    const needsStudent = health.student_verification_required && !me.student_number_set && !me.roles.includes('admin');
    const needsPhone = health.order_communication_required && !me.phone_verified;
    this.setData({ me, needsStudent, needsPhone, authPending: false, displayName: me.display_name });
    if (needsStudent || needsPhone) return;
    if (this.data.tab === 'orders' || this.data.tab === 'new') {
      const isCheckout = this.data.tab === 'new';
      const filter = isCheckout ? 'all' : this.data.orderFilter;
      const [orders, points] = await Promise.all([
        api.request('/api/customer/orders?limit=30&filter=' + filter), api.request('/api/pois')
      ]);
      const active = points.items.filter(point => point.routing_enabled);
      const pickups = active.filter(point => point.type === 'pickup');
      const deliveries = active.filter(point => point.type === 'delivery');
      const pickupId = this.data.pickups[this.data.pickupIndex]?.id;
      let deliveryId = this.data.deliveries[this.data.deliveryIndex]?.id;
      let note = this.data.note;
      let deliveryHint = this.data.deliveryHint || '';
      if (isCheckout && !this.deliveryDraftReady) {
        const last = orders.items[0];
        if (last) {
          try {
            const previous = await api.request('/api/customer/orders/' + encodeURIComponent(last.id));
            deliveryId = previous.delivery_poi_id;
            note = previous.note || '';
            deliveryHint = '已带入上次的送达信息，可直接修改';
          } catch (error) {
            if (error.status === 401) throw error;
            deliveryHint = '暂时无法读取上次的送达信息，可手动填写';
          }
        }
        this.deliveryDraftReady = true;
      }
      const deliveryIndex = deliveries.findIndex(point => point.id === deliveryId);
      if (deliveryId && deliveryIndex < 0) {
        note = '';
        deliveryHint = '原送达点已停用，请重新选择并填写备注';
        this.quoteRevision = (this.quoteRevision || 0) + 1;
        this.setData({ quote: null, quoteBusy: false, quoteError: '' });
      }
      this.setData({
        ...(isCheckout ? {} : { orders: orders.items.map(orderRow) }),
        pickups, deliveries, pointsLoaded: true,
        pickupNames: ['选择取件点', ...pickups.map(point => point.name)],
        deliveryNames: ['选择送达点', ...deliveries.map(point => point.name)],
        pickupIndex: pickups.findIndex(point => point.id === pickupId),
        deliveryIndex, note, deliveryHint
      });
    } else if (health.wallet_enabled) {
      const wallet = await api.request('/api/wallet');
      this.setData({ wallet: { available: api.money(wallet.available_cents), earnings: api.money(wallet.earnings_cents), canWithdraw: wallet.can_withdraw } });
    }
  },
  input(event) {
    const field = event.currentTarget.dataset.field;
    const changes = { [field]: event.detail.value };
    if (field === 'note') changes.deliveryHint = '';
    if (Object.prototype.hasOwnProperty.call(emptyAuthErrors, field)) {
      changes['authErrors.' + field] = '';
      changes.error = '';
      if (field === 'password') changes['authErrors.confirmation'] = '';
    }
    this.setData(changes);
  },
  setTab(event) {
    const tab = event.currentTarget.dataset.tab;
    if (tab === this.data.tab || this.data.busy) return;
    this.setData({ tab, profileEditor: '', currentPassword: '', newPassword: '', error: '' });
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
    return this.refresh();
  },
  selectFilter(event) {
    const orderFilter = event.currentTarget.dataset.filter;
    if (this.data.busy || this.data.orderFilter === orderFilter) return;
    this.setData({ orderFilter, orders: [] });
    return this.perform(async () => {
      const orders = await api.request('/api/customer/orders?limit=30&filter=' + orderFilter);
      this.setData({ orders: orders.items.map(orderRow) });
    });
  },
  toggleEditor(event) {
    if (this.data.busy) return;
    const editor = event.currentTarget.dataset.editor;
    this.setData({ profileEditor: this.data.profileEditor === editor ? '' : editor,
      displayName: this.data.me.display_name, currentPassword: '', newPassword: '', error: '' });
  },
  openPhone() { if (!this.data.busy) wx.navigateTo({ url: '/pages/phone/index' }); },
  openWallet(event) {
    const action = event.currentTarget.dataset.action;
    wx.navigateTo({ url: '/pages/wallet/index?action=' + action });
  },
  toggleRegister() {
    if (this.data.busy || this.data.authPending) return;
    this.setData({ register: !this.data.register, password: '', confirmation: '', authErrors: { ...emptyAuthErrors }, error: '' });
  },
  signIn() { return this.perform(async () => {
    const { password, confirmation, register } = this.data;
    const username = this.data.username.trim();
    const errors = { ...emptyAuthErrors };
    if (!username) errors.username = '请输入账号';
    else if (register && !/^[a-z0-9_.-]{3,50}$/.test(username)) errors.username = '请输入 3–50 位小写字母、数字、点、下划线或短横线';

    if (!password.trim()) errors.password = '请输入密码';
    else if (register && (password.length < 6 || password.length > 128)) errors.password = '密码须为 6–128 位';

    if (register) {
      if (!confirmation) errors.confirmation = '请再次输入密码';
      else if (password !== confirmation) errors.confirmation = '两次密码不一致';
    }
    this.setData({ authErrors: errors });
    if (Object.values(errors).some(Boolean)) return;

    try { await api.signIn(username, password, register); }
    catch (error) {
      if (register && error.status === 409) {
        this.setData({ 'authErrors.username': '该账号已注册。可直接登录或换一个账号。' });
        return;
      }
      throw error;
    }

    this.setData({ username, password: '', confirmation: '', register: false, authPending: true });
    if (register) wx.showToast({ title: '注册成功' });
    await this.load();
  }); },
  signOut() { return this.perform(async () => {
    this.quoteRevision = (this.quoteRevision || 0) + 1;
    try { await api.signOut(); }
    finally { this.setData({ me: null, needsStudent: false, needsPhone: false, wallet: null, orders: [], orderFilter: 'all', profileEditor: '', currentPassword: '', newPassword: '', quoteBusy: false, quoteError: '', pickups: [], deliveries: [], pointsLoaded: false,
      pickupIndex: -1, deliveryIndex: -1, quote: null, tab: 'orders', username: '', displayName: '', studentNumber: '',
      authPending: false, register: false, password: '', confirmation: '', authErrors: { ...emptyAuthErrors } }); }
  }); },
  saveStudent() { return this.perform(async () => {
    const studentNumber = this.data.studentNumber.trim();
    if (!/^[0-9]{14}$/.test(studentNumber)) throw new Error('请输入 14 位数字学号');
    await api.request('/api/profile/student-number', { method: 'PUT', data: { student_number: studentNumber } });
    this.setData({ studentNumber: '' });
    await this.load();
  }); },
  saveName() { return this.perform(async () => {
    const displayName = this.data.displayName.trim();
    if (!displayName) throw new Error('请输入昵称');
    await api.request('/api/profile/name', { method: 'PUT', data: { display_name: displayName } });
    await this.load();
    this.setData({ profileEditor: '' });
    wx.showToast({ title: '昵称已保存' });
  }); },
  savePassword() { return this.perform(async () => {
    const { currentPassword, newPassword } = this.data;
    if (!currentPassword) throw new Error('请输入原密码');
    if (!newPassword.trim() || newPassword.length < 6 || newPassword.length > 128) throw new Error('新密码须为 6–128 位');
    await api.request('/api/profile/password', { method: 'PUT', data: { current_password: currentPassword, new_password: newPassword } });
    this.setData({ profileEditor: '', currentPassword: '', newPassword: '' });
    wx.showToast({ title: '密码已保存' });
  }); },
  selectPoint(event) {
    this.quoteRevision = (this.quoteRevision || 0) + 1;
    const field = event.currentTarget.dataset.field;
    this.setData({ [field]: Number(event.detail.value) - 1, ...(field === 'deliveryIndex' ? { deliveryHint: '' } : {}), quote: null, quoteBusy: false, quoteError: '', error: '' });
    this.refreshQuote();
  },
  payload() {
    const { pickups, deliveries, pickupIndex, deliveryIndex, pickupCode, note } = this.data;
    if (!pickups[pickupIndex] || !deliveries[deliveryIndex]) throw new Error('请选择取件点和送达点');
    return { pickup_poi_id: pickups[pickupIndex].id, delivery_poi_id: deliveries[deliveryIndex].id,
      pickup_code: pickupCode.trim(), note: note.trim() };
  },
  refreshQuote() {
    let data;
    try { data = this.payload(); } catch { return; }
    const revision = (this.quoteRevision || 0) + 1;
    this.quoteRevision = revision;
    this.setData({ quoteBusy: true, quoteError: '', quote: null });
    return api.request('/api/customer/orders/quote', { method: 'POST', data }).then(quote => {
      if (this.quoteRevision === revision) this.setData({ quote, quoteBusy: false });
    }).catch(error => {
      if (this.quoteRevision === revision) this.setData({ quoteBusy: false, quoteError: error.message });
    });
  },
  create() { return this.perform(async () => {
    const data = this.payload();
    if (!this.data.quote) throw new Error('请先确认报价');
    const signature = JSON.stringify(data);
    const storageKey = 'qinghe-order-intent-' + this.data.me.id;
    const stored = wx.getStorageSync(storageKey) || {};
    if (stored.key && stored.signature !== signature) {
      try {
        const previous = await api.request('/api/customer/order-requests/' + stored.key);
        wx.removeStorageSync(storageKey);
        this.deliveryDraftReady = false;
        this.openOrder(previous.id);
        return;
      } catch (error) { if (error.status !== 404) throw error; }
    }
    const key = stored.signature === signature ? stored.key : api.requestKey();
    wx.setStorageSync(storageKey, { signature, key });
    const order = await api.request('/api/customer/orders', { method: 'POST', data, key });
    wx.removeStorageSync(storageKey);
    this.deliveryDraftReady = false;
    this.quoteRevision += 1;
    this.setData({ quote: null, pickupIndex: -1, deliveryIndex: -1, pickupCode: '', note: '', deliveryHint: '', orderFilter: 'all', tab: 'orders' });
    this.openOrder(order.id);
  }); },
  showOrder(event) { this.openOrder(event.currentTarget.dataset.id); },
  openOrder(id) { wx.navigateTo({ url: '/pages/order/index?id=' + encodeURIComponent(id) }); }
});
