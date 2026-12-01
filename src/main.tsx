import {useCallback,useEffect,useMemo,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {authClient,request,type Config,type Staff,type Send} from './api'
import {firstSignInState} from './password-state'
import { Login } from './login'
import { Workspace } from './workspace'
import { PublicRequest } from './public-request'
import {Button,Card} from './ui'
import {local} from './offline'
import './style.css'
function App(){
 const [config,setConfig]=useState<Config>(),[token,setToken]=useState(''),[phase,setPhase]=useState('loading'),[staff,setStaff]=useState<Staff>(),[error,setError]=useState('')
 const auth=useMemo(()=>config&&authClient(config),[config])
 useEffect(()=>{void request<Config>('config').then(async c=>{if(c.url&&c.key)await local('config',c);setConfig(c)}).catch(async()=>setConfig(await local<Config>('config')||{}))},[])
 const api:Send=useCallback((path,body)=>request('staff/'+path,body,token),[token])
 async function refresh(){
  if(!auth)return
  setError('')
  try{
   const {data:{session}}=await auth.auth.getSession()
   if(!session){setStaff(undefined);setPhase('signin');return}
   const claims=JSON.parse(atob(session.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')))
   const setup=firstSignInState(claims.app_metadata)
   if(setup!=='ready'){setStaff(undefined);setPhase(setup==='password'?'set-password':'temporary-expired');return}
   if(location.pathname==='/recover'){setPhase('recover');return}
   const {data}=await auth.auth.mfa.getAuthenticatorAssuranceLevel()
   if((data?.currentLevel||claims.aal)!=='aal2'){setStaff(undefined);setPhase('mfa');return}
   setToken(session.access_token)
   try{const s=await request<Staff>('staff/me',undefined,session.access_token);await local('staff:'+session.user.id,s);setStaff(s)}
   catch(e){if(navigator.onLine)throw e;setStaff(await local<Staff>('staff:'+session.user.id))}
   setPhase('staff')
  }catch(e){setError((e as Error).message);setPhase('signin')}
 }
 useEffect(()=>{if(!auth)return;void refresh();const {data:{subscription}}=auth.auth.onAuthStateChange(()=>setTimeout(()=>void refresh(),0));return()=>subscription.unsubscribe()},[auth])
 return <><header><a href="/" style={{textDecoration:'none',fontWeight:750}}>Guardium Security <span className="font-normal">/ Inventory</span></a>{staff&&<Button className="secondary" onClick={()=>void auth?.auth.signOut()}>Sign out</Button>}</header><main>
 {error&&<p className="error" role="alert">{error}</p>}
 {location.pathname==='/request'?<PublicRequest config={config}/>:!config?<p>Loading…</p>:!auth?<Card><h1>Guardium Inventory</h1><p>Connect Supabase to enable staff sign-in.</p><a href="/request">Uniform request</a></Card>:phase==='staff'&&staff?<Workspace staff={staff} api={api}/>:phase==='loading'?<p>Checking your session…</p>:<Login auth={auth} phase={phase} onChange={()=>void refresh()}/>}</main></>
}
createRoot(document.getElementById('root')!).render(<App/>)
if(import.meta.env.PROD&&'serviceWorker' in navigator)void navigator.serviceWorker.register('/sw.js')
