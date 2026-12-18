import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 小程序运行在微信 CommonJS 环境，而本仓库 package 为 ESM；用薄包装加载源码，
// 保证测到的就是页面实际 require 的那份逻辑，而不是测试里复制的副本。
function loadLogic() {
  const code = readFileSync(new URL('../miniprogram/user-logic.js', import.meta.url), 'utf8');
  const moduleObj = { exports: {} };
  new Function('module', 'exports', code)(moduleObj, moduleObj.exports);
  return moduleObj.exports;
}
const logic = loadLogic();

const order = (status, extra = {}) => ({ status, ...extra });

// ---- 下单（UC-02）----

test('下单载荷只保留服务端计价字段，取件码前导零不丢失、备注去空白', () => {
  const payload = logic.orderPayload({
    pickup: { id: 'P1' }, delivery: { id: 'D1' },
    pickup_code: ' 000123 ', note: '  入口交付  ', amount: 0.01, price: 999
  });
  assert.deepEqual(payload, { pickup_poi_id: 'P1', delivery_poi_id: 'D1', pickup_code: '000123', note: '入口交付' });
  assert.equal(Object.hasOwn(payload, 'amount'), false, '客户端价格不得进入下单载荷');
  assert.equal(Object.hasOwn(payload, 'price'), false);
});

test('下单必须选择取件点和送达点，缺失时给出明确提示', () => {
  assert.equal(logic.validateDraft({ pickup: { id: 'P1' }, delivery: { id: 'D1' } }), '');
  assert.match(logic.validateDraft({ pickup: null, delivery: { id: 'D1' } }), /取件点/);
  assert.match(logic.validateDraft({ pickup: { id: 'P1' }, delivery: null }), /送达点/);
  assert.match(logic.validateDraft({}), /取件点和送达点/);
});

test('幂等键可注入时钟与随机源，同一输入稳定、不同输入不同', () => {
  assert.equal(logic.requestKey(1000, () => 0.5), 'mini-' + (1000).toString(36) + '-' + 'i');
  const a = logic.requestKey(1000, () => 0.1);
  const b = logic.requestKey(1000, () => 0.2);
  assert.notEqual(a, b);
  assert.match(logic.requestKey(), /^mini-/);
});

test('未付款订单在用户侧显示为待付款，动作为去付款', () => {
  const unpaid = order('pending', { payment_status: 'unpaid' });
  assert.equal(logic.statusLabel(unpaid), '待付款');
  assert.equal(logic.orderAction(unpaid), '去付款');
  assert.equal(logic.statusLabel(order('delivering')), '配送中');
  assert.equal(logic.orderAction(order('delivered')), '查看并确认');
  assert.equal(logic.statusLabel(order('unknown')), '未知状态');
});

test('金额与下单时间格式化处理边界值', () => {
  assert.equal(logic.formatMoney(250), '2.50');
  assert.equal(logic.formatMoney(0), '0.00');
  assert.equal(logic.formatMoney(null), '0.00');
  assert.equal(logic.formatPlacedAt(0), '');
  assert.equal(logic.formatPlacedAt('bad'), '');
  assert.match(logic.formatPlacedAt(1700000000), /^\d+月\d+日 \d\d:\d\d$/);
});

// ---- 配送进度 ----

test('进度阶段按状态单调推进，取消订单隐藏进度条', () => {
  assert.equal(logic.progressStage(order('pending')), 0);
  assert.equal(logic.progressStage(order('accepted')), 1);
  assert.equal(logic.progressStage(order('picked')), 2);
  assert.equal(logic.progressStage(order('delivering')), 2);
  assert.equal(logic.progressStage(order('delivered')), 3);
  assert.equal(logic.progressStage(order('completed')), 4);
  assert.equal(logic.progressStage(order('cancelled')), -1);
  assert.equal(logic.progressStage(null), -1);
  assert.equal(logic.PROGRESS_LABELS.length, 5);
});

test('骑手坐标仅在配送中且仍共享时展示，非法坐标一律隐藏', () => {
  const live = { location_status: 'available', location: { longitude: 108.9, latitude: 34.2 } };
  assert.equal(logic.courierLocationVisible(order('delivering'), live), true);
  assert.equal(logic.courierLocationVisible(order('completed'), live), false);
  assert.equal(logic.courierLocationVisible(order('delivered'), live), false);
  assert.equal(logic.courierLocationVisible(order('delivering'), { location_status: 'not_shared_after_delivery', location: live.location }), false);
  assert.equal(logic.courierLocationVisible(order('delivering'), { location_status: 'available', location: { longitude: NaN, latitude: 34.2 } }), false);
  assert.equal(logic.courierLocationVisible(order('delivering'), null), false);
});

// ---- 确认收货与订单操作 ----

test('确认收货只在已送达待确认状态可用', () => {
  assert.equal(logic.canConfirm(order('delivered')), true);
  for (const status of ['pending', 'accepted', 'picked', 'delivering', 'completed', 'cancelled']) {
    assert.equal(logic.canConfirm(order(status)), false, status + ' 不应出现确认收货');
  }
});

test('取消仅限未取件订单，付款按钮需钱包启用且未付款', () => {
  assert.equal(logic.canCancel(order('pending')), true);
  assert.equal(logic.canCancel(order('accepted')), true);
  for (const status of ['picked', 'delivering', 'delivered', 'completed', 'cancelled']) {
    assert.equal(logic.canCancel(order(status)), false);
  }
  const unpaid = order('pending', { payment_status: 'unpaid' });
  assert.equal(logic.canPay(unpaid, true), true);
  assert.equal(logic.canPay(unpaid, false), false);
  assert.equal(logic.canPay(order('delivering'), true), false);
  assert.equal(logic.canPay(order('pending', { payment_status: 'paid' }), true), false);
});

test('送达照片仅在沟通功能开启且包裹已送达或完成之后可查看', () => {
  assert.equal(logic.hasDeliveryPhoto(order('delivered'), true), true);
  assert.equal(logic.hasDeliveryPhoto(order('completed'), true), true);
  assert.equal(logic.hasDeliveryPhoto(order('delivering'), true), false);
  assert.equal(logic.hasDeliveryPhoto(order('delivered'), false), false);
});
