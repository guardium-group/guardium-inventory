export type PasswordSetupState='ready'|'password'|'expired'
export const initialPasswordKey='guardium_temporary_password_until'
/** Password rules shared by the browser and the Worker. 72 bytes is the bcrypt limit Supabase Auth applies. */
export const passwordMinLength=12
export const passwordMaxBytes=72
export const passwordBytes=(value:string)=>new TextEncoder().encode(value).length
export function firstSignInState(metadata:unknown,now=Date.now()):PasswordSetupState {
 const expiry=metadata&&typeof metadata==='object'?(metadata as Record<string,unknown>)[initialPasswordKey]:undefined
 if(expiry==null)return 'ready'
 return typeof expiry==='string'&&Date.parse(expiry)>now?'password':'expired'
}
/** True when the session came from typing a password. A reset-link session doesn't, so it may only set a new password. */
export function signedInWithPassword(amr:unknown){
 return Array.isArray(amr)&&amr.some(entry=>entry==='password'||(entry&&typeof entry==='object'&&(entry as {method?:unknown}).method==='password'))
}
/** Staff sign in with email and password only (no authenticator app); the session must have finished first-sign-in setup. */
export function staffSessionAllowed(metadata:unknown){
 return firstSignInState(metadata)==='ready'
}
