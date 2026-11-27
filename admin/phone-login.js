export function phoneLoginForm(prefix) {
  const field=prefix+'-field', button=prefix==='live'?'btn':prefix+'-btn';
  return `<details><summary>手机号验证码登录</summary>
    <form id="${prefix}-phone-form" class="${prefix}-form">
      <label class="${field}"><span>已绑定的手机号</span><input name="phone" type="tel" inputmode="numeric" autocomplete="tel-national" pattern="1[3-9][0-9]{9}" maxlength="11" required></label>
      <button class="${button}" data-phone-send type="button">获取验证码</button>
      <div data-phone-slider hidden></div>
      <p class="sms-feedback" data-phone-feedback role="status" aria-live="polite"></p>
      <label class="${field}"><span>短信验证码</span><input name="otp" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label>
      <button class="${button} primary" type="submit">登录</button>
    </form></details>`;
}

export function bindPhoneCode(root,api,{authenticated=false}={}) {
  const base=authenticated?'/api/profile/phone':'/api/auth/phone';
  const challenges=new WeakMap();
  const image=value=>typeof value==='string'&&/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/.test(value);
  const request=(path,body)=>api.request(base+path,{method:'POST',body,auth:authenticated});
  const status=(form,text,state='')=>{
    const node=form.querySelector('[data-phone-feedback]');
    node.textContent=text;
    node.dataset.state=state;
  };

  function countdown(button){
    const until=Date.now()+60_000;
    button.dataset.retryAt=String(until);
    const update=()=>{
      if(!button.isConnected)return;
      const seconds=Math.max(0,Math.ceil((until-Date.now())/1000));
      button.disabled=seconds>0;
      button.textContent=seconds?seconds+' 秒后重发':'重新获取验证码';
      if(seconds) setTimeout(update,250);
    };
    update();
  }

  root.addEventListener('input',event=>{
    if(!event.target.matches('[data-phone-position]'))return;
    event.target.parentElement.querySelector('.sms-slider-image').style.setProperty('--piece-left',(Number(event.target.value)/280*100)+'%');
  });

  root.addEventListener('click',async event=>{
    const button=event.target.closest('[data-phone-send],[data-phone-verify]');
    if(!button||button.disabled)return;
    const form=button.form, phone=form.elements.phone, pane=form.querySelector('[data-phone-slider]');
    if(!phone.reportValidity())return;
    if(button.hasAttribute('data-phone-send')){
      if(Number(button.dataset.retryAt||0)>Date.now())return;
      button.disabled=true;
      pane.hidden=true;
      status(form,'正在加载滑块…');
      const number=phone.value;
      try{
        const data=await request('/challenge',{phone:number});
        if(!image(data.background)||!image(data.piece))throw Error('滑块加载失败，请重试');
        challenges.set(form,{id:data.id,phone:number});
        pane.innerHTML=`<label class="sms-slider"><span>拖动滑块，使拼图与空缺重合</span>
          <span class="sms-slider-image"><img src="${data.background}" alt=""><img class="sms-piece" src="${data.piece}" alt=""></span>
          <input data-phone-position type="range" min="0" max="244" value="0" step="1"></label>
          <button type="button" data-phone-verify>验证并发送</button>`;
        pane.hidden=false;
        status(form,'');
      }catch(error){status(form,error.message,'error');}
      finally{button.disabled=false;}
      return;
    }
    const challenge=challenges.get(form);
    if(!challenge||challenge.phone!==phone.value){
      pane.hidden=true;
      status(form,'手机号已更改，请重新获取滑块。','error');
      return;
    }
    button.disabled=true;
    status(form,'正在提交验证码…');
    try{
      await request('/code',{phone:challenge.phone,challenge_id:challenge.id,
        slider_position:Number(form.querySelector('[data-phone-position]').value)});
      countdown(form.querySelector('[data-phone-send]'));
      status(form,authenticated?'验证码已发送，5 分钟内有效。':
        '发送请求成功。若手机号已绑定，验证码将在 5 分钟内有效。','success');
      form.querySelector('[autocomplete="one-time-code"]')?.focus();
    }catch(error){status(form,error.message,'error');}
    finally{
      challenges.delete(form);
      pane.hidden=true;
    }
  });
}
