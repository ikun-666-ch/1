function orderPath(id, endpoint) {
  return '/api/orders/'+encodeURIComponent(id)+'/'+endpoint;
}

function orderDialog(doc, title) {
  const dialog=doc.createElement('dialog');
  dialog.className='wallet-dialog order-contact-dialog';
  dialog.setAttribute('aria-label',title);
  dialog.innerHTML='<header><h2></h2><button type="button" aria-label="关闭">×</button></header><p class="wallet-feedback" role="status"></p><div class="wallet-content"></div>';
  dialog.querySelector('h2').textContent=title;
  dialog.querySelector('header button').onclick=()=>dialog.close();
  const controller=new AbortController();
  dialog.addEventListener('close',()=>{controller.abort();dialog.remove();},{once:true});
  doc.body.append(dialog);
  dialog.showModal();
  return {dialog,signal:controller.signal,content:dialog.querySelector('.wallet-content'),feedback:dialog.querySelector('.wallet-feedback')};
}

export function closeOrderDialogs(doc) {
  for(const dialog of doc.querySelectorAll('.order-contact-dialog[open]'))dialog.close();
}

export async function openOrderContact({doc,api,id,type}) {
  const isPhone=type==='contact';
  const {content,feedback,signal}=orderDialog(doc,isPhone?'呼叫用户':'送达照片');
  feedback.textContent='正在读取…';
  try {
    const result=await api.request(orderPath(id,type),{signal});
    if(signal.aborted)return;
    if(isPhone){
      if(!/^1[3-9]\d{9}$/.test(result.phone))throw new Error('用户手机号不可用');
      const call=doc.createElement('a');
      call.href='tel:'+result.phone;
      call.textContent='拨打 '+result.phone;
      content.append(call);
      feedback.textContent='';
    }else{
      if(!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(result.image))throw new Error('照片格式异常');
      const image=doc.createElement('img');
      image.alt='骑手拍摄的送达照片';
      image.src=result.image;
      image.style.maxWidth='100%';
      content.append(image);
      feedback.textContent='';
    }
  }catch(error){if(!signal.aborted)feedback.textContent=error.message;}
}

export function openOrderChat({doc,api,id}) {
  const {dialog,content,feedback,signal}=orderDialog(doc,'订单聊天');
  content.innerHTML='<button type="button" data-older hidden>更早消息</button><ol data-messages aria-label="聊天记录"></ol><form><label>消息<textarea rows="2" maxlength="500" required disabled></textarea></label><button type="submit" disabled>发送</button></form>';
  const list=content.querySelector('ol'),form=content.querySelector('form'),input=form.querySelector('textarea');
  const submit=form.querySelector('button'),older=content.querySelector('[data-older]');
  const seen=new Map(),win=doc.defaultView;
  let fetching=false,sending=false,canSend=false,draft=null,first=false;
  const endpoint=orderPath(id,'messages');
  function render(){
    list.replaceChildren(...Array.from(seen.values()).sort((a,b)=>a.id-b.id).map(entry=>{
      const item=doc.createElement('li'),author=doc.createElement('strong'),message=doc.createElement('p');
      item.classList.toggle('mine',entry.mine);
      author.textContent=entry.mine?'我':'对方';
      message.textContent=entry.message;
      message.style.whiteSpace='pre-wrap';
      message.style.overflowWrap='anywhere';
      item.append(author,message);
      return item;
    }));
  }
  async function load(before) {
    if(fetching||signal.aborted)return;
    fetching=true;
    try {
      const data=await api.request(endpoint+(before?'?before='+encodeURIComponent(before):''),{signal});
      if(signal.aborted)return;
      const previous=seen.size?Math.max(...seen.keys()):null;
      for(const entry of data.items)seen.set(entry.id,entry);
      if(before||!first)older.hidden=!data.has_older;
      first=true;
      canSend=data.can_send;
      input.disabled=!canSend;
      submit.disabled=sending||!canSend;
      const position=list.scrollTop;
      const pinned=list.scrollHeight-list.clientHeight-position<40;
      render();
      if(!before&&data.items.at(-1)?.id!==previous&&pinned)list.scrollTop=list.scrollHeight;
      feedback.textContent=canSend?(seen.size?'':'还没有消息'):'当前仅可查看聊天记录';
    }catch(error){
      if(signal.aborted)return;
      if(error.status===401||error.status===404){
        seen.clear();render();canSend=false;input.disabled=true;submit.disabled=true;older.hidden=true;
      }
      feedback.textContent=error.message;
    }finally{fetching=false;}
  }
  older.onclick=()=>load(Math.min(...seen.keys()));
  form.onsubmit=async event=>{
    event.preventDefault();
    const message=input.value.trim();
    if(!message||sending||!canSend)return;
    if(draft?.message!==message)draft={message,request_key:win.crypto.randomUUID()};
    sending=true;
    submit.disabled=true;
    try {
      await api.request(endpoint,{method:'POST',body:draft,signal});
      if(signal.aborted)return;
      if(input.value.trim()===message)input.value='';
      draft=null;
      await load();
    }catch(error){if(!signal.aborted)feedback.textContent=error.message;}
    finally{sending=false;submit.disabled=!canSend;}
  };
  feedback.textContent='正在读取聊天记录…';
  load();
  const poll=win.setInterval(()=>{if(doc.visibilityState!=='hidden'&&!sending)load();},5000);
  dialog.addEventListener('close',()=>win.clearInterval(poll),{once:true});
}

export async function deliveryJpeg(file,doc) {
  if(!file||!file.type.startsWith('image/'))throw new Error('请先拍摄送达照片');
  const win=doc.defaultView;
  const url=win.URL.createObjectURL(file);
  try{
    const image=await new Promise((resolve,reject)=>{
      const image=new win.Image();
      image.onload=()=>resolve(image);
      image.onerror=()=>reject(new Error('无法读取照片，请重新拍摄'));
      image.src=url;
    });
    const scale=Math.min(1,1280/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas=doc.createElement('canvas');
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    const context=canvas.getContext('2d',{alpha:false});
    context.drawImage(image,0,0,canvas.width,canvas.height);
    for(const quality of [0.82,0.65,0.5]){
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
      if(blob?.size<=500000)return canvas.toDataURL('image/jpeg',quality);
    }
    throw new Error('照片过大，请重新拍摄');
  }finally{win.URL.revokeObjectURL(url);}
}
