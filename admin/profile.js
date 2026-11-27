import {bindPhoneCode} from './phone-login.js';
import {studentSection} from './student-verification.js';
import {escapeText as esc} from './campus-map.js';

function profileFields(data,rider) {
  const password = data.can_change_password
    ? `<section><h3>修改密码</h3><form data-profile-form="password">
        <label>当前密码<input name="current" type="password" autocomplete="current-password" required maxlength="128"></label>
        <label>新密码<input name="next" type="password" autocomplete="new-password" required minlength="6" maxlength="128"></label>
        <label>确认新密码<input name="confirm" type="password" autocomplete="new-password" required maxlength="128"></label>
        <button type="submit">修改密码</button></form><p>修改后需要用新密码重新登录。</p></section>` : '';
  const masked = data.phone_masked ? '已绑定 '+esc(data.phone_masked) : '尚未绑定手机号';
  const phone = data.sms_enabled
    ? `<form data-profile-form="phone">
        <label>手机号<input name="phone" type="tel" inputmode="numeric" pattern="1[3-9][0-9]{9}" maxlength="11" autocomplete="tel-national" required></label>
        <button type="button" data-phone-send>获取验证码</button>
        <div data-phone-slider hidden></div><p class="sms-feedback" data-phone-feedback role="status" aria-live="polite"></p>
        <label>短信验证码<input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required></label>
        <button type="submit">${data.phone_masked?'更换手机号':'绑定手机号'}</button></form>`
    : '<p>短信服务暂未开通。</p>';
  const nameForm=rider?'':`<form data-profile-form="name"><label>昵称<input name="name" autocomplete="nickname" maxlength="50" required value="${esc(data.display_name)}"></label>
    <button type="submit">保存昵称</button></form>`;
  return `<section><h3>${rider?'账号':'昵称'}</h3>${data.username?'<p>登录账号 '+esc(data.username)+'</p>':''}${nameForm}</section>
    ${password}<section><h3>手机号</h3><p>${masked}</p>${phone}</section>`;
}

export async function openProfile({api,doc,purpose,onNameChanged,onPasswordChanged,onStudentSaved,onPhoneSaved,onClose}) {
  if (doc.querySelector('.profile-dialog[open]')) return;
  const dialog=doc.createElement('dialog');
  dialog.className='wallet-dialog profile-dialog';
  dialog.setAttribute('aria-labelledby','profile-title');
  dialog.innerHTML=`<header><h2 id="profile-title">个人中心</h2><button type="button" data-profile-close aria-label="关闭个人中心">×</button></header>
    <p class="wallet-feedback" role="status" aria-live="polite"></p><div class="wallet-content"></div>`;
  const content=dialog.querySelector('.wallet-content'), feedback=dialog.querySelector('.wallet-feedback');
  let busy=false;
  dialog.addEventListener('close',()=>{dialog.remove();onClose?.();},{once:true});
  dialog.querySelector('[data-profile-close]').addEventListener('click',()=>dialog.close());
  doc.body.append(dialog);
  dialog.showModal();
  bindPhoneCode(dialog,api,{authenticated:true});

  const rider=purpose==='courier';
  async function load() {
    const data=await api.request('/api/profile');
    content.innerHTML=studentSection(data,rider)+profileFields(data,rider);
    return data;
  }

  async function operate(action,inlineStatus) {
    if (busy) return;
    busy=true;
    content.inert=true;
    feedback.textContent='正在处理…';
    try { feedback.textContent=await action() || ''; }
    catch(error) {
      if(error.status===401) dialog.close();
      else if(inlineStatus){
        feedback.textContent='';
        inlineStatus.textContent=error.message;
        inlineStatus.dataset.state='error';
        inlineStatus.scrollIntoView({block:'nearest'});
      }else feedback.textContent=error.message;
    } finally {
      busy=false;
      content.inert=false;
    }
  }

  dialog.addEventListener('submit',event=>{
    const form=event.target;
    const action=form.dataset.profileForm;
    if (!action) return;
    event.preventDefault();
    const fields=new doc.defaultView.FormData(form);
    operate(async()=>{
      if (action==='name') {
        await api.request('/api/profile/name',{method:'PUT',body:{display_name:String(fields.get('name')).trim()}});
        const data=await load();
        onNameChanged(data.display_name);
        return '昵称已保存。';
      }
      if (action==='student') {
        const body=Object.fromEntries(fields);
        await api.request('/api/profile/student-number',{method:'PUT',body});
        await load();
        await onStudentSaved?.();
        return '学号已保存。';
      }
      if (action==='phone') {
        await api.request('/api/profile/phone',{method:'PUT',body:{phone:fields.get('phone'),code:fields.get('code')}});
        const data=await load();
        await onPhoneSaved?.();
        const message='手机号绑定成功'+(data.phone_masked?' · '+data.phone_masked:'')+'。';
        const confirmation=content.querySelector('[data-profile-form="phone"] [data-phone-feedback]');
        if(!confirmation)return message;
        confirmation.textContent=message;
        confirmation.dataset.state='success';
        confirmation.scrollIntoView({block:'nearest'});
        return '';
      }
      if (fields.get('next')!==fields.get('confirm')) throw new Error('两次输入的新密码不一致。');
      await api.request('/api/profile/password',{method:'PUT',body:{current_password:fields.get('current'),new_password:fields.get('next')}});
      api.setToken('');
      dialog.close();
      onPasswordChanged();
    }, action==='phone'?form.querySelector('[data-phone-feedback]'):null);
  });
  await operate(async()=>{ await load(); });
}
