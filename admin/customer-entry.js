import {startCustomerApp} from './customer-app.js';
export function customerPreview(win){const mode=new URL(win.location.href).searchParams.get('mode');return mode==='live'?false:mode==='demo'||win.document.querySelector('meta[name="qinghe-mode"]')?.content==='static-preview';}
export async function bootCustomer({win=window,client,intent}={}){
  if(customerPreview(win)){const {customerDemo}=await import('./customer-demo.js');return startCustomerApp({win,demo:await customerDemo(win)});}
  return startCustomerApp({win,client,intent});
}
if(typeof window!=='undefined'&&!globalThis.__QINGHE_CUSTOMER_TEST__)bootCustomer();
