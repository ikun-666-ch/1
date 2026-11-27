import {escapeText as esc} from './campus-map.js';

export function verificationGate({doc,rider,onProfile,onLogout}) {
  if (doc.querySelector('.verification-gate[open],.profile-dialog[open]')) return;
  const dialog=doc.createElement('dialog');
  dialog.className='wallet-dialog verification-gate';
  dialog.setAttribute('aria-labelledby','verification-title');
  dialog.innerHTML=`<header><h2 id="verification-title">请完善学号</h2></header>
    <div class="wallet-content"><section><p>${rider?'请在个人中心填写 14 位学号和完整姓名，保存后即可继续。':'请在个人中心填写 14 位学号，保存后即可继续。'}</p>
    <nav aria-label="认证操作"><button type="button" data-verification-profile class="wallet-primary">去完善</button>
    <button type="button" data-verification-logout>退出登录</button></nav></section></div>`;
  dialog.addEventListener('cancel',event=>event.preventDefault());
  dialog.addEventListener('close',()=>dialog.remove(),{once:true});
  const open=dialog.querySelector('[data-verification-profile]');
  open.addEventListener('click',()=>{dialog.close();onProfile();});
  dialog.querySelector('[data-verification-logout]').addEventListener('click',()=>{dialog.close();onLogout();});
  doc.body.append(dialog);
  dialog.showModal();
  open.focus();
}

export function closeVerificationDialogs(doc) {
  doc.querySelectorAll('.verification-gate[open],.profile-dialog[open]').forEach(dialog=>dialog.close());
}

export function studentSection(data,rider) {
  const name=rider?`<label>完整姓名<input name="full_name" autocomplete="name" minlength="2" maxlength="50" required value="${esc(data.courier_full_name||'')}"></label>`:'';
  return `<section><h3>学号</h3>
    <form data-profile-form="student">
      <label>14 位学号<input name="student_number" inputmode="numeric" pattern="[0-9]{14}" maxlength="14" required value="${esc(data.student_number||'')}"></label>
      ${name}<button type="submit">保存学号</button>
    </form></section>`;
}
