/**
 * 真实业务数据层：所有数据来自线上后端 https://eurasia.help。
 * 页面只调用本层，不直接发请求；本层把后端的 snake_case 订单统一装饰成页面字段。
 * 所有方法与演示版保持相同签名：Promise<{ data, error, message }>。
 */
const api = require('./api');
const logic = require('./logic');

// 真实校园点位由 GET /api/pois 加载（西安欧亚学院 59 个点位）。
// 用户端下单的取件点固定为任务书指定的三家校内快递点：菜鸟驿站、顺丰、京东。
const PICKUP_IDS = ['EU-CN', 'EU-SF', 'EU-JD'];
const PICKUP_SHORT = { 'EU-CN': '菜鸟驿站', 'EU-SF': '顺丰', 'EU-JD': '京东' };
// 用户端不展示为送达点：图书馆（含图书馆柜/快递柜类点位）为学习场所，不作为快递交接点。
// 除按 id 排除外再按名称关键字兜底，后端点位库增改时也一律不展示。
const EXCLUDED_DELIVERY_IDS = ['LIBRARY'];
const EXCLUDED_DELIVERY_KEYWORDS = ['图书馆', '柜'];

function isExcludedDelivery(p) {
  if (EXCLUDED_DELIVERY_IDS.indexOf(p.id) >= 0) return true;
  const name = String(p.name || '');
  for (let i = 0; i < EXCLUDED_DELIVERY_KEYWORDS.length; i++) {
    if (name.indexOf(EXCLUDED_DELIVERY_KEYWORDS[i]) >= 0) return true;
  }
  return false;
}
let PICKUP_POINTS = [];
let DELIVERY_POINTS = [];

