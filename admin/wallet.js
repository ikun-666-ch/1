import {escapeText as esc} from './campus-map.js';

const money = cents => '¥' + (Number(cents || 0) / 100).toFixed(2);
const states = {pending:'待处理', processing:'待打款', completed:'已完成', rejected:'已驳回'};
const journal = {
  signup_gift:'注册赠送', recharge:'充值到账', order_charge:'钱包付款', order_refund:'订单退款',
  rider_earnings:'配送收入', platform_commission:'平台抽成（1%）', withdrawal_hold:'提现冻结', withdrawal_release:'提现退回', withdrawal_paid:'提现打款',
};
const qrInput = '<label>收款码<input type="file" name="qr" accept="image/png,image/jpeg" required></label>';
const amountInput = '<label>金额（元）<input name="amount" type="number" min="0.01" max="99999.99" step="0.01" inputmode="decimal" required></label>';
const date = time => new Date(Number(time) * 1000).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
const submit = text => '<button type="submit">'+text+'</button>';

function qrImage(image, alt) {
  return typeof image === 'string' && /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(image)
    ? `<img class="wallet-qr" alt="${alt}" src="${image}">` : '';
}

async function readQr(file, win) {
  if (!file?.size || file.size > 200000 || !['image/png','image/jpeg'].includes(file.type))
    throw new Error('请选择 200 KB 以内的 PNG 或 JPG 收款码');
  return new Promise((resolve,reject) => {
    const reader = new win.FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('图片读取失败，请重新选择'));
    reader.readAsDataURL(file);
  });
}

function requestName(kind) { return kind === 'withdrawal' ? '提现' : '充值'; }

function customerPanel(data) {
  const recharge = data.recharge_qr
    ? `<section><h3>扫码充值</h3>${qrImage(data.recharge_qr,'平台充值收款码')}<p>转账后填写实付金额和交易单号，管理员核对到账后入账。</p><form data-wallet-form="recharge">${amountInput}<label>交易单号<input name="reference" maxlength="120" required></label>${submit('提交充值申请')}</form></section>`
    : '<section><h3>扫码充值</h3><p>管理员尚未设置充值收款码。</p></section>';
  const withdrawal = data.can_withdraw
    ? `<section><h3>骑手提现</h3><p>可提现 <strong>${money(data.earnings_cents)}</strong>。每单扣除 1% 平台抽成。提交提现后冻结申请金额，管理员打款后确认。</p><form data-wallet-form="withdrawal">${amountInput}${qrInput}${submit('申请提现')}</form></section>`
    : '';
  const requests = data.requests.map(row => `<li><strong>${requestName(row.kind)} ${money(row.amount_cents)}</strong><span>${states[row.status]} · ${date(row.updated_at)}</span>${row.note?'<small>'+esc(row.note)+'</small>':''}</li>`).join('');
  const ledger = data.ledger.map(row => {
    const delta = row.recharge_delta + row.gift_delta + row.earnings_delta;
    return `<li><strong>${journal[row.kind] || '余额变动'}</strong><span>${delta ? (delta<0?'−':'+')+money(Math.abs(delta))+' · ' : ''}${date(row.occurred_at)}</span></li>`;
  }).join('');
  return `<section class="wallet-total"><span>可用余额</span><strong>${money(data.available_cents)}</strong></section>
    ${recharge}${withdrawal}<section><h3>最近申请</h3><ul>${requests || '<li>暂无申请</li>'}</ul></section>
    <section><h3>最近流水</h3><ul>${ledger || '<li>暂无余额变动</li>'}</ul></section>`;
}

function adminPanel(data, offset) {
  const list = data.requests.map(row => `<li><div><strong>${requestName(row.kind)} ${money(row.amount_cents)}</strong><span>${esc(row.display_name)} · ${states[row.status]} · ${date(row.requested_at)}</span></div><button type="button" data-wallet-request="${esc(row.id)}">查看</button></li>`).join('');
  return `<section><h3>平台充值收款码</h3>${qrImage(data.recharge_qr,'当前平台充值收款码')}<form data-wallet-form="recharge-qr">${qrInput}${submit('保存充值收款码')}</form></section>
    <section><h3>充值与提现申请</h3><ul>${list || '<li>本页暂无申请</li>'}</ul>
    <nav aria-label="钱包申请分页">${offset?'<button type="button" data-wallet-page="previous">上一页</button>':''}${data.requests.length===25?'<button type="button" data-wallet-page="next">下一页</button>':''}</nav></section>`;
}

function reviewForm(action, label, fields = '') {
  return `<form data-wallet-form="review" data-action="${action}">${fields}${submit(label)}</form>`;
}

