import {generateRequestDetails} from 'web-push'
import {z} from 'zod'

export const subscriptionSchema=z.object({
 endpoint:z.url().refine(raw=>{
  const u=new URL(raw)
  return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com'].includes(u.hostname)
 },'Unsupported browser push endpoint'),
 keys:z.object({p256dh:z.string().regex(/^[\w-]{87}$/),auth:z.string().regex(/^[\w-]{22}$/)})
})
export type BrowserSubscription=z.infer<typeof subscriptionSchema>
export type Vapid={subject:string;publicKey:string;privateKey:string}
export async function sendPush(sub:BrowserSubscription,vapidDetails:Vapid){
 const request=generateRequestDetails(sub,'Guardium inventory update',{vapidDetails,TTL:300})
 const response=await fetch(sub.endpoint,{method:'POST',headers:Object.entries(request.headers).map(([k,v])=>[k,String(v)]),body:request.body?new Uint8Array(request.body):null,redirect:'error',signal:AbortSignal.timeout(5000)})
 return response.status
}