import {useState} from 'react'
import type {Send} from './api'
import {Button,Card} from './ui'
function decode(s:string){return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0))}
export function NotificationSettings({api}:{api:Send}){
 const [status,setStatus]=useState('')
 if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window))return null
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
 return <Card><h2>Browser notifications</h2><p>Notifications show a generic message. Open the app to review the update.</p><Button className="secondary" onClick={()=>void enable()}>Enable on this device</Button><Button className="secondary" onClick={()=>void disable()}>Disable on this device</Button><p role="status">{status}</p></Card>
}