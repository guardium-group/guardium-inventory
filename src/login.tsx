import {useEffect,useState,type FormEvent} from 'react'
import {Button,Card,Field,Input} from './ui'
import {request,type BrowserAuth} from './api'
export function Login({auth,phase,onChange}:{auth:BrowserAuth;phase:string;onChange:()=>void}){
 const [email,setEmail]=useState(''),[password,setPassword]=useState(''),[chosen,setChosen]=useState(''),[confirm,setConfirm]=useState(''),[code,setCode]=useState(''),[qr,setQr]=useState(''),[factor,setFactor]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
 useEffect(()=>{if(phase==='mfa')void auth.auth.mfa.listFactors().then(({data})=>setFactor(data?.totp[0]?.id||''))},[auth,phase])
 async function run(operation:()=>Promise<void>){setBusy(true);setMessage('');try{await operation()}catch(e){setMessage(String((e as Error).message))}finally{setBusy(false)}}
 async function submit(event:FormEvent){event.preventDefault();await run(async()=>{
  if(phase==='set-password'){
   if(chosen!==confirm)throw new Error('The new passwords do not match.')
   const {data:{session}}=await auth.auth.getSession()
   if(!session?.user.email)throw new Error('Sign in with your temporary password again.')
   await request('onboarding/password',{current:password,password:chosen},session.access_token)
   const {error}=await auth.auth.signInWithPassword({email:session.user.email,password:chosen})
   setPassword('');setChosen('');setConfirm('')
   if(error){await auth.auth.signOut({scope:'local'});throw new Error('Password saved. Sign in again with your new password.')}
   if(location.pathname==='/recover'){location.replace('/');return}
   onChange();return
  }
  if(phase==='recover'){const {error}=await auth.auth.updateUser({password});if(error)throw error;location.replace('/');return}
  if(phase==='mfa'){const {error}=await auth.auth.mfa.challengeAndVerify({factorId:factor,code});if(error)throw error}
  else{const {error}=await auth.auth.signInWithPassword({email,password});if(error)throw error}
  onChange()
 })}
 if(phase==='temporary-expired')return <div className="narrow"><Card><h1>Temporary password expired</h1><p>Ask your administrator for a new temporary password.</p><Button onClick={()=>void run(async()=>{await auth.auth.signOut({scope:'local'});onChange()})}>Back to sign-in</Button></Card></div>
 return <div className="narrow"><Card><h1>{phase==='mfa'?'Verify your account':phase==='recover'||phase==='set-password'?'Set your password':'Staff sign-in'}</h1><form onSubmit={submit}>
 {phase==='signin'&&<Field label="Work email"><Input type="email" required value={email} onChange={e=>setEmail(e.target.value)}/></Field>}
 {phase!=='mfa'&&<Field label={phase==='set-password'?'Temporary password':'Password'}><Input type="password" minLength={8} required autoComplete={phase==='recover'?'new-password':'current-password'} value={password} onChange={e=>setPassword(e.target.value)}/></Field>}
 {phase==='set-password'&&<><p>Choose a password you’ll use when signing in. Next you’ll set up your authenticator.</p><Field label="New password"><Input type="password" minLength={12} required autoComplete="new-password" value={chosen} onChange={e=>setChosen(e.target.value)}/></Field><Field label="Confirm new password"><Input type="password" required autoComplete="new-password" value={confirm} onChange={e=>setConfirm(e.target.value)}/></Field></>}
 {phase==='mfa'&&(!factor?<Button type="button" disabled={busy} onClick={()=>void run(async()=>{const {data,error}=await auth.auth.mfa.enroll({factorType:'totp'});if(error)throw error;setFactor(data.id);setQr(data.totp.qr_code)})}>Set up authenticator</Button>:<>{qr&&<><p>Scan this code in your authenticator app.</p><img src={qr} width={175} height={175} alt="Authenticator setup code"/></>}<Field label="Authenticator code"><Input value={code} pattern="[0-9]{6}" inputMode="numeric" required onChange={e=>setCode(e.target.value)}/></Field></>)}
 <Button disabled={busy||(phase==='mfa'&&!factor)}>{phase==='mfa'?'Verify':phase==='recover'||phase==='set-password'?'Save password':'Sign in'}</Button>
 {phase==='signin'&&<Button className="secondary" type="button" disabled={busy||!email} onClick={()=>void run(async()=>{const {error}=await auth.auth.resetPasswordForEmail(email,{redirectTo:location.origin+'/recover'});if(error)throw error;setMessage('If this account is eligible, check your email for a reset link.')})}>Reset password</Button>}</form>
 {message&&<p role="status">{message}</p>}<a href="/request">Request a uniform</a></Card></div>
}