/**
 * 用户端核心业务规则（下单 / 配送进度 / 确认收货）。
 * 与项目 repo/miniprogram/user-logic.js 的规则保持一致，纯函数、无 wx 依赖，
 * 便于单元测试。页面通过 require 复用，避免同一状态在多处写出不同结果。
 */

const STATUS_LABELS = {
  pending: '待接单', accepted: '待取件', picked: '已取件', delivering: '配送中',
  delivered: '待确认', completed: '已完成', cancelled: '已取消'
};

const PROGRESS_LABELS = ['下单', '接单', '取件', '配送', '送达', '完成'];
const PROGRESS_STAGE = {
  pending: 0, accepted: 1, picked: 2, delivering: 3, delivered: 4, completed: 5
};

/** 骑手端推进顺序：模拟演示时按此顺序逐步推进订单状态。 */
const NEXT_STATUS = {
  pending: 'accepted', accepted: 'picked', picked: 'delivering',
  delivering: 'delivered', delivered: 'completed'
};

const ORDER_FILTERS = [
  { key: 'all', label: '全部' }, { key: 'active', label: '进行中' },
  { key: 'delivered', label: '待收货' }, { key: 'completed', label: '已完成' }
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
  if (order && order.status === 'delivered') return '查看并确认';
  return '查看详情';
}

function formatMoney(cents) {
  return (Number(cents || 0) / 100).toFixed(2);
}

function formatTime(seconds) {
  if (!seconds) return '';
  const date = new Date(Number(seconds) * 1000);
  if (!Number.isFinite(date.getTime())) return '';
  const pad = n => String(n).padStart(2, '0');
  return (date.getMonth() + 1) + '月' + date.getDate() + '日 ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
}

/** 订单进度阶段索引；已取消或无状态返回 -1，界面据此隐藏进度条。 */
function progressStage(order) {
  if (!order || order.status === 'cancelled') return -1;
  const stage = PROGRESS_STAGE[order.status];
  return typeof stage === 'number' ? stage : -1;
}

/** 付款按钮：仅未付款的待接单订单出现。价格永远来自服务端（演示版来自报价函数）。 */
function canPay(order) {
  return isUnpaid(order);
}

/** 后端 order_events 的事件种类 → 用户可读的进度描述。 */
const EVENT_LABELS = {
  created: '订单已创建，等待付款',
  wallet_paid: '钱包支付成功，等待骑手接单',
  mock_paid: '支付成功，等待骑手接单',
  dispatch: '配送调度更新',
  start_delivery: '骑手开始配送',
  confirmed: '已确认收货，订单完成',
  cancelled: '订单已取消'
};

/** 把服务端真实事件翻译成时间轴文字；dispatch 类事件按目标状态细分。 */
function eventLabel(event) {
  if (!event) return '';
  const kind = event.kind || '';
  if (kind === 'dispatch') {
    const status = event.to_status || '';
    const map = {
      accepted: '骑手已接单', picked: '骑手已取件',
      delivering: '骑手正在配送', delivered: '快递已送达，等待确认收货',
      pending: '等待骑手接单'
    };
    return map[status] || (STATUS_LABELS[status] || EVENT_LABELS.dispatch);
  }
  return EVENT_LABELS[kind] || (STATUS_LABELS[event.to_status] || kind);
}

/**
 * 后端 /tracking 返回 WGS84 坐标，微信小程序地图使用 GCJ-02，
 * 直接叠加会有约 500 米偏移，因此在客户端做标准转换。
 */
function wgs84ToGcj02(lng, lat) {
  const a = 6378245.0;
  const ee = 0.00669342162296594323;
  const x = Number(lng);
  const y = Number(lat);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return { longitude: x, latitude: y };
  if (x < 73.66 || x > 135.05 || y < 3.86 || y > 53.55) return { longitude: x, latitude: y };
  function latOffset(xx, yy) {
    let r = -100 + 2 * xx + 3 * yy + 0.2 * yy * yy + 0.1 * xx * yy + 0.2 * Math.sqrt(Math.abs(xx));
    r += (20 * Math.sin(6 * xx * Math.PI) + 20 * Math.sin(2 * xx * Math.PI)) * 2 / 3;
    r += (20 * Math.sin(yy * Math.PI) + 40 * Math.sin(yy / 3 * Math.PI)) * 2 / 3;
    r += (160 * Math.sin(yy / 12 * Math.PI) + 320 * Math.sin(yy * Math.PI / 30)) * 2 / 3;
    return r;
  }
  function lngOffset(xx, yy) {
    let r = 300 + xx + 2 * yy + 0.1 * xx * xx + 0.1 * xx * yy + 0.1 * Math.sqrt(Math.abs(xx));
    r += (20 * Math.sin(6 * xx * Math.PI) + 20 * Math.sin(2 * xx * Math.PI)) * 2 / 3;
    r += (20 * Math.sin(xx * Math.PI) + 40 * Math.sin(xx / 3 * Math.PI)) * 2 / 3;
    r += (150 * Math.sin(xx / 12 * Math.PI) + 300 * Math.sin(xx / 30 * Math.PI)) * 2 / 3;
    return r;
  }
  const dLat = latOffset(x - 105.0, y - 35.0);
  const dLng = lngOffset(x - 105.0, y - 35.0);
  const radLat = y / 180.0 * Math.PI;
  let magic = Math.sin(radLat);
  magic = 1 - ee * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  const dLat2 = (dLat * 180.0) / ((a * (1 - ee)) / (magic * sqrtMagic) * Math.PI);
  const dLng2 = (dLng * 180.0) / (a / sqrtMagic * Math.cos(radLat) * Math.PI);
  return { longitude: x + dLng2, latitude: y + dLat2 };
}

/** 免费取消仅限尚未取件的订单（待付款 / 待接单 / 待取件），已退款订单不可重复取消。 */
function canCancel(order) {
  if (!order || order.payment_status === 'refunded') return false;
  return isUnpaid(order) || order.status === 'pending' || order.status === 'accepted';
}

/** 确认收货只在骑手已送达、待买家确认的状态可用。 */
function canConfirm(order) {
  return !!order && order.status === 'delivered';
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
  if (!draft || !draft.pickupId) missing.push('取件点');
  if (!draft || !draft.deliveryId) missing.push('送达点');
  return missing.length ? '请选择' + missing.join('和') : '';
}

/**
 * 规范化下单载荷：只携带计价所需字段，绝不携带客户端价格/金额，
 * 取件码按字符串保留前导零，备注去除首尾空白。
 */
function orderPayload(draft) {
  return {
    pickup_poi_id: draft.pickupId,
    delivery_poi_id: draft.deliveryId,
    pickup_code: String(draft.pickupCode == null ? '' : draft.pickupCode).trim(),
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
  STATUS_LABELS, PROGRESS_LABELS, PROGRESS_STAGE, NEXT_STATUS, ORDER_FILTERS, EVENT_LABELS,
  isUnpaid, statusLabel, orderAction, eventLabel, formatMoney, formatTime,
  progressStage, canPay, canCancel, canConfirm, courierLocationVisible,
  validateDraft, orderPayload, requestKey, wgs84ToGcj02
};