function adminDetail(row, adminId) {
  const entry = row.payment_reference ? `<p>用户提供的交易单号 ${esc(row.payment_reference)}</p>` : '';
  const recorded = row.bank_reference ? `<p>已核对交易单号 ${esc(row.bank_reference)}</p>` : '';
  const reference = '<label>实际交易单号<input name="reference" maxlength="120" required></label>';
  const note = '<label>驳回原因<input name="note" maxlength="240" required></label>';
  let actions = '';
  if (row.kind === 'recharge' && row.status === 'pending') {
    actions = '<p>在收款渠道核对实际到账金额及交易单号后，确认给该账号入账。</p>'
      + reviewForm('approve','确认充值已到账',reference) + reviewForm('reject','驳回',note);
  }
  if (row.kind === 'withdrawal' && row.status === 'pending') {
    actions = '<p>先领取这笔申请。只有领取的管理员可以查看收款码并确认打款。</p>'
      + reviewForm('claim','领取打款') + reviewForm('reject','驳回并退回余额',note);
  }
  if (row.kind === 'withdrawal' && row.status === 'processing' && row.handled_by === adminId) {
    actions = qrImage(row.payout_qr,'骑手提现收款码') + '<p>按申请金额线下打款。确认实际转出后，填写交易单号。</p>'
      + reviewForm('paid','确认已打款',reference) + reviewForm('reject','驳回并退回余额',note);
  }
  return `<section><button type="button" data-wallet-page="back">返回申请列表</button>
    <h3>${requestName(row.kind)} ${money(row.amount_cents)} · ${states[row.status]}</h3><p>账号 ${esc(row.display_name)}</p>
    ${entry}${recorded}${row.note?'<p>'+esc(row.note)+'</p>':''}${actions}</section>`;
}

export async function openWallet({api,doc,adminId}) {
  if (doc.querySelector('.wallet-dialog[open]')) return;
  const win = doc.defaultView;
  const dialog = doc.createElement('dialog');
  dialog.className = 'wallet-dialog';
  dialog.setAttribute('aria-labelledby','wallet-title');
  dialog.innerHTML = `<header><h2 id="wallet-title">${adminId?'钱包管理':'我的钱包'}</h2><button type="button" data-wallet-close aria-label="关闭钱包">×</button></header>
    <p class="wallet-feedback" role="status" aria-live="polite"></p><div class="wallet-content"></div>`;
  const content = dialog.querySelector('.wallet-content');
  const feedback = dialog.querySelector('.wallet-feedback');
  let requestId = '', offset = 0, busy = false, pending = null;
  dialog.addEventListener('close',() => dialog.remove(),{once:true});
  dialog.querySelector('[data-wallet-close]').addEventListener('click',() => dialog.close());
  doc.body.append(dialog);
  dialog.showModal();

  async function refresh() {
    if (!adminId) content.innerHTML = customerPanel(await api.request('/api/wallet'));
    else if (requestId) content.innerHTML = adminDetail(await api.request('/api/admin/wallet/requests/'+requestId),adminId);
    else content.innerHTML = adminPanel(await api.request('/api/admin/wallet?offset='+offset),offset);
  }

  async function operate(action, message) {
    if (busy) return;
    busy = true;
    content.inert = true;
    feedback.textContent = '正在处理…';
    try {
      await action();
      await refresh();
      feedback.textContent = message || '';
    } catch (error) {
      if (error.status === 401) dialog.close();
      else feedback.textContent = error.message;
    } finally {
      content.inert = false;
      busy = false;
    }
  }

  dialog.addEventListener('click',event => {
    const target = event.target.closest('[data-wallet-request],[data-wallet-page]');
    if (!target || busy) return;
    if (target.dataset.walletRequest) requestId = target.dataset.walletRequest;
    else {
      requestId = '';
      if (target.dataset.walletPage === 'next') offset += 25;
      if (target.dataset.walletPage === 'previous') offset = Math.max(0,offset-25);
    }
    operate(async()=>{});
  });
  dialog.addEventListener('submit',event => {
    const form = event.target;
    if (!form.dataset.walletForm) return;
    event.preventDefault();
    const fields = new win.FormData(form);
    const type = form.dataset.walletForm;
    operate(async () => {
      if (type === 'review') {
        await api.request('/api/admin/wallet/requests/'+requestId+'/review',{method:'POST',body:{
          action:form.dataset.action, bank_reference:fields.get('reference')?.trim() || '', note:fields.get('note')?.trim() || '',
        }});
      } else if (type === 'recharge-qr') {
        const qr_image = await readQr(fields.get('qr'),win);
        await api.request('/api/admin/wallet/recharge-qr',{method:'PUT',body:{qr_image}});
      } else {
        const body = {amount_cents:Math.round(Number(fields.get('amount'))*100)};
        if (type === 'recharge') body.payment_reference = fields.get('reference').trim();
        else body.qr_image = await readQr(fields.get('qr'),win);
        const fingerprint = JSON.stringify([type,body]);
        if (pending?.fingerprint !== fingerprint) pending = {fingerprint,key:win.crypto.randomUUID()};
        await api.request('/api/wallet/'+(type==='recharge'?'recharges':'withdrawals'),
          {method:'POST',body,idempotencyKey:pending.key});
        pending = null;
      }
    },type==='review'?'已更新申请':type==='recharge-qr'?'已保存收款码':'已提交申请');
  });
  await operate(async()=>{});
}
