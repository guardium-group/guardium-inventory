import {z} from 'zod'
import {initialPasswordKey as key,passwordBytes,passwordMaxBytes,passwordMinLength} from './password-state'
export {firstSignInState,staffSessionAllowed} from './password-state'
export function temporaryCredentials(now=Date.now()){
 const random=crypto.getRandomValues(new Uint8Array(18))
 const password='G9!'+btoa(String.fromCharCode(...random)).replace(/\+/g,'-').replace(/\//g,'_')
 return {password,metadata:{[key]:new Date(now+86400000).toISOString()}}
}
export const completedPasswordMetadata={[key]:null}
const reasonable=z.string().min(passwordMinLength).refine(s=>passwordBytes(s)<=passwordMaxBytes,'Use at most '+passwordMaxBytes+' bytes.')
export const newPassword=z.object({current:reasonable,password:reasonable}).refine(x=>x.current!==x.password,{message:'Choose a different password.'})
