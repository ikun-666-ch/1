import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 小程序运行在微信 CommonJS 环境，而本仓库 package 为 ESM；用薄包装加载源码，
// 保证测到的就是 miniprogram-user 页面实际 require 的那份逻辑。
function loadLogic() {
  const code = readFileSync(new URL('../miniprogram-user/utils/logic.js', import.meta.url), 'utf8');
  const moduleObj = { exports: {} };
  new Function('module', 'exports', code)(moduleObj, moduleObj.exports);
  return moduleObj.exports;
}
const logic = loadLogic();

// ---- 状态与进度展示 ----

test('未付款待接单显示「待付款」，送达后显示「待确认」', () => {
  assert.equal(logic.statusLabel({ status: 'pending', payment_status: 'unpaid' }), '待付款');
  assert.equal(logic.statusLabel({ status: 'delivered' }), '待确认');
  assert.equal(logic.orderAction({ status: 'delivered' }), '查看并确认');
});

test('六阶段进度映射，取消订单隐藏进度条', () => {
  assert.equal(logic.PROGRESS_LABELS.length, 6);
  assert.equal(logic.progressStage({ status: 'delivering' }), 3);
  assert.equal(logic.progressStage({ status: 'completed' }), 5);
  assert.equal(logic.progressStage({ status: 'cancelled' }), -1);
});

// ---- 确认收货与状态机约束 ----

test('确认收货仅 delivered 可用', () => {
  assert.equal(logic.canConfirm({ status: 'delivered' }), true);
  assert.equal(logic.canConfirm({ status: 'delivering' }), false);
  assert.equal(logic.canConfirm(null), false);
});

test('已退款订单不可重复取消，付款按钮仅待付款出现', () => {
  assert.equal(logic.canCancel({ status: 'accepted', payment_status: 'refunded' }), false);
  assert.equal(logic.canCancel({ status: 'accepted' }), true);
  assert.equal(logic.canCancel({ status: 'completed' }), false);
  assert.equal(logic.canPay({ status: 'pending', payment_status: 'unpaid' }), true);
  assert.equal(logic.canPay({ status: 'pending', payment_status: 'paid' }), false);
});

// ---- 后端事件流与坐标系 ----

test('后端事件翻译为中文进度文字', () => {
  assert.equal(logic.eventLabel({ kind: 'dispatch', to_status: 'picked' }), '骑手已取件');
  assert.equal(logic.eventLabel({ kind: 'dispatch', to_status: 'delivered' }), '快递已送达，等待确认收货');
  assert.equal(logic.eventLabel({ kind: 'confirmed' }), '已确认收货，订单完成');
});

test('WGS84→GCJ-02 转换，境外坐标原样返回', () => {
  const g = logic.wgs84ToGcj02(108.91919, 34.1786);
  assert.ok(g.longitude > 108.91919 && g.longitude < 108.93);
  assert.ok(Math.abs(g.latitude - 34.1786) < 0.01);
  const out = logic.wgs84ToGcj02(0, 0);
  assert.equal(out.longitude, 0);
});

// ---- 下单载荷与幂等 ----

test('下单载荷为 snake_case 且绝不携带金额', () => {
  const body = logic.orderPayload({ pickupId: 'EU-CN', deliveryId: 'ACTIVITY', pickupCode: '008821', note: '  放前台  ' });
  assert.deepEqual(body, {
    pickup_poi_id: 'EU-CN', delivery_poi_id: 'ACTIVITY', pickup_code: '008821', note: '放前台'
  });
  assert.equal(Object.hasOwn(body, 'amount'), false);
  assert.equal(Object.hasOwn(body, 'price'), false);
});

test('幂等键格式符合 8-64 位约束', () => {
  const key = logic.requestKey(1766000000000, () => 0.123456789);
  assert.match(key, /^mini-[a-z0-9]+-[a-z0-9]+$/);
  assert.ok(key.length >= 8 && key.length <= 64);
  assert.notEqual(key, logic.requestKey(1766000000000, () => 0.987654321));
});

test('下单校验与骑手位置可见性', () => {
  assert.equal(logic.validateDraft({ pickupId: '', deliveryId: '' }), '请选择取件点和送达点');
  assert.equal(logic.validateDraft({ pickupId: 'EU-CN', deliveryId: 'ACTIVITY' }), '');
  assert.equal(logic.courierLocationVisible(
    { status: 'delivering' }, { location_status: 'available', location: { longitude: 108.9, latitude: 34.1 } }
  ), true);
  assert.equal(logic.courierLocationVisible({ status: 'completed' }, { location_status: 'available' }), false);
});
