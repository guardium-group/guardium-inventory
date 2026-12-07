import {useCallback,useEffect,useMemo,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {ApiError,authClient,request,type Config,type Staff,type Send} from './api'
import {authErrorMessage} from './lib/auth-input'
import {firstSignInState} from './password-state'
import { Login } from './login'
import { Workspace } from './workspace'
import { PublicRequest } from './public-request'
import {local,remove} from './offline'
import {CenteredStatus,SignInLayout} from './components/ui/public-layout'
import {TextLink} from './components/ui/brand'
// Self-hosted Guardium brand fonts (Latin subsets are precached by the service worker).
import '@fontsource-variable/archivo/wght.css'
import '@fontsource-variable/mulish/wght.css'
import '@fontsource/ibm-plex-mono/latin-400.css'
import '@fontsource/ibm-plex-mono/latin-500.css'
import './style.css'
function App(){
 const [config,setConfig]=useState<Config>(),[token,setToken]=useState(''),[phase,setPhase]=useState('loading'),[staff,setStaff]=useState<Staff>(),[email,setEmail]=useState<string>(),[error,setError]=useState('')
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
   setToken(session.access_token);setEmail(session.user.email)
   try{const s=await request<Staff>('staff/me',undefined,session.access_token);await local('staff:'+session.user.id,s);setStaff(s)}
   catch(e){
    // The server admits a session only after its emailed sign-in code is verified.
    if(e instanceof ApiError&&e.code==='email_code_required'){setStaff(undefined);setPhase('email-code');return}
    // Offline: carry on with the staff record this device cached at the last verified sign-in.
    if(e instanceof ApiError||navigator.onLine)throw e
    const cached=await local<Staff>('staff:'+session.user.id)
    if(!cached)throw e
    setStaff(cached)
   }
   // A password-reset link lands here only after the emailed code, so a mailbox link alone can't open this form.
   if(location.pathname==='/recover'){setPhase('recover');return}
   setPhase('staff')
  }catch(e){setError(e instanceof ApiError?e.message:authErrorMessage(e));setPhase('signin')}
 }
 useEffect(()=>{if(!auth)return;void refresh();const {data:{subscription}}=auth.auth.onAuthStateChange(()=>setTimeout(()=>void refresh(),0));return()=>subscription.unsubscribe()},[auth])
 if(location.pathname==='/request')return <PublicRequest config={config}/>
 if(!config)return <CenteredStatus>Loading…</CenteredStatus>
 if(!auth)return <SignInLayout eyebrow="Staff access" title="Guardium Inventory" lede="Connect Supabase to enable staff sign-in." footer={<TextLink href="/request">Uniform request</TextLink>}><span/></SignInLayout>
 // Signing out removes this person's cached staff record and site lists from the device. Unsynced site checks are kept
 // (they hold field data that hasn't reached the server) and sync the next time this person signs in online.
 async function signOut(){
  if(staff){try{const queue=await local<unknown[]>('checks:'+staff.id);await Promise.all([remove('staff:'+staff.id),remove('sites:'+staff.id),...(queue?.length?[]:[remove('checks:'+staff.id)])])}catch{}}
  // End the verified session on the server too, so this session's token can't reach staff routes again.
  const {data}=await auth?.auth.getSession()??{data:{session:null}}
  if(data.session)await request('sign-out',{},data.session.access_token).catch(()=>undefined)
  await auth?.auth.signOut()
 }
 if(phase==='staff'&&staff)return <Workspace staff={staff} api={api} email={email} onSignOut={()=>void signOut()}/>
 if(phase==='loading')return <CenteredStatus>Checking your session…</CenteredStatus>
 return <Login auth={auth} phase={phase} error={error} onChange={()=>void refresh()}/>
}
createRoot(document.getElementById('root')!).render(<App/>)
if(import.meta.env.PROD&&'serviceWorker' in navigator)void navigator.serviceWorker.register('/sw.js')
