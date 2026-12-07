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
/** Staff routes need a finished password setup and a session verified with an emailed sign-in code. */
export function staffSessionAllowed(emailVerified:boolean,metadata:unknown){
 return emailVerified&&firstSignInState(metadata)==='ready'
}
