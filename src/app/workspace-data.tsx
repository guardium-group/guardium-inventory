import {createContext,useCallback,useContext,useEffect,useMemo,useRef,useState,type ReactNode} from 'react'
import type {RecordRow,Send,Staff,Stock} from '../api'
import type {Holding,Movement} from '../lib/inventory'
import {canSeeMovements,canSeeStock} from './nav'
import {printLogFor} from '../lib/print-queue'

export type LoadStatus='loading'|'ready'|'error'|'offline'
type Toast={tone:'success'|'error';text:string;id:number}
export type WorkspaceData={
 staff:Staff;api:Send;email?:string
 rows:RecordRow[];stock:Stock[];movements:Movement[]
 /** Full-history holdings from the server, or null if unavailable (fall back to the movement estimate). */
 holdings:Holding[]|null
 stockAccess:boolean;movementAccess:boolean
 status:LoadStatus;online:boolean;lastLoaded:number|null
 /** Sources that failed on the last refresh, e.g. ['stock']; other data still renders. */
 failed:string[]
 busy:boolean;toast:Toast|null;dismissToast:()=>void
 /** Resolves to what it just loaded; a field is left out when its source failed (or this phone is offline, which returns {}). */
 refresh:()=>Promise<{rows?:RecordRow[];stock?:Stock[]}>
 /** Runs a write, refreshes once, and reports the outcome. Resolves true on success. */
 save:(task:()=>Promise<unknown>,success?:string)=>Promise<boolean>
 notify:(tone:Toast['tone'],text:string)=>void
}
const Context=createContext<WorkspaceData|null>(null)
export function useWorkspace(){const v=useContext(Context);if(!v)throw new Error('useWorkspace outside provider');return v}

export function WorkspaceProvider({staff,api,email,children}:{staff:Staff;api:Send;email?:string;children:ReactNode}){
 const stockAccess=canSeeStock(staff),movementAccess=canSeeMovements(staff)
 const [rows,setRows]=useState<RecordRow[]>([]),[stock,setStock]=useState<Stock[]>([]),[movements,setMovements]=useState<Movement[]>([]),[holdings,setHoldings]=useState<Holding[]|null>(null)
 const [status,setStatus]=useState<LoadStatus>(navigator.onLine?'loading':'offline'),[online,setOnline]=useState(navigator.onLine)
 const [lastLoaded,setLastLoaded]=useState<number|null>(null),[failed,setFailed]=useState<string[]>([]),[busy,setBusy]=useState(false),[toast,setToast]=useState<Toast|null>(null)
 const loaded=useRef(false)
 const notify=useCallback((tone:Toast['tone'],text:string)=>setToast({tone,text,id:Date.now()}),[])
 const refresh=useCallback(async()=>{
  if(!navigator.onLine){setStatus('offline');return {}}
  // Each source is gated exactly as the server gates it, and loaded independently.
  const [r,s,m,h]=await Promise.allSettled([api<RecordRow[]>('records'),stockAccess?api<Stock[]>('stock'):Promise.resolve([]),movementAccess?api<Movement[]>('movements'):Promise.resolve([]),movementAccess?api<Holding[]>('holdings'):Promise.resolve(null)])
  const miss:string[]=[]
  if(r.status==='fulfilled')setRows(r.value);else miss.push('records')
  if(s.status==='fulfilled')setStock(s.value);else miss.push('stock')
  if(m.status==='fulfilled')setMovements(m.value);else miss.push('movements')
  setHoldings(h.status==='fulfilled'?h.value:null)
  setFailed(miss)
  // Records drive every screen: only they count as "loaded". Stock or movement failures show a partial-data alert instead.
  if(r.status==='fulfilled'){loaded.current=true;setLastLoaded(Date.now())}
  setStatus(loaded.current?'ready':'error')
  return {...(r.status==='fulfilled'&&{rows:r.value}),...(s.status==='fulfilled'&&{stock:s.value})}
 },[api,stockAccess,movementAccess])
 useEffect(()=>{
  void refresh()
  const up=()=>{setOnline(true);void refresh()},down=()=>{setOnline(false);if(!loaded.current)setStatus('offline')}
  addEventListener('online',up);addEventListener('offline',down)
  return()=>{removeEventListener('online',up);removeEventListener('offline',down)}
 },[refresh])
 // Label prints made offline are sent on load and whenever the connection returns.
 useEffect(()=>{
  const flush=()=>{void printLogFor(staff.id,api).flush().catch(()=>{})}
  flush();addEventListener('online',flush)
  return()=>removeEventListener('online',flush)
 },[staff.id,api])
 useEffect(()=>{if(!toast)return;const t=setTimeout(()=>setToast(null),6000);return()=>clearTimeout(t)},[toast])
 const save=useCallback(async(task:()=>Promise<unknown>,success='Saved.')=>{
  setBusy(true)
  try{await task();notify('success',success);try{await refresh()}catch{notify('error','Saved. Refresh this page to load the updated records.')}return true}
  catch(e){notify('error',(e as Error).message);return false}
  finally{setBusy(false)}
 },[refresh,notify])
 const value=useMemo<WorkspaceData>(()=>({staff,api,email,rows,stock,movements,holdings,stockAccess,movementAccess,status,online,lastLoaded,failed,busy,toast,dismissToast:()=>setToast(null),refresh,save,notify}),[staff,api,email,rows,stock,movements,holdings,stockAccess,movementAccess,status,online,lastLoaded,failed,busy,toast,refresh,save,notify])
 return <Context.Provider value={value}>{children}</Context.Provider>
}
