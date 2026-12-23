import {useEffect,useRef,useState,type FormEvent} from 'react'
import type {RecordRow} from '../api'
import {useWorkspace} from '../app/workspace-data'
import {can} from '../app/nav'
import {navigate} from '../app/router'
import {buttonClass,cn,Field,Input} from '../ui'
import {Icon} from '../components/icons'
import {Scanner,type ScanState} from '../components/scanner'
import {Sheet} from '../components/ui/sheet'
import {Alert,PageHeader,SearchInput} from '../components/ui/kit'
import {ConfirmDialog} from '../components/confirm-dialog'
import {LinkPicker,itemLabel} from '../components/link-barcode'
import {normaliseCode} from '../lib/scan/codes'
import {feedback,primeAudio} from '../lib/scan/feedback'
import {formatTime,resolveCode} from '../lib/inventory'
import {addScan,applyConflicts,canPost,changeOf,confirmZero,isOtherLocation,notScanned,recount,setCount,startCount,summarise,toBatch,totals,type Conflict,type CountDraft,type Posted,type StockRow} from '../lib/scan/count'
import {ApiError} from '../api'
import {local,remove} from '../offline'

// Every save, read and removal of a draft runs one after another on this chain. Each local() call opens IndexedDB on its own,
// so without it an older draft could be written last after fast scans (same approach as the serial append in lib/label-log.ts).
const draftKey=(staffId:string)=>'scan-draft:'+staffId
let chain:Promise<unknown>=Promise.resolve()
const queue=<T,>(job:()=>Promise<T>):Promise<T|undefined>=>{const next=chain.then(job).catch(()=>undefined);chain=next;return next}
export const readDraft=(staffId:string)=>queue(()=>local<CountDraft>(draftKey(staffId)))
export const saveDraft=(staffId:string,draft:CountDraft)=>{void queue(()=>local(draftKey(staffId),draft))}
export const discardDraft=(staffId:string)=>queue(()=>remove(draftKey(staffId)))

const plural=(n:number,one:string,many:string)=>n+' '+(n===1?one:many)
export const locationLabelOf=(r:RecordRow)=>String(r.data.name||'Location')+(r.data.code?' · '+r.data.code:'')
const skuLabel=(item:RecordRow)=>itemLabel(item)+' · '+item.data.sku
const signed=(n:number)=>n>0?'+'+n:n<0?'\u2212'+Math.abs(n):'0'
const KIND_WORD:Record<string,string>={issue:'issued',receive:'received',transfer:'moved',increase:'increased',decrease:'decreased',return:'returned'}
const NO_ANSWER="Couldn't reach the server, so this count may or may not have posted. Your list is saved and locked on this phone. Try again when you have signal."
function conflictText(places:string,labelOf:(item:string)=>string,conflicts:Conflict[]){
 if(conflicts.length!==1)return 'Nothing was posted. Stock of '+conflicts.length+' items changed while you were counting. Recount them, then post again.'
 const c=conflicts[0],l=c.last
 return 'Nothing was posted. Stock of '+labelOf(c.item)+' in '+places+' changed while you were counting'+(l?' ('+l.quantity+' '+(KIND_WORD[l.kind]??l.kind)+' at '+formatTime(l.at)+')':'')+'. Recount that item, then post again.'
}
type Done={place:string;posted:Posted[];unchanged:number;labels:Record<string,string>}
function postedText(d:Done){
 const s=summarise(d.posted,d.unchanged)
 if(!s.increases.lines&&!s.decreases.lines)return d.place+' counted. Nothing changed, so no movements were recorded.'
 const parts:string[]=[]
 if(s.increases.lines)parts.push(plural(s.increases.lines,'increase','increases')+' ('+plural(s.increases.units,'unit','units')+')')
 if(s.decreases.lines)parts.push(plural(s.decreases.lines,'decrease','decreases')+' ('+plural(s.decreases.units,'unit','units')+')')
 if(s.unchanged)parts.push(s.unchanged+' unchanged')
 return d.place+' counted. '+parts.join(', ')+'. Recorded in Movements.'
}
const MISSING_CATALOGUE="This phone has no catalogue data yet, so scans can't be matched. Your count is saved; carry on when you're back online."

