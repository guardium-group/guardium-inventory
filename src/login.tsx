import {useState,type FormEvent} from 'react'
import {buttonClass} from './ui'
import {ApiError,request,type BrowserAuth} from './api'
import {SignInLayout,PublicField,PasswordField} from './components/ui/public-layout'
import {TextLink} from './components/ui/brand'
import {Alert} from './components/ui/kit'
import {authErrorMessage,checkNewPassword,emailMaxLength,normalizeEmail} from './lib/auth-input'
import {passwordMinLength} from './password-state'

// Temporary password → personal password → dashboard. Sign-in is email and password only (no authenticator app).
const copy:Record<string,{eyebrow:string;title:string;lede:string}>={
 signin:{eyebrow:'Staff access',title:'Staff sign-in',lede:'Inventory, uniform requests and site checks for Guardium staff.'},
 'set-password':{eyebrow:'First sign-in',title:'Set your password',lede:'Choose a password you’ll use when signing in.'},
 recover:{eyebrow:'Account recovery',title:'Set your password',lede:'Choose a new password for your staff account.'},
 'temporary-expired':{eyebrow:'First sign-in',title:'Temporary password expired',lede:'Ask your administrator for a new temporary password.'},
}
/** A problem found in the form itself; its message is safe to show as written. */
class FormError extends Error {}

export function Login({auth,phase,onChange,error}:{auth:BrowserAuth;phase:string;onChange:()=>void;error?:string}){
 const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[chosen,setChosen]=useState(''),[confirm,setConfirm]=useState('')
 const [problem,setProblem]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
 async function run(operation:()=>Promise<void>){
  setBusy(true);setProblem('');setMessage('')
  try{await operation()}
  catch(e){setProblem(e instanceof FormError||e instanceof ApiError?e.message:authErrorMessage(e))}
  finally{setBusy(false)}
 }
 async function submit(event:FormEvent){event.preventDefault();await run(async()=>{
  try{
   if(phase==='set-password'){
    const problem=checkNewPassword(chosen,confirm)
    if(problem)throw new FormError(problem)
    const {data:{session}}=await auth.auth.getSession()
    if(!session?.user.email)throw new FormError('Sign in with your temporary password again.')
    await request('onboarding/password',{current:password,password:chosen},session.access_token)
    const {error}=await auth.auth.signInWithPassword({email:session.user.email,password:chosen})
    if(error){await auth.auth.signOut({scope:'local'});throw new FormError('Password saved. Sign in again with your new password.')}
    onChange();return
   }
   if(phase==='recover'){
    const problem=checkNewPassword(chosen,confirm)
    if(problem)throw new FormError(problem)
    const {error}=await auth.auth.updateUser({password:chosen})
    if(error)throw error
    // Signing out everywhere ends the reset-link session and any other session, then the person signs in again.
    // Leave /recover only after the sign-out, so a refresh in between can't open the dashboard with this session.
    const out=await auth.auth.signOut({scope:'global'})
    if(out.error)await auth.auth.signOut({scope:'local'})
    history.replaceState(null,'','/')
    setMessage('Password changed. Sign in with your new password.')
    onChange();return
   }
   const address=normalizeEmail(email)
   if('error' in address)throw new FormError(address.error)
   setEmail(address.email)
   const {error}=await auth.auth.signInWithPassword({email:address.email,password})
   if(error)throw error
   onChange()
  }finally{
   // Passwords never stay in the form after a submit, whether it worked or not.
   setPassword('');setChosen('');setConfirm('')
  }
 })}
 async function resetPassword(){await run(async()=>{
  const address=normalizeEmail(email)
  if('error' in address)throw new FormError(address.error)
  const {error}=await auth.auth.resetPasswordForEmail(address.email,{redirectTo:location.origin+'/recover'})
  // Same reply whether or not the account exists; only a rate limit is worth telling apart.
  if(error&&(error.status===429||error.code?.startsWith('over_')))throw error
  setMessage('If this account is eligible, check your email for a reset link.')
 })}
 const c=copy[phase]||copy.signin
 const notes=<>{error&&<Alert tone="error" live className="mb-4">{error}</Alert>}</>
 const feedback=<>
  {problem&&<Alert tone="error" live className="mt-4">{problem}</Alert>}
  {message&&<p role="status" className="mt-4 rounded-lg bg-paper px-3 py-2.5 text-[14px] ring-1 ring-line">{message}</p>}
 </>
 if(phase==='temporary-expired')return <SignInLayout {...c}>{notes}<button type="button" className={buttonClass('primary','lg')} disabled={busy} onClick={()=>void run(async()=>{await auth.auth.signOut({scope:'local'});onChange()})}>Back to sign-in</button>{feedback}</SignInLayout>
 const newPassword=phase==='set-password'||phase==='recover'
 return <SignInLayout {...c} footer={<TextLink href="/request">Request a uniform</TextLink>}>
  {notes}
  <form onSubmit={submit} className="space-y-4">
   {phase==='signin'&&<PublicField label="Work email" type="email" required autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false} maxLength={emailMaxLength} value={email} onChange={e=>setEmail(e.target.value)}/>}
   {(phase==='signin'||phase==='set-password')&&<PasswordField label={phase==='set-password'?'Temporary password':'Password'} required autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/>}
   {newPassword&&<>
    <PasswordField label="New password" required autoComplete="new-password" value={chosen} onChange={e=>setChosen(e.target.value)} hint={`At least ${passwordMinLength} characters.`}/>
    <PasswordField label="Confirm new password" required autoComplete="new-password" value={confirm} onChange={e=>setConfirm(e.target.value)}/>
   </>}
   <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pt-1">
    <button className={buttonClass('primary','lg','max-sm:w-full')} disabled={busy}>{newPassword?'Save password':'Sign in'}</button>
    {phase==='signin'&&<button type="button" className="inline-flex min-h-11 items-center font-bold underline-offset-[6px] decoration-2 hover:underline disabled:opacity-50" disabled={busy||!email} onClick={()=>void resetPassword()}>Reset password</button>}
   </div>
  </form>
  {feedback}
 </SignInLayout>
}
