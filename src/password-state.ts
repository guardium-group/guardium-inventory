export type PasswordSetupState='ready'|'password'|'expired'
export const initialPasswordKey='guardium_temporary_password_until'
export function firstSignInState(metadata:unknown,now=Date.now()):PasswordSetupState {
 const expiry=metadata&&typeof metadata==='object'?(metadata as Record<string,unknown>)[initialPasswordKey]:undefined
 if(expiry==null)return 'ready'
 return typeof expiry==='string'&&Date.parse(expiry)>now?'password':'expired'
}
export function staffSessionAllowed(aal:unknown,metadata:unknown){
 return aal==='aal2'&&firstSignInState(metadata)==='ready'
}
