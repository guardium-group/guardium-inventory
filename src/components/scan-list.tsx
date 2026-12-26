import {useEffect,useState,type ReactNode} from 'react'
import type {RecordRow} from '../api'
import {navigate} from '../app/router'
import {buttonClass} from '../ui'
import {Alert,PageHeader,SearchInput} from './ui/kit'
import {Sheet} from './ui/sheet'
import {ConfirmDialog} from './confirm-dialog'
import type {ScanState} from './scanner'
import {discardList,readList,savedAt} from '../lib/scan/list-store'

/** Shown while the phone refuses to store the list. */
export function SaveWarning({show,noun}:{show:boolean;noun:string}){
 return show?<Alert tone="warning" live className="mb-3">{`Couldn't save this ${noun} on the phone. Keep the app open and post it as soon as you can.`}</Alert>:null
}

/** A list that was sent with no answer yet: read-only, with Try again and Discard (which asks first). */
export function LockedList({title,sentAt,posting,postingText,noAnswer,warning,discardTitle,discardBody,onRetry,onDiscard,children}:{title:string;sentAt:string;posting:boolean;postingText:string;noAnswer:string;warning?:ReactNode;discardTitle:string;discardBody:string;onRetry:()=>void;onDiscard:()=>void;children:ReactNode}){
 const [discarding,setDiscarding]=useState(false)
 return <div>
  <PageHeader title={title} description={'sent '+savedAt(sentAt)+' · locked on this phone until it posts'}/>
  {warning}
  {posting?<p className="text-[14px] font-semibold" role="status">{postingText}</p>:<Alert tone="warning" live>{noAnswer}</Alert>}
  {children}
  <div className="mt-5 flex flex-wrap gap-2">
   <button type="button" disabled={posting} className={buttonClass('primary')} onClick={onRetry}>Try again</button>
   <button type="button" disabled={posting} className={buttonClass('outline')} onClick={()=>setDiscarding(true)}>Discard</button>
  </div>
  {discarding&&<ConfirmDialog title={discardTitle} body={discardBody} cancel="Keep it" confirm="Discard" onCancel={()=>setDiscarding(false)} onConfirm={()=>{setDiscarding(false);onDiscard()}}/>}
 </div>
}

export type BannerText={title:string;detail:string;discardTitle:string;discardBody:string}
/** One list saved on this phone and not posted. Read on mount, so it is read again on return from the list's screen. */
export function SavedListBanner<T>({storageKey,job,describe}:{storageKey:string;job:string;describe:(saved:T)=>BannerText}){
 const [saved,setSaved]=useState<T|null>(null),[confirming,setConfirming]=useState(false)
 useEffect(()=>{let live=true;void readList<T>(storageKey).then(r=>{if(live)setSaved(r.ok?r.value??null:null)});return()=>{live=false}},[storageKey])
 if(!saved)return null
 const t=describe(saved)
 return <>
  <Alert tone="info" className="mb-4" title={t.title} action={<span className="flex gap-2"><button type="button" className={buttonClass('primary','sm','min-h-11')} onClick={()=>navigate('scan',{job})}>Continue</button><button type="button" className={buttonClass('outline','sm','min-h-11')} onClick={()=>setConfirming(true)}>Discard</button></span>}>{t.detail}</Alert>
  {confirming&&<ConfirmDialog title={t.discardTitle} body={t.discardBody} cancel="Keep it" confirm="Discard" onCancel={()=>setConfirming(false)} onConfirm={()=>{setConfirming(false);void discardList(storageKey).then(()=>setSaved(null))}}/>}
 </>
}

/** What to do when the camera can't scan. */
export function CameraNotes({camera}:{camera:ScanState}){
 return <>
  {camera==='blocked'&&<>
   <Alert tone="warning" title="The camera is blocked for this app.">Allow camera access, then come back. You can type the code under the label meanwhile.</Alert>
   <details open className="mt-4 text-[13.5px]"><summary className="min-h-11 cursor-pointer py-2.5 font-semibold">How to allow the camera</summary>
    <p className="mt-1"><b>iPhone:</b> Settings → Apps → Safari → Camera → Allow.</p>
    <p className="mt-1"><b>Android:</b> in Chrome, tap the icon left of the address → Permissions → Camera → Allow.</p>
   </details>
  </>}
  {camera==='unavailable'&&<Alert tone="warning">No camera is available on this device. Type the code instead.</Alert>}
  {camera==='failed'&&<Alert tone="warning">The scanner couldn’t load. Check your signal, then open Scan again. You can type the code meanwhile.</Alert>}
 </>
}

/** Pick a location by name or code, for a label that can't be scanned. Closed locations are left out. */
export function LocationSheet({title,rows,onPick,onClose}:{title:string;rows:RecordRow[];onPick:(place:RecordRow)=>void;onClose:()=>void}){
 const [search,setSearch]=useState('')
 const places=rows.filter(r=>r.kind==='location'&&!r.closed_at&&(()=>{const q=search.toLowerCase().split(/\s+/).filter(Boolean),h=(String(r.data.name||'')+' '+String(r.data.code||'')).toLowerCase();return q.every(w=>h.includes(w))})()).sort((a,b)=>String(a.data.name).localeCompare(String(b.data.name)))
 return <Sheet open onOpenChange={o=>{if(!o)onClose()}} title={title}>
  <div className="px-5 py-3">
   <SearchInput label="Search locations" placeholder="Search locations" value={search} onChange={setSearch}/>
   <ul className="mt-2">
    {places.map(p=><li key={p.id} className="border-b border-line last:border-0"><button type="button" onClick={()=>onPick(p)} className="flex min-h-14 w-full flex-col justify-center py-2 text-left"><b className="text-[14px]">{String(p.data.name)}</b>{p.data.code?<span className="font-mono text-[12.5px] text-muted">{String(p.data.code)}</span>:null}</button></li>)}
    {!places.length&&<li className="py-4 text-[13.5px] text-muted">No location matches.</li>}
   </ul>
  </div>
 </Sheet>
}
