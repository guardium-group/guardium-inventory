// Sign-in input rules: normalise what people type, check new passwords, and turn auth errors into fixed wording.
// Passwords themselves are never trimmed or altered; they're sent exactly as typed. React escapes everything shown.
import {passwordBytes,passwordMaxBytes,passwordMinLength} from '../password-state'

export const emailMaxLength=254

/** Trimmed, lower-case email, or an error message for the form. */
export function normalizeEmail(raw:string):{email:string}|{error:string}{
 const email=raw.trim().toLowerCase()
 if(!email)return {error:'Enter your work email.'}
 if(email.length>emailMaxLength||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return {error:'Enter a valid work email.'}
 return {email}
}

/** An error message for a new password and its confirmation, or null when both are acceptable. */
export function checkNewPassword(password:string,confirm:string):string|null{
 if(password.length<passwordMinLength)return `Use at least ${passwordMinLength} characters.`
 if(passwordBytes(password)>passwordMaxBytes)return 'That password is too long. Use a shorter one.'
 if(password!==confirm)return 'The new passwords do not match.'
 return null
}

/** Keeps digits only, so "123 456" or a pasted "123-456" becomes "123456". */
export const normalizeOtp=(raw:string)=>raw.replace(/\D/g,'').slice(0,6)

type AuthLikeError={message?:string;code?:string;status?:number;name?:string}
/** Fixed wording for Supabase Auth and network errors, so raw server text never reaches the page. */
export function authErrorMessage(error:unknown):string{
 const e=(error??{}) as AuthLikeError
 const code=e.code??'',message=(e.message??'').toLowerCase()
 if(e.name==='TypeError'||message.includes('failed to fetch')||message.includes('network'))return 'Can’t reach the server. Check your connection and try again.'
 if(code==='invalid_credentials'||message.includes('invalid login credentials'))return 'Email or password is incorrect.'
 if(e.status===429||code.startsWith('over_')||message.includes('rate limit'))return 'Too many attempts. Wait a few minutes and try again.'
 if(code==='weak_password')return `Choose a stronger password with at least ${passwordMinLength} characters.`
 if(code==='same_password')return 'Choose a password that’s different from your current one.'
 if(code==='email_not_confirmed')return 'This account isn’t ready yet. Contact your administrator.'
 if(code==='user_banned')return 'This account is disabled. Contact your administrator.'
 if(code==='session_not_found'||code==='refresh_token_not_found'||code==='bad_jwt')return 'Your session ended. Sign in again.'
 return 'Something went wrong. Try again, or contact your administrator.'
}