export function Count(){
 const {rows,staff,status,online,api,refresh,notify}=useWorkspace()
 const [done,setDone]=useState<Done|null>(null),[banner,setBanner]=useState(''),[posting,setPosting]=useState(false),postingRef=useRef(false),[discarding,setDiscarding]=useState(false)
 const [checking,setChecking]=useState(false),checkingRef=useRef(false)
 const [draft,setDraft]=useState<CountDraft|null|undefined>(undefined)
 const draftRef=useRef<CountDraft|null>(null)
 const [camera,setCamera]=useState<ScanState>('starting'),[typed,setTyped]=useState(''),[notice,setNotice]=useState(''),[error,setError]=useState('')
 const [choosing,setChoosing]=useState(false),[search,setSearch]=useState(''),[starting,setStarting]=useState(false),startingRef=useRef(false)
 const [other,setOther]=useState<RecordRow|null>(null),[linking,setLinking]=useState<string|null>(null),[reviewing,setReviewing]=useState(false)
 const [flash,setFlash]=useState<string|null>(null),flashTimer=useRef<ReturnType<typeof setTimeout>>(undefined)
 const [editing,setEditing]=useState<string|null>(null),editingRef=useRef<string|null>(null),[editValue,setEditValue]=useState('')
 const allowed=can(staff,'inventory')
 useEffect(()=>{
  let live=true
  void readDraft(staff.id).then(d=>{if(live){draftRef.current=d??null;setDraft(d??null)}})
  return()=>{live=false;clearTimeout(flashTimer.current)}
 },[staff.id])

 function update(change:(d:CountDraft)=>CountDraft){
  const d=draftRef.current;if(!d)return
  const next=change(d);draftRef.current=next;setDraft(next);saveDraft(staff.id,next)
 }
 const problem=(text:string)=>{feedback('problem');setNotice(text)}
 function scanItem(item:RecordRow){
  // A stale line counts again from scratch: the scan never adds to a figure counted before the stock changed.
  update(d=>addScan(d.lines.some(l=>l.item===item.id&&l.stale)?recount(d,item.id):d,item.id,d.expected[item.id]?.label??skuLabel(item),()=>crypto.randomUUID()))
  feedback('good');setFlash(item.id);clearTimeout(flashTimer.current);flashTimer.current=setTimeout(()=>setFlash(null),600)
 }
 async function begin(place:RecordRow){
  if(startingRef.current)return
  startingRef.current=true;setStarting(true);setError('');setChoosing(false)
  try{
   const got=await refresh() // one load: an item added since the app loaded must be known
   if(!got.rows||!got.stock){setError("Couldn't load the stock for this location. Check your signal and try again.");return}
   const items=new Map(got.rows.filter(r=>r.kind==='item').map(r=>[r.id,r]))
   const next=startCount({id:crypto.randomUUID(),location:place.id,locationLabel:locationLabelOf(place),startedAt:new Date().toISOString(),stock:got.stock as StockRow[],
    labelOf:i=>{const it=items.get(i);return it?skuLabel(it):i},countable:i=>{const it=items.get(i);return !!it&&it.data.serialized!==true}})
   draftRef.current=next;setDraft(next);saveDraft(staff.id,next);setNotice('')
  }catch{setError("Couldn't load the stock for this location. Check your signal and try again.")}
  finally{startingRef.current=false;setStarting(false)}
 }
 // The known-code branches, shared by a first read and by the re-check of an unknown code.
 function act(r:ReturnType<typeof resolveCode>,d:CountDraft,all:RecordRow[]){
  if(r.kind==='location'){if(isOtherLocation(d,r.row.id)){feedback('problem');setOther(r.row)};return}
  if(r.kind==='asset'){
   const owner=all.find(x=>x.id===r.row.data.item)
   return problem((owner?String(owner.data.name):'This item')+" is tracked as individual assets, so it isn't counted here.")
  }
  if(r.kind==='item'){
   if(r.row.data.serialized===true)return problem(String(r.row.data.name)+" is tracked as individual assets, so it isn't counted here.")
   return scanItem(r.row)
  }
 }
 async function recheck(c:string){
  checkingRef.current=true;setChecking(true)
  try{
   const got=await refresh().catch(()=>({} as {rows?:RecordRow[]}))
   if(!got.rows)return problem("Couldn't check this code. Check your signal and try again.")
   const d=draftRef.current;if(!d)return
   const r=resolveCode(c,got.rows)
   if(r.kind==='unknown'){feedback('problem');setLinking(c)}
   else act(r,d,got.rows)
  }finally{checkingRef.current=false;setChecking(false)}
 }
 function handle(c:string){
  if(checkingRef.current)return
  if(!rows.length){feedback('problem');return}
  setNotice('')
  const r=resolveCode(c,rows),d=draftRef.current
  if(!d){
   if(r.kind==='location')void begin(r.row)
   else problem('Scan the location label first.')
   return
  }
  if(r.kind!=='unknown')return act(r,d,rows)
  if(!online)return problem("That code isn't in the data on this phone. Link it to an item when you're back online.")
  void recheck(c)
 }
 function find(e:FormEvent){e.preventDefault();const c=normaliseCode(typed);if(c){handle(c);setTyped('')}}
 function startEdit(item:string,counted:number){editingRef.current=item;setEditing(item);setEditValue(String(counted))}
 function commit(item:string){
  if(editingRef.current!==item)return
  editingRef.current=null;setEditing(null)
  const text=editValue.trim(),n=Number(text)
  if(!text||!Number.isInteger(n)||n<0||n>1_000_000)return notify('error','Enter a whole number from 0 to 1,000,000.')
  update(d=>setCount(d,item,n))
 }

 function put(next:CountDraft){draftRef.current=next;setDraft(next);saveDraft(staff.id,next)}
 const clearPending=(d:CountDraft)=>{const {pending:_,...rest}=d;return rest as CountDraft}
 async function post(){
  const d=draftRef.current
  if(!d||postingRef.current)return
  postingRef.current=true;setPosting(true);setBanner('')
  const labelOf=(item:string)=>d.expected[item]?.label??d.lines.find(l=>l.item===item)?.label??item
  try{
   const res=await api<{posted:Posted[];unchanged:number}>('movements/batch',toBatch(d))
   const labels:Record<string,string>={};for(const p of res.posted)labels[p.item]=labelOf(p.item)
   const result:Done={place:d.locationLabel,posted:res.posted,unchanged:res.unchanged,labels}
   await discardDraft(staff.id)
   draftRef.current=null;setDraft(null);setReviewing(false);setDone(result)
   void refresh().catch(()=>undefined) // in the background: a slow reload must not hold back the Posted screen
  }catch(e){
   const cur=draftRef.current??d
   if(e instanceof ApiError){
    if(e.status===409&&e.conflicts?.length){
     put(applyConflicts(clearPending(cur),e.conflicts))
     setBanner(conflictText(d.locationLabel,labelOf,e.conflicts))
    }else{put(clearPending(cur));setBanner(e.message)}
   }else put({...cur,pending:true}) // no answer: the post may have landed, so lock the list until an answer arrives
  }finally{postingRef.current=false;setPosting(false)}
 }
 function recountItem(item:string){update(d=>recount(d,item));setBanner('');setReviewing(false)}

 if(!allowed)return <div><PageHeader title="Count a location" actions={<button type="button" className={buttonClass('outline')} onClick={()=>navigate('scan')}><Icon name="left"/>Back</button>}/><Alert tone="warning">Counting needs the inventory permission.</Alert></div>
 if(draft===undefined)return <div><PageHeader title="Count a location"/></div>
 if(done)return <div>
  <PageHeader title="Count posted"/>
  <Alert tone="success" live>{postedText(done)}</Alert>
  {done.posted.length>0&&<ul className="mt-4">{done.posted.map(p=><li key={p.id} className="flex min-h-12 items-center justify-between gap-3 border-b border-line px-1 py-2 text-[14px]"><span className="min-w-0 font-semibold">{done.labels[p.item]??p.item}</span><span className="shrink-0 font-mono text-[13.5px]">{p.reason} · {p.kind==='increase'?'+':'\u2212'}{p.quantity}</span></li>)}</ul>}
  <div className="mt-5 flex flex-wrap gap-2">
   <button type="button" className={buttonClass('primary')} onClick={()=>{setDone(null);setReviewing(false);setNotice('')}}>Count the next location</button>
   <button type="button" className={buttonClass('outline')} onClick={()=>navigate('scan')}>Done</button>
  </div>
 </div>
 if(draft?.pending)return <div>
  <PageHeader title={'Counting '+draft.locationLabel} description="locked on this phone until it posts"/>
  <Alert tone="warning" live>{NO_ANSWER}</Alert>
  <ul className="mt-4">{draft.lines.map(l=><li key={l.item} className="flex min-h-12 items-center justify-between gap-3 border-b border-line px-1 py-2 text-[14px]"><span className="min-w-0 font-semibold">{l.label}</span><span className="shrink-0 font-mono">{l.counted}</span></li>)}</ul>
  <div className="mt-5 flex flex-wrap gap-2">
   <button type="button" disabled={posting} className={buttonClass('primary')} onClick={()=>void post()}>Try again</button>
   <button type="button" disabled={posting} className={buttonClass('outline')} onClick={()=>setDiscarding(true)}>Discard</button>
  </div>
  {discarding&&<ConfirmDialog title="Discard this count?" body={'The '+plural(draft.lines.length,'line','lines')+' saved on this phone for '+draft.locationLabel+' will be deleted.'} cancel="Keep it" confirm="Discard" onCancel={()=>setDiscarding(false)} onConfirm={()=>{setDiscarding(false);draftRef.current=null;setDraft(null);void discardDraft(staff.id).then(()=>navigate('scan'))}}/>}
 </div>
 if(reviewing&&draft){
  const unscanned=notScanned(draft),ok=canPost(draft)&&online&&!posting
  const hint=unscanned.length?'Count or confirm 0 for every item on record first.':!draft.lines.length?'Count at least one item first.':draft.lines.some(l=>l.stale)?'Recount the items whose stock changed first.':''
  return <div>
   <PageHeader title="Review count" description={draft.locationLabel+' · '+plural(draft.lines.length,'item','items')+' · Compared with stock at '+formatTime(draft.startedAt)+', when the count started'} actions={<button type="button" className={buttonClass('outline')} onClick={()=>{setBanner('');setReviewing(false)}}><Icon name="left"/>Back to counting</button>}/>
   {!online&&<Alert tone="warning" live className="mb-3">You're offline. Your count is saved on this phone. Post it when you're back online. Nothing posts by itself.</Alert>}
   {banner&&<Alert tone="error" live className="mb-3">{banner}</Alert>}
   {draft.lines.length>0&&<table className="w-full text-left text-[14px] max-sm:block">
    <thead className="max-sm:sr-only"><tr className="border-b border-line text-[12.5px] text-muted"><th className="py-2 font-semibold">Item</th><th className="py-2 font-semibold">Counted</th><th className="py-2 font-semibold">On record</th><th className="py-2 font-semibold">Change</th></tr></thead>
    <tbody className="max-sm:block">{draft.lines.map(l=>{
     const cut=l.label.lastIndexOf(' · '),title=cut>0?l.label.slice(0,cut):l.label,sku=cut>0?l.label.slice(cut+3):''
     const cell='py-2 max-sm:flex max-sm:items-center max-sm:justify-between max-sm:gap-3 max-sm:py-1 max-sm:before:text-[12.5px] max-sm:before:text-muted max-sm:before:content-[attr(data-label)]'
     return <tr key={l.item} className="border-b border-line max-sm:block max-sm:py-2">
      <td data-label="Item" className="py-2 pr-3 max-sm:block max-sm:py-1"><b className="block">{title}</b>{sku&&<span className="font-mono text-[12.5px] text-muted">{sku}</span>}{l.stale&&<button type="button" className={buttonClass('outline','sm','mt-2 min-h-11')} onClick={()=>recountItem(l.item)}>Recount</button>}</td>
      <td data-label="Counted" className={cell}><span className="font-mono">{l.confirmed?'0 confirmed':l.counted}</span></td>
      <td data-label="On record" className={cell}><span className="font-mono">{l.stale?l.expected+' now':l.expected}</span></td>
      <td data-label="Change" className={cell}><b className="font-mono">{l.stale?'?':signed(changeOf(l))}</b></td>
     </tr>
    })}</tbody>
   </table>}
   {unscanned.length>0&&<section className="mt-5" aria-labelledby="not-scanned">
    <h2 id="not-scanned" className="text-[14px] font-bold">Not scanned · on record here</h2>
    <ul className="mt-1">{unscanned.map(u=><li key={u.item} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2">
     <span className="min-w-0"><b className="block text-[14px]">{u.label.lastIndexOf(' · ')>0?u.label.slice(0,u.label.lastIndexOf(' · ')):u.label}</b><span className="font-mono text-[12.5px] text-muted">{u.label.lastIndexOf(' · ')>0?u.label.slice(u.label.lastIndexOf(' · ')+3):''}</span><span className="ml-2 text-[13px] text-muted">{u.available} on record</span></span>
     <span className="flex gap-2"><button type="button" className={buttonClass('outline','sm','min-h-11')} onClick={()=>setReviewing(false)}>Count it</button><button type="button" className={buttonClass('outline','sm','min-h-11')} onClick={()=>update(d=>confirmZero(d,u.item,()=>crypto.randomUUID()))}>Confirm 0</button></span>
    </li>)}</ul>
   </section>}
   <p className="mt-4 text-[13.5px] text-muted">Changes post as Opening count where nothing has been recorded for that item here before, otherwise as Stock count.</p>
   <div className="sticky bottom-0 z-10 mt-3 border-t border-line bg-white py-3 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
    {hint&&<p className="mb-2 text-[13.5px] text-muted">{hint}</p>}
    <button type="button" disabled={!ok} className={buttonClass('primary','md','w-full')} onClick={()=>void post()}>Post count</button>
   </div>
  </div>
 }

 const places=rows.filter(r=>r.kind==='location'&&!r.closed_at&&(()=>{const q=search.toLowerCase().split(/\s+/).filter(Boolean),h=(String(r.data.name||'')+' '+String(r.data.code||'')).toLowerCase();return q.every(w=>h.includes(w))})()).sort((a,b)=>String(a.data.name).localeCompare(String(b.data.name)))
 const sum=draft?totals(draft):null
 return <div onPointerDown={primeAudio}>
  <PageHeader title={draft?'Counting '+draft.locationLabel:'Count a location'} description={draft?'started '+formatTime(draft.startedAt)+' · saved on this phone':'Scan the location label to start'} actions={<button type="button" className={buttonClass('outline')} onClick={()=>navigate('scan')}><Icon name="left"/>Back</button>}/>
  <div className="grid gap-5 lg:grid-cols-[minmax(0,520px)_1fr]">
   <div>
    {camera==='blocked'&&<>
     <Alert tone="warning" title="The camera is blocked for this app.">Allow camera access, then come back. You can type the code under the label meanwhile.</Alert>
     <details open className="mt-4 text-[13.5px]"><summary className="min-h-11 cursor-pointer py-2.5 font-semibold">How to allow the camera</summary>
      <p className="mt-1"><b>iPhone:</b> Settings → Apps → Safari → Camera → Allow.</p>
      <p className="mt-1"><b>Android:</b> in Chrome, tap the icon left of the address → Permissions → Camera → Allow.</p>
     </details>
    </>}
    {camera==='unavailable'&&<Alert tone="warning">No camera is available on this device. Type the code instead.</Alert>}
    {camera==='failed'&&<Alert tone="warning">The scanner couldn’t load. Check your signal, then open Scan again. You can type the code meanwhile.</Alert>}
    <Scanner paused={!!other||!!linking||choosing||starting||checking} onState={setCamera} onRead={r=>handle(r.code)}/>
    <form onSubmit={find} className="mt-4">
     <Field label="Code"><Input value={typed} onChange={e=>setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} className="font-mono"/></Field>
     <div className="mt-3 flex gap-2"><button type="submit" className={buttonClass('primary','md','flex-1')}>{draft?'Add':'Find'}</button></div>
    </form>
    {!draft&&<button type="button" className={buttonClass('outline','md','mt-3 w-full')} onClick={()=>{setSearch('');setChoosing(true)}}><Icon name="pin"/>Choose a location instead</button>}
    {starting&&<p className="mt-3 text-[13.5px] text-muted" role="status">Loading the stock for this location…</p>}
    {checking&&<p className="mt-3 text-[13.5px] text-muted" role="status">Checking this code…</p>}
   </div>
   <div>
    {!rows.length&&status!=='loading'&&<Alert tone="warning" live className="mb-3">{MISSING_CATALOGUE}</Alert>}
    {error&&<Alert tone="error" live className="mb-3">{error}</Alert>}
    {notice&&<Alert tone="warning" live className="mb-3">{notice}</Alert>}
    {draft&&<>
     <p className="text-[13.5px] text-muted">Scan each item. The same code counts again once it has left the camera's view.</p>
     {draft.inspection>0&&<Alert tone="info" className="mt-3">{draft.inspection>1?draft.inspection+" awaiting inspection are recorded here. Don't count those.":"1 awaiting inspection is recorded here. Don't count it."}</Alert>}
     <ul className="mt-3">
      {draft.lines.map(l=>{
       const cut=l.label.lastIndexOf(' · '),title=cut>0?l.label.slice(0,cut):l.label,sku=cut>0?l.label.slice(cut+3):''
       return <li key={l.item} className={cn('flex min-h-14 items-center justify-between gap-3 border-b border-line px-1 py-2 transition-colors duration-300',flash===l.item&&'bg-green-50')}>
        <span className="min-w-0"><b className="block text-[14px]">{title}</b>{sku&&<span className="font-mono text-[12.5px] text-muted">{sku}</span>}{l.stale&&<span className="block text-[13px] text-amber-800">Stock changed: count it again</span>}</span>
        {editing===l.item
         ?<input autoFocus type="text" inputMode="numeric" min={0} aria-label={'New count for '+l.label} value={editValue} onChange={e=>setEditValue(e.target.value)} onFocus={e=>e.target.select()} onBlur={()=>commit(l.item)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();commit(l.item)}if(e.key==='Escape'){editingRef.current=null;setEditing(null)}}} className="field !w-24 text-center font-mono"/>
         :<button type="button" aria-label={'Count for '+l.label+': '+l.counted} onClick={()=>startEdit(l.item,l.counted)} className={buttonClass('outline','md','min-h-11 min-w-14 font-mono text-[16px]')}>{l.counted}</button>}
       </li>
      })}
     </ul>
     <div className="sticky bottom-0 z-10 mt-3 flex items-center justify-between gap-3 border-t border-line bg-white py-3 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <span className="text-[14px] font-semibold">{plural(sum!.items,'item','items')} · {plural(sum!.units,'unit','units')}</span>
      <button type="button" className={buttonClass('primary')} onClick={()=>setReviewing(true)}>Review</button>
     </div>
    </>}
   </div>
  </div>
  {choosing&&<Sheet open onOpenChange={o=>{if(!o)setChoosing(false)}} title="Choose a location">
   <div className="px-5 py-3">
    <SearchInput label="Search locations" placeholder="Search locations" value={search} onChange={setSearch}/>
    <ul className="mt-2">
     {places.map(p=><li key={p.id} className="border-b border-line last:border-0"><button type="button" onClick={()=>void begin(p)} className="flex min-h-14 w-full flex-col justify-center py-2 text-left"><b className="text-[14px]">{String(p.data.name)}</b>{p.data.code?<span className="font-mono text-[12.5px] text-muted">{String(p.data.code)}</span>:null}</button></li>)}
     {!places.length&&<li className="py-4 text-[13.5px] text-muted">No location matches.</li>}
    </ul>
   </div>
  </Sheet>}
  {other&&draft&&<ConfirmDialog title={"That's the label for "+locationLabelOf(other)} body={'Finish '+draft.locationLabel+' first. Review it and post, then you can count '+locationLabelOf(other)+' straight away.'} cancel="Keep counting" confirm={'Review '+draft.locationLabel} onCancel={()=>setOther(null)} onConfirm={()=>{setOther(null);setReviewing(true)}}/>}
  {linking&&draft&&<LinkPicker code={linking} rows={rows} onClose={()=>setLinking(null)} onLinked={item=>{setLinking(null);if(item.data.serialized===true)problem(String(item.data.name)+" is tracked as individual assets, so it isn't counted here.");else scanItem(item)}}/>}
 </div>
}
