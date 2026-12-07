import {useState} from 'react'
import type {Send} from './api'
import {buttonClass} from './ui'
import {Icon} from './components/icons'
function decode(s:string){return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0))}
export const pushSupported=()=>'serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window
export function NotificationSettings({api}:{api:Send}){
 const [status,setStatus]=useState('')
 const supported=pushSupported()
 async function enable(){
  try{
   const {publicKey}=await api<{publicKey?:string}>('push/key')
   if(!publicKey)throw new Error('Browser notifications are not configured for this environment.')
   if(await Notification.requestPermission()!=='granted')throw new Error('Notification permission is disabled on this device.')
   const worker=await navigator.serviceWorker.ready
   const subscription=await worker.pushManager.getSubscription()||await worker.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:decode(publicKey)})
   await api('push/subscribe',subscription.toJSON())
   setStatus('Browser notifications enabled on this device.')
  }catch(e){setStatus((e as Error).message)}
 }
 async function disable(){
  try{
   const registration=await navigator.serviceWorker.getRegistration(), subscription=await registration?.pushManager.getSubscription()
   if(subscription){await api('push/unsubscribe',{endpoint:subscription.endpoint});await subscription.unsubscribe()}
   setStatus('Browser notifications disabled on this device.')
  }catch(e){setStatus((e as Error).message)}
 }
 return <section aria-labelledby="notifications-h" className="max-w-4xl overflow-hidden rounded-xl border border-line bg-white">
  <div className="border-b border-line px-5 py-4"><h2 id="notifications-h" className="font-display text-[16px] font-bold">Browser notifications</h2><p className="text-[13.5px] text-muted">Notifications show a generic message. Open the app to review the update.</p></div>
  <div className="grid gap-3 px-5 py-4 md:grid-cols-[260px_1fr] md:gap-6">
   <div><p className="text-[14px] font-bold">This device</p><p className="text-[13px] text-muted">New requests, low stock and site exceptions you have access to.</p></div>
   {supported?<div><div className="flex flex-wrap gap-2"><button type="button" className={buttonClass('primary')} onClick={()=>void enable()}><Icon name="bell"/>Enable on this device</button><button type="button" className={buttonClass('outline')} onClick={()=>void disable()}>Disable on this device</button></div><p role="status" className="mt-2 min-h-5 text-[13.5px] text-muted">{status}</p></div>
   :<div className="rounded-lg border border-dashed border-line-strong p-3 text-[13.5px] text-muted">Notifications aren’t supported in this browser. On iPhone, add the app to your home screen first.</div>}
  </div>
 </section>
}
