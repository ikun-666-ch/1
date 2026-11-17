import {startRiderApp} from './rider-app.js';
export function riderPreview(win){const mode=new URL(win.location.href).searchParams.get('mode');return mode==='live'?false:mode==='demo'||win.document.querySelector('meta[name="qinghe-mode"]')?.content==='static-preview';}
export async function bootRider({win=window,client}={}){
  if(riderPreview(win)){
    const {riderDemo}=await import('./rider-demo.js');
    return startRiderApp({win,demo:await riderDemo(win)});
  }
  return startRiderApp({win,client});
}
if(typeof window!=='undefined'&&!globalThis.__QINGHE_RIDER_TEST__)bootRider();