function pointById(id) {
  const all = PICKUP_POINTS.concat(DELIVERY_POINTS);
  for (let i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
  return null;
}

function shortName(name) {
  const text = String(name || '');
  return text.length > 12 ? text.slice(0, 12) + '…' : text;
}

/** 加载真实取送点；成功时同步更新模块内的点位表。 */
async function loadPoints() {
  const result = await api.wrap(api.request('/api/pois'));
  if (result.error) return result;
  const items = (result.data && result.data.items) || [];
  const pickups = [];
  const deliveries = [];
  items.forEach(function (p) {
    const point = {
      id: p.id, name: p.name, short: shortName(p.name),
      lng: p.longitude, lat: p.latitude,
      type: p.type, node: p.node, routing_enabled: p.routing_enabled
    };
    if (p.type === 'pickup' && PICKUP_IDS.indexOf(p.id) >= 0) {
      point.short = PICKUP_SHORT[p.id] || point.short;
      pickups.push(point);
    } else if (p.type === 'delivery' && !isExcludedDelivery(p)) deliveries.push(point);
  });
  // 保持菜鸟驿站 → 顺丰 → 京东的固定顺序，与任务书一致。
  pickups.sort(function (a, b) { return PICKUP_IDS.indexOf(a.id) - PICKUP_IDS.indexOf(b.id); });
  PICKUP_POINTS = pickups;
  DELIVERY_POINTS = deliveries;
  return { data: { pickups: pickups, deliveries: deliveries, total: items.length, example: result.data.example }, error: null };
}

function getPickupPoints() { return PICKUP_POINTS; }
function getDeliveryPoints() { return DELIVERY_POINTS; }

function money(value) {
  return Number(value || 0).toFixed(2);
}

/** 把后端真实 order_events 装饰成时间轴数据（倒序，最新在最上）。 */
function decorateEvents(events) {
  return (events || []).map(function (e) {
    return {
      kind: e.kind,
      label: logic.eventLabel(e),
      time: logic.formatTime(e.occurred_at),
      reason: e.reason || '',
      to: e.to_status || ''
    };
  }).reverse();
}

/** 把后端订单（列表项或详情）装饰成页面使用的字段。 */
function decorate(order) {
  const o = Object.assign({}, order);
  o.amount = money(o.amount != null ? o.amount : o.amount_cents / 100);
  o.placedAt = logic.formatTime(o.created_at || o.placed_at);
  o.label = logic.statusLabel(o);
  o.action = logic.orderAction(o);
  o.stage = logic.progressStage(o);
  o.pickup_name = o.pickup_name || (pointById(o.pickup_poi_id) ? pointById(o.pickup_poi_id).short : o.pickup_poi_id) || '';
  o.delivery_name = o.delivery_name || (pointById(o.delivery_poi_id) ? pointById(o.delivery_poi_id).short : o.delivery_poi_id) || '';
  o.courier = o.courier || null;
  o.events = decorateEvents(o.events);
  return o;
}

// ---------- 账号 ----------
function me() { return api.wrap(api.request('/api/me')); }
function profile() { return api.wrap(api.request('/api/profile')); }
function saveStudentNumber(studentNumber) {
  return api.wrap(api.request('/api/profile/student-number', {
    method: 'PUT', data: { student_number: studentNumber }
  }));
}
function phoneChallenge(phone) {
  return api.wrap(api.request('/api/profile/phone/challenge', { method: 'POST', data: { phone: phone } }));
}
function phoneCode(phone, challengeId, sliderPosition) {
  return api.wrap(api.request('/api/profile/phone/code', {
    method: 'POST', data: { phone: phone, challenge_id: challengeId, slider_position: Number(sliderPosition) }
  }));
}
function bindPhone(phone, code) {
  return api.wrap(api.request('/api/profile/phone', {
    method: 'PUT', data: { phone: phone, code: code }
  }));
}
function health() { return api.wrap(api.request('/health', { auth: false })); }

// ---------- 下单 ----------
/** 真实报价：金额、距离、计价规则均由服务端计算。 */
function quote(draft) {
  return api.wrap(api.request('/api/customer/orders/quote', {
    method: 'POST', data: logic.orderPayload(draft)
  })).then(function (result) {
    if (result.error) return result;
    const q = result.data || {};
    return {
      data: {
        amount: money(q.amount),
        distance_meters: Math.round(Number(q.distance_m || 0)),
        currency: q.currency || 'CNY',
        payment_provider: q.payment_provider,
        pricing: q.pricing || null
      },
      error: null
    };
  });
}

function createOrder(draft) {
  const err = logic.validateDraft(draft);
  if (err) return Promise.resolve({ data: null, error: 'INVALID_PAYLOAD', message: err });
  return api.wrap(api.request('/api/customer/orders', {
    method: 'POST', key: logic.requestKey(), data: logic.orderPayload(draft)
  })).then(function (result) {
    if (result.error) return result;
    return { data: decorate(result.data), error: null };
  });
}

// ---------- 订单 ----------
function listOrders(filter) {
  const f = filter || 'all';
  return api.wrap(api.request('/api/customer/orders?limit=100&filter=' + f)).then(function (result) {
    if (result.error) return result;
    const items = ((result.data && result.data.items) || []).map(decorate);
    items.sort(function (a, b) { return Number(b.created_at || 0) - Number(a.created_at || 0); });
    return { data: items, error: null, total: result.data.total };
  });
}

function summary() {
  return api.wrap(api.request('/api/customer/summary')).then(function (r) {
    if (r.error) return r;
    return { data: (r.data && r.data.counts) || {}, error: null };
  });
}

function tracking(id) { return api.wrap(api.request('/api/customer/orders/' + id + '/tracking')); }

/** 订单详情 = 后端详情 + 真实配送跟踪（含骑手位置与路径）。 */
function getOrder(id) {
  return Promise.all([
    api.wrap(api.request('/api/customer/orders/' + id)),
    tracking(id)
  ]).then(function (results) {
    const detail = results[0];
    if (detail.error) return detail;
    const o = decorate(detail.data);
    const track = results[1];
    if (!track.error && track.data) {
      o.courier = track.data.courier || null;
      o.coordinates = track.data.coordinates || [];
      o.distance_m = track.data.distance_m;
      o.coordinate_system = track.data.coordinate_system;
      o.path_kind = track.data.path_kind;
      o.pickup_point = track.data.pickup || null;
      o.delivery_point = track.data.delivery || null;
    }
    return { data: o, error: null };
  });
}

function payOrder(id) {
  return api.wrap(api.request('/api/customer/orders/' + id + '/pay', { method: 'POST' })).then(function (r) {
    return r.error ? r : { data: decorate(r.data), error: null };
  });
}

function cancelOrder(id) {
  return api.wrap(api.request('/api/customer/orders/' + id + '/cancel', {
    method: 'POST', data: { reason: '用户在小程序端主动取消' }
  })).then(function (r) { return r.error ? r : { data: decorate(r.data), error: null }; });
}

function confirmOrder(id) {
  return api.wrap(api.request('/api/customer/orders/' + id + '/confirm', { method: 'POST' })).then(function (r) {
    return r.error ? r : { data: decorate(r.data), error: null };
  });
}

module.exports = {
  PICKUP_POINTS: getPickupPoints, DELIVERY_POINTS: getDeliveryPoints,
  getPickupPoints, getDeliveryPoints, pointById, loadPoints, isExcludedDelivery,
  me, profile, saveStudentNumber, phoneChallenge, phoneCode, bindPhone, health,
  quote, createOrder, listOrders, summary, tracking, getOrder,
  payOrder, cancelOrder, confirmOrder, decorate, decorateEvents
};
