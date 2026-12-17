/**
 * 用户端核心业务逻辑（下单 / 配送进度 / 确认收货）。
 *
 * 这里只放与界面和 wx API 无关的纯规则：状态文案、进度阶段、按钮可见性、
 * 下单载荷规范化等。页面通过 require 复用，测试可直接加载，避免同一条规则
 * 在首页、订单页各写一份而出现不一致。
 */

const STATUS_LABELS = {
  pending: '待接单', accepted: '待取件', picked: '已取件', delivering: '配送中',
  delivered: '待确认', completed: '已完成', cancelled: '已取消'
};

const PROGRESS_LABELS = ['下单', '接单', '配送', '送达', '完成'];
const PROGRESS_STAGE = {
  pending: 0, accepted: 1, picked: 2, delivering: 2, delivered: 3, completed: 4
};

const ORDER_FILTERS = [
  { key: 'all', label: '全部' }, { key: 'unpaid', label: '待付款' },
  { key: 'active', label: '进行中' }, { key: 'delivered', label: '待收货' }
];

/** 未付款的待接单订单在用户侧显示为「待付款」，而非服务端的 pending。 */
function isUnpaid(order) {
  return !!order && order.status === 'pending' && order.payment_status === 'unpaid';
}

function statusLabel(order) {
  if (isUnpaid(order)) return '待付款';
  return STATUS_LABELS[order && order.status] || '未知状态';
}

function orderAction(order) {
  if (isUnpaid(order)) return '去付款';
  return order && order.status === 'delivered' ? '查看并确认' : '查看详情';
}

function formatMoney(cents) {
  return (Number(cents || 0) / 100).toFixed(2);
}

function formatPlacedAt(seconds) {
  if (!seconds) return '';
  const date = new Date(Number(seconds) * 1000);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return (date.getMonth() + 1) + '月' + date.getDate() + '日 ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}

/** 订单进度阶段索引；已取消或无状态返回 -1，界面据此隐藏进度条。 */
function progressStage(order) {
  if (!order || order.status === 'cancelled') return -1;
  return PROGRESS_STAGE[order.status] ?? -1;
}

/** 付款按钮：仅钱包已启用且订单未付款时出现。价格永远来自服务端。 */
function canPay(order, walletEnabled) {
  return !!walletEnabled && isUnpaid(order);
}

/** 免费取消仅限尚未取件的订单（下单 / 待取件）。 */
function canCancel(order) {
  return !!order && (order.status === 'pending' || order.status === 'accepted');
}

/** 确认收货只在骑手已送达、待买家确认的状态可用。 */
function canConfirm(order) {
  return !!order && order.status === 'delivered';
}

function hasDeliveryPhoto(order, communicationRequired) {
  return !!communicationRequired && !!order &&
    (order.status === 'delivered' || order.status === 'completed');
}

/** 骑手实时位置仅在配送中且对方仍共享坐标时可展示。 */
function courierLocationVisible(order, courier) {
  if (!courier || courier.location_status !== 'available') return false;
  if (!order || !['accepted', 'picked', 'delivering'].includes(order.status)) return false;
  const location = courier.location || {};
  return Number.isFinite(location.longitude) && Number.isFinite(location.latitude);
}

/** 下单前校验：取件点与送达点都必须已选。返回空串表示通过。 */
function validateDraft(draft) {
  const missing = [];
  if (!draft || !draft.pickup) missing.push('取件点');
  if (!draft || !draft.delivery) missing.push('送达点');
  return missing.length ? '请选择' + missing.join('和') : '';
}

/**
 * 规范化下单载荷：只保留服务端计价所需字段，绝不携带客户端价格/金额，
 * 取件码按字符串保留前导零，备注去除首尾空白。
 */
function orderPayload(draft) {
  return {
    pickup_poi_id: draft.pickup.id,
    delivery_poi_id: draft.delivery.id,
    pickup_code: String(draft.pickup_code == null ? '' : draft.pickup_code).trim(),
    note: String(draft.note == null ? '' : draft.note).trim()
  };
}

/** 下单幂等键；注入 now/random 便于确定性测试。 */
function requestKey(now, random) {
  const base = typeof now === 'number' ? now : Date.now();
  const rand = typeof random === 'function' ? random : Math.random;
  return 'mini-' + base.toString(36) + '-' + rand().toString(36).slice(2);
}

module.exports = {
  STATUS_LABELS, PROGRESS_LABELS, PROGRESS_STAGE, ORDER_FILTERS,
  isUnpaid, statusLabel, orderAction, formatMoney, formatPlacedAt,
  progressStage, canPay, canCancel, canConfirm, hasDeliveryPhoto,
  courierLocationVisible, validateDraft, orderPayload, requestKey
};
