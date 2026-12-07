import {useEffect,useRef,useState,type FormEvent} from 'react'
import {buttonClass} from './ui'
import {ApiError,request,type BrowserAuth} from './api'
import {SignInLayout,PublicField,PasswordField} from './components/ui/public-layout'
import {TextLink} from './components/ui/brand'
import {Alert} from './components/ui/kit'
import {authErrorMessage,checkNewPassword,emailMaxLength,normalizeEmail,normalizeOtp} from './lib/auth-input'
import {passwordMinLength} from './password-state'

// Sign-in: password, then a 6-digit code emailed by the Worker. First sign-in: temporary password → personal password → emailed code.
const copy:Record<string,{eyebrow:string;title:string;lede:string}>={
 signin:{eyebrow:'Staff access',title:'Staff sign-in',lede:'Inventory, uniform requests and site checks for Guardium staff. We’ll email you a sign-in code.'},
 'set-password':{eyebrow:'First sign-in',title:'Set your password',lede:'Choose a password you’ll use when signing in. Next we’ll email you a sign-in code.'},
 recover:{eyebrow:'Account recovery',title:'Set your password',lede:'Choose a new password for your staff account.'},
 'email-code':{eyebrow:'Two-step verification',title:'Check your email',lede:'Enter the 6-digit code we emailed you.'},
 'temporary-expired':{eyebrow:'First sign-in',title:'Temporary password expired',lede:'Ask your administrator for a new temporary password.'},
}
/** A problem found in the form itself; its message is safe to show as written. */
class FormError extends Error {}
type CodeSent={sentTo:string;resendAfterSeconds:number}

export function Login({auth,phase,onChange,error}:{auth:BrowserAuth;phase:string;onChange:()=>void;error?:string}){
 const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[chosen,setChosen]=useState(''),[confirm,setConfirm]=useState(''),[code,setCode]=useState('')
 const [problem,setProblem]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
 const [sentTo,setSentTo]=useState(''),[cooldown,setCooldown]=useState(0)
 const requested=useRef(false)

 async function token(){
  const {data:{session}}=await auth.auth.getSession()
  if(!session)throw new FormError('Your session ended. Sign in again.')
  return session
 }
 async function run(operation:()=>Promise<void>){
  setBusy(true);setProblem('');setMessage('')
  try{await operation()}
  catch(e){setProblem(e instanceof FormError||e instanceof ApiError?e.message:authErrorMessage(e))}
  finally{setBusy(false)}
 }
 async function sendCode(){
  const session=await token()
  try{
   const sent=await request<CodeSent>('session/email-code',{},session.access_token)
   setSentTo(sent.sentTo);setCooldown(sent.resendAfterSeconds);setCode('')
  }catch(e){
   // A reload within a minute of the last email: that code still works, so just wait before offering another.
   if(e instanceof ApiError&&e.status===429)setCooldown(60)
   throw e
  }
 }
 async function switchAccount(){
  await run(async()=>{
   const {data:{session}}=await auth.auth.getSession()
   if(session)await request('sign-out',{},session.access_token).catch(()=>undefined)
   await auth.auth.signOut({scope:'local'})
   requested.current=false;setSentTo('');onChange()
  })
 }

 // Send the first code as soon as the code step opens (once, even under React's double-run in development).
 useEffect(()=>{if(phase==='email-code'&&!requested.current){requested.current=true;void run(sendCode)}},[phase])
 useEffect(()=>{if(cooldown<=0)return;const t=setTimeout(()=>setCooldown(c=>c-1),1000);return()=>clearTimeout(t)},[cooldown])

 async function submit(event:FormEvent){event.preventDefault();await run(async()=>{
  try{
   if(phase==='set-password'){
    const problem=checkNewPassword(chosen,confirm)
    if(problem)throw new FormError(problem)
    const session=await token()
    if(!session.user.email)throw new FormError('Sign in with your temporary password again.')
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
    const session=await token()
    await request('staff/password-changed',{},session.access_token).catch(()=>undefined)
    location.replace('/');return
   }
   if(phase==='email-code'){
    const digits=normalizeOtp(code)
    if(digits.length!==6)throw new FormError('Enter the 6-digit code from the email.')
    const session=await token()
    await request('session/email-code/verify',{code:digits},session.access_token)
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
 const lede=phase==='email-code'&&sentTo?`We sent a 6-digit code to ${sentTo}. It expires in 10 minutes.`:c.lede
 const notes=<>{error&&<Alert tone="error" live className="mb-4">{error}</Alert>}</>
 const feedback=<>
  {problem&&<Alert tone="error" live className="mt-4">{problem}</Alert>}
  {message&&<p role="status" className="mt-4 rounded-lg bg-paper px-3 py-2.5 text-[14px] ring-1 ring-line">{message}</p>}
 </>
 const linkButton='inline-flex min-h-11 items-center font-bold underline-offset-[6px] decoration-2 hover:underline disabled:cursor-not-allowed disabled:opacity-50'
 if(phase==='temporary-expired')return <SignInLayout {...c}>{notes}<button type="button" className={buttonClass('primary','lg')} disabled={busy} onClick={()=>void run(async()=>{await auth.auth.signOut({scope:'local'});onChange()})}>Back to sign-in</button>{feedback}</SignInLayout>
 const newPassword=phase==='set-password'||phase==='recover'
 return <SignInLayout {...c} lede={lede} footer={phase==='email-code'?<button type="button" className={linkButton} disabled={busy} onClick={()=>void switchAccount()}>Use a different account</button>:<TextLink href="/request">Request a uniform</TextLink>}>
  {notes}
  <form onSubmit={submit} className="space-y-4" noValidate={phase==='email-code'}>
   {phase==='signin'&&<PublicField label="Work email" type="email" required autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false} maxLength={emailMaxLength} value={email} onChange={e=>setEmail(e.target.value)}/>}
   {(phase==='signin'||phase==='set-password')&&<PasswordField label={phase==='set-password'?'Temporary password':'Password'} required autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/>}
   {newPassword&&<>
    <PasswordField label="New password" required autoComplete="new-password" value={chosen} onChange={e=>setChosen(e.target.value)} hint={`At least ${passwordMinLength} characters.`}/>
    <PasswordField label="Confirm new password" required autoComplete="new-password" value={confirm} onChange={e=>setConfirm(e.target.value)}/>
   </>}
   {phase==='email-code'&&<PublicField label="Sign-in code" required value={code} inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="123456" onChange={e=>setCode(e.target.value.replace(/[^\d ]/g,''))}/>}
   <div className="flex flex-wrap items-center gap-x-6 gap-y-3 pt-1">
    <button className={buttonClass('primary','lg','max-sm:w-full')} disabled={busy}>{phase==='email-code'?'Verify':newPassword?'Save password':'Sign in'}</button>
    {phase==='signin'&&<button type="button" className={linkButton} disabled={busy||!email} onClick={()=>void resetPassword()}>Reset password</button>}
    {phase==='email-code'&&<button type="button" className={linkButton} disabled={busy||cooldown>0} onClick={()=>void run(sendCode)}>{cooldown>0?`Send a new code (${Math.floor(cooldown/60)}:${String(cooldown%60).padStart(2,'0')})`:'Send a new code'}</button>}
   </div>
  </form>
  {feedback}
 </SignInLayout>
}
