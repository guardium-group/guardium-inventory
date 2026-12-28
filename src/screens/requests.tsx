import {useEffect,useMemo,useState} from 'react'
import type {RecordRow} from '../api'
import {useWorkspace} from '../app/workspace-data'
import {can} from '../app/nav'
import {href,replaceParams} from '../app/router'
import {buttonClass,cn} from '../ui'
import {Icon} from '../components/icons'
import {StatusBadge} from '../components/ui/badge'
import {Sheet,SheetSection} from '../components/ui/sheet'
import {Alert,Avatar,EmptyState,KeyValue,PageHeader,SearchInput,Segmented,SkeletonRows,Stepper} from '../components/ui/kit'
import {availableNow,daysSince,employeeMatches,formatDate,formatDateTime,itemBalances,matchLabel,requestProgress,shortId} from '../lib/inventory'

type Filter='pending'|'approved'|'partial'|'issued'|'declined'|'all'|'awaiting'
const filters:{value:Exclude<Filter,'awaiting'>;label:string}[]=[{value:'pending',label:'Pending'},{value:'approved',label:'Approved'},{value:'partial',label:'Partly issued'},{value:'issued',label:'Issued'},{value:'declined',label:'Declined'},{value:'all',label:'All'}]
const inFilter=(r:RecordRow,f:Filter)=>f==='all'||(f==='awaiting'?['approved','partial'].includes(r.data.status):r.data.status===f)

export function Requests({params}:{params:URLSearchParams}){
 const {rows,status}=useWorkspace()
 const raw=params.get('status')||'pending',only=params.get('only'),filter=(raw==='approved'&&only!=='1'?'awaiting':raw) as Filter
 const q=params.get('q')||'',openId=params.get('id'),mode=params.get('mode')
 const set=(next:Record<string,string|undefined|null>)=>replaceParams('requests',{status:raw,only,q,id:openId,mode,...next})
 const requests=useMemo(()=>rows.filter(r=>r.kind==='request'),[rows])
 const counts=Object.fromEntries(filters.map(f=>[f.value,requests.filter(r=>inFilter(r,f.value)).length]))
 const shown=requests.filter(r=>inFilter(r,filter)&&(!q||String(r.data.name).toLowerCase().includes(q.toLowerCase())))
  .sort((a,b)=>filter==='pending'||filter==='awaiting'?a.created_at.localeCompare(b.created_at):b.updated_at.localeCompare(a.updated_at))
 const open=requests.find(r=>r.id===openId)
 const summary=(r:RecordRow)=>{const n=r.data.lines.length,sizes=new Set(r.data.lines.map((l:any)=>rows.find(x=>x.id===l.item)?.data.size)).size;return `${n} item${n===1?'':'s'}${n>1?` · ${sizes} size${sizes===1?'':'s'}`:''}`}
 return <>
  <PageHeader title="Uniform requests" description="Review account-free requests, then record the handover when items are collected." actions={<a href="/request" className={buttonClass('outline')}><Icon name="ext"/>Public request form</a>}/>
  <section aria-label="Request queue" className="overflow-hidden rounded-xl border border-line bg-white">
   <div className="flex flex-col gap-2 border-b border-line p-3 lg:flex-row lg:items-center">
    <Segmented label="Request status" value={filter==='awaiting'?'approved':filter} onChange={v=>replaceParams('requests',{status:v,q,only:v==='approved'?'1':undefined})} options={filters.map(f=>({...f,count:counts[f.value]}))}/>
    <SearchInput className="lg:ml-auto lg:w-[280px]" label="Search requester" placeholder="Search requester" value={q} onChange={v=>set({q:v||undefined})}/>
   </div>
   {filter==='awaiting'&&<div className="flex flex-wrap items-center gap-2 border-b border-line bg-paper/60 px-4 py-2 text-[13px]"><span className="font-semibold">Awaiting issue:</span> approved and partly issued requests, oldest first.<button type="button" className="ml-auto font-bold underline-offset-4 hover:underline" onClick={()=>replaceParams('requests',{status:'approved',only:'1'})}>Approved only</button></div>}
   {status==='loading'?<SkeletonRows/>:shown.length===0?<EmptyState icon="inbox" title={q?'No requests match that name':filter==='pending'?'No pending requests':'Nothing here yet'} action={filter==='pending'&&!q?<a href={href('requests',{status:'approved'})} className={buttonClass('outline')}>View requests awaiting issue</a>:undefined}>{filter==='pending'&&!q?'You’re all caught up.':undefined}</EmptyState>:<>
   <table className="hidden w-full md:table">
    <thead><tr className="border-b border-line bg-paper/70 text-[12px] font-semibold text-muted"><th className="h-10 px-4">Requester</th><th className="px-3">Submitted</th><th className="px-3">Items</th><th className="px-3 text-right">Issued</th><th className="px-3">Status</th><th className="w-10"><span className="sr-only">Open</span></th></tr></thead>
    <tbody>{shown.map(r=>{const p=requestProgress(r);return <tr key={r.id} className={cn('border-b border-line last:border-0 hover:bg-paper/50',r.id===openId&&'bg-paper/70')}>
     <td className="px-4 py-2"><button type="button" onClick={()=>set({id:r.id,mode:null})} className="flex items-center gap-2.5 text-left"><Avatar name={r.data.name}/><span><span className="block text-[14px] font-semibold underline-offset-4 hover:underline">{r.data.name}</span><span className="font-mono text-[11.5px] text-muted">{shortId('R',r.id)}</span></span></button></td>
     <td className="px-3 text-[14px] text-muted">{formatDate(r.created_at)}{r.data.status==='pending'&&<span className="block text-[12px]">{daysSince(r.created_at)} day{daysSince(r.created_at)===1?'':'s'} waiting</span>}</td>
     <td className="px-3 text-[14px]">{summary(r)}</td>
     <td className="px-3 text-right text-[14px] num">{p.issued} / {p.requested}</td>
     <td className="px-3"><StatusBadge value={r.data.status}/></td>
     <td className="pr-3 text-muted"><Icon name="right"/></td>
    </tr>})}</tbody>
   </table>
   <ul className="divide-y divide-line md:hidden">{shown.map(r=>{const p=requestProgress(r);return <li key={r.id}><button type="button" onClick={()=>set({id:r.id,mode:null})} className="flex min-h-[64px] w-full items-center gap-3 px-4 py-2.5 text-left active:bg-paper">
    <Avatar name={r.data.name} className="size-9"/>
    <span className="min-w-0 flex-1"><span className="flex items-baseline justify-between gap-2"><span className="truncate text-[15px] font-semibold">{r.data.name}</span><span className="shrink-0 text-[12px] text-muted">{formatDate(r.created_at)}</span></span><span className="mt-1 flex flex-wrap items-center gap-2"><StatusBadge value={r.data.status}/><span className="text-[12.5px] text-muted">{summary(r)} · {p.issued}/{p.requested} issued</span></span></span>
   </button></li>})}</ul>
   </>}
  </section>
  {open&&<RequestSheet request={open} handover={mode==='handover'} onMode={m=>set({mode:m})} onClose={()=>set({id:null,mode:null})}/>}
 </>
}

function RequestSheet({request,handover,onMode,onClose}:{request:RecordRow;handover:boolean;onMode:(m:string|null)=>void;onClose:()=>void}){
 const {staff,rows,stock,stockAccess,api,save}=useWorkspace()
 const st=request.data.status as string,progress=requestProgress(request)
 const employees=rows.filter(r=>r.kind==='employee')
 const matches=useMemo(()=>employeeMatches(request,employees),[request,employees])
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Edmonton'}).format(new Date()) // Alberta date, YYYY-MM-DD, as the API compares
 const isEnded=(e:RecordRow)=>!!e.data.ended&&String(e.data.ended)<today
 const strongest=matches[0]&&matches[0].strength!=='partial'&&!isEnded(matches[0].employee)?matches[0].employee.id:''
 const [employee,setEmployee]=useState(strongest),[confirmDecline,setConfirmDecline]=useState(false)
 useEffect(()=>{setEmployee(strongest);setConfirmDecline(false)},[request.id,strongest])
 const linked=rows.find(r=>r.id===request.data.employee)
 const item=(id:string)=>rows.find(r=>r.id===id)
 const step=st==='pending'?2:st==='issued'?4:3
 const approve=()=>save(()=>api('requests/'+request.id,{status:'approved',employee}),'Request approved. Stock is unchanged until handover.')
 const decline=()=>save(()=>api('requests/'+request.id,{status:'declined'}),'Request declined.').then(ok=>{if(ok)setConfirmDecline(false)})
 let footer=null
 if(st==='pending'&&!handover){
  footer=can(staff,'approve')?(confirmDecline?<div className="flex w-full flex-wrap items-center justify-between gap-2"><p className="text-[13.5px] font-semibold">Decline this request? This can’t be undone.</p><span className="flex gap-2"><button type="button" className={buttonClass('outline')} onClick={()=>setConfirmDecline(false)}>Keep</button><button type="button" className={buttonClass('destructive')} onClick={()=>void decline()}>Decline request</button></span></div>
   :<><button type="button" className={buttonClass('destructive')} onClick={()=>setConfirmDecline(true)}>Decline</button><button type="button" className={buttonClass('primary')} disabled={!employee} onClick={()=>void approve()}><Icon name="check"/>Approve request</button></>)
   :<p className="text-[13.5px] text-muted">Waiting for a manager with approve access.</p>
 }else if(['approved','partial'].includes(st)&&!handover){
  footer=can(staff,'issue')?<><span className="text-[13px] text-muted">{progress.outstanding} unit{progress.outstanding===1?'':'s'} outstanding</span><button type="button" className={buttonClass('primary')} onClick={()=>onMode('handover')}><Icon name="package"/>Record handover…</button></>:<p className="text-[13.5px] text-muted">Waiting for staff with issue access to record the handover.</p>
 }
 return <Sheet open onOpenChange={o=>{if(!o)onClose()}} label={'Request from '+request.data.name} title={request.data.name} chip={<><Icon name="inbox" className="size-3.5"/>{shortId('R',request.id)}</>} badge={<StatusBadge value={st}/>}
  subtitle={<>Submitted {formatDateTime(request.created_at)} · {request.data.lines.length} item{request.data.lines.length===1?'':'s'} · {progress.requested} unit{progress.requested===1?'':'s'}</>}
  header={st!=='declined'?<Stepper step={Math.min(step,3) as 1|2|3}/>:undefined} footer={handover?undefined:footer}>
  {handover?<Handover request={request} onDone={()=>onMode(null)}/>:<>
  {st==='declined'&&<div className="px-5 pt-4"><Alert tone="neutral">This request was declined{request.closed_at?' on '+formatDate(request.closed_at):''}. No stock moved.</Alert></div>}
  {st==='issued'&&<div className="px-5 pt-4"><Alert tone="success">Fully issued{request.closed_at?' on '+formatDate(request.closed_at):''}.</Alert></div>}
  <SheetSection label="Requester"><KeyValue rows={[['Phone',request.data.phone?<a className="underline-offset-4 hover:underline" href={'tel:'+request.data.phone}>{request.data.phone}</a>:'Not given'],['Signed as','“'+request.data.signature+'”'],['Submitted',formatDateTime(request.created_at)]]}/></SheetSection>
  {st==='pending'?<SheetSection label="Employee match" aside={can(staff,'approve')?'Confirm before approving':undefined}>
   {matches.length===0&&<p className="mb-2 text-[13.5px] text-muted">No employee record matches this name or phone. Choose the employee, or add them in Employees first.</p>}
   <fieldset className="m-0 space-y-1.5 border-0 p-0" disabled={!can(staff,'approve')}><legend className="sr-only">Verified employee</legend>
    {matches.map(m=><label key={m.employee.id} className={cn('flex min-h-14 cursor-pointer items-center gap-3 rounded-lg p-2.5 ring-1 ring-inset',employee===m.employee.id?'bg-paper ring-ink':'ring-line hover:bg-paper/50')}>
     <input type="radio" name="employee-match" checked={employee===m.employee.id} disabled={isEnded(m.employee)} onChange={()=>setEmployee(m.employee.id)}/>
     <Avatar name={m.employee.data.name}/>
     <span className="min-w-0 flex-1 text-[14px]"><span className="font-semibold">{m.employee.data.name}</span>{m.employee.data.number&&<span className="ml-1.5 font-mono text-[12px] text-muted">#{m.employee.data.number}</span>}<span className="block text-[12.5px] text-muted">{[m.employee.data.group,m.employee.data.ended?'ended '+m.employee.data.ended:''].filter(Boolean).join(' · ')}</span><span className={cn('block text-[12px] font-semibold sm:hidden',m.strength==='exact'?'text-emerald-800':'text-muted')}>{matchLabel[m.strength]}</span></span>
     <span className={cn('hidden shrink-0 text-[12px] font-semibold sm:inline',m.strength==='exact'?'text-emerald-800':'text-muted')}>{matchLabel[m.strength]}</span>
    </label>)}
    <label className="block pt-1"><span className="sr-only">Verified employee</span><select value={matches.some(m=>m.employee.id===employee)?'':employee} onChange={e=>setEmployee(e.target.value||strongest)}><option value="">{matches.length?'Choose another employee…':'Choose the employee…'}</option>{employees.filter(e=>!matches.some(m=>m.employee.id===e.id)).sort((a,b)=>a.data.name.localeCompare(b.data.name)).map(e=><option key={e.id} value={e.id} disabled={isEnded(e)}>{e.data.name}{e.data.number?' · #'+e.data.number:''}{isEnded(e)?' (employment ended)':''}</option>)}</select></label>
   </fieldset>
  </SheetSection>:linked&&<SheetSection label="Linked employee"><a href={href('people',{id:linked.id})} className="flex min-h-11 items-center gap-3 rounded-lg p-2 ring-1 ring-inset ring-line hover:bg-paper/60"><Avatar name={linked.data.name}/><span className="flex-1 text-[14px]"><span className="font-semibold">{linked.data.name}</span>{linked.data.number&&<span className="ml-1.5 font-mono text-[12px] text-muted">#{linked.data.number}</span>}<span className="block text-[12.5px] text-muted">See what they hold and still need</span></span><Icon name="right" className="size-4 text-muted"/></a></SheetSection>}
  <SheetSection label="Items" aside={stockAccess?'Available now = rooms, shelves and bins':undefined}>
   <table className="w-full text-[14px]"><thead><tr className="text-[12px] text-muted"><th className="pb-1.5 font-semibold">Item</th><th className="pb-1.5 text-right font-semibold">{st==='pending'?'Req.':'Req. / Issued'}</th>{stockAccess&&<th className="pb-1.5 text-right font-semibold">Available</th>}</tr></thead>
    <tbody>{progress.lines.map(l=>{const it=item(l.item),now=availableNow(l.item,stock,rows),short=Math.max(0,l.outstanding-now.available);return <tr key={l.item} className="border-t border-line align-top">
     <td className="py-2.5 pr-2"><span className="font-semibold">{it?.data.name||'Unavailable item'}</span><span className="block text-[12.5px] text-muted">{it?.data.size||'—'} · <span className="font-mono text-[11.5px]">{it?.data.sku}</span></span>{stockAccess&&it&&<a href={href('catalogue',{id:it.id})} className="mt-0.5 inline-flex min-h-8 items-center gap-1 text-[12.5px] font-bold underline-offset-4 hover:underline">View in catalogue<Icon name="right" className="size-3"/></a>}</td>
     <td className="py-2.5 text-right num">{st==='pending'?l.requested:<>{l.requested} / {l.issued}{l.outstanding>0&&<span className="block text-[12px] font-semibold text-amber-800">{l.outstanding} outstanding</span>}</>}</td>
     {stockAccess&&<td className="py-2.5 pl-2 text-right">{l.outstanding===0?<span className="text-muted">—</span>:short>0?<span className="inline-flex flex-col items-end gap-1"><span className="num font-display font-bold">{now.available}</span><StatusBadge value="out" label={'Short '+short}/></span>:<span className="inline-flex items-center gap-1 font-display font-bold num">{now.available}<Icon name="check" className="size-3.5 text-emerald-700"/><span className="sr-only">enough</span></span>}</td>}
    </tr>})}</tbody></table>
   {!stockAccess&&<Alert tone="neutral" className="mt-3">Stock levels need inventory, issue, purchasing or sites access.</Alert>}
   {st==='pending'&&<Alert tone="info" className="mt-3" title="Approving doesn’t reserve or deduct stock.">Stock changes only when you record the handover.</Alert>}
  </SheetSection>
  </>}
 </Sheet>
}

type Line={location:string;quantity:number}
function Handover({request,onDone}:{request:RecordRow;onDone:()=>void}){
 const {rows,stock,api,save,refresh}=useWorkspace()
 const terms=rows.find(r=>r.kind==='terms'&&!r.closed_at)
 const progress=requestProgress(request)
 const outstanding=progress.lines.filter(l=>l.outstanding>0)
 const sources=(item:string)=>itemBalances(item,stock,rows).filter(b=>b.kind==='location'&&b.available>0)
 const [lines,setLines]=useState<Record<string,Line>>(()=>Object.fromEntries(outstanding.map(l=>{const s=sources(l.item)[0];return [l.item,{location:s?.location||'',quantity:s?Math.min(l.outstanding,s.available):0}]})))
 const lineFor=(itemId:string):Line=>lines[itemId]||{location:'',quantity:0}
 const setLine=(itemId:string,next:Partial<Line>)=>setLines(ls=>({...ls,[itemId]:{...lineFor(itemId),...next}}))
 // One operation id per line for this handover session, so a retry after a partial failure is idempotent.
 const [ids]=useState(()=>Object.fromEntries(outstanding.map(l=>[l.item,crypto.randomUUID()])))
 const [accepted,setAccepted]=useState(false),[signature,setSignature]=useState(''),[showTerms,setShowTerms]=useState(false)
 const item=(id:string)=>rows.find(r=>r.id===id)
 // Only lines still outstanding after any refresh, capped to what is still owed.
 const ready=outstanding.map(o=>({item:o.item,...lineFor(o.item),quantity:Math.min(lineFor(o.item).quantity,o.outstanding)})).filter(l=>l.quantity>0&&l.location&&!item(l.item)?.data.serialized)
 const units=ready.reduce((n,l)=>n+l.quantity,0),remaining=progress.outstanding-units
 async function submit(){
  const ok=await save(async()=>{
   try{for(const l of ready)await api('movements',{id:ids[l.item],kind:'issue',item:l.item,location:l.location,quantity:l.quantity,request:request.id,employee:request.data.employee,terms:terms!.id,accepted:true,signature:signature.trim(),reason:'Uniform request handover'})}
   catch(e){await refresh().catch(()=>undefined);throw e}
  },`Issue recorded. ${units} unit${units===1?'':'s'} handed over${remaining>0?`, ${remaining} still outstanding`:''}.`)
  if(ok)onDone()
 }
 return <form onSubmit={e=>{e.preventDefault();void submit()}} className="flex min-h-full flex-col">
  <SheetSection label="Record handover" aside="Deducts stock">
   <ul className="divide-y divide-line">{outstanding.map(o=>{const it=item(o.item),list=sources(o.item),line=lineFor(o.item),max=Math.min(o.outstanding,list.find(s=>s.location===line.location)?.available||0);return <li key={o.item} className="py-3">
    <div className="flex items-baseline justify-between gap-2"><p className="text-[14px] font-semibold">{it?.data.name} <span className="font-normal text-muted">· {it?.data.size}</span></p><span className="text-[12.5px] text-muted num">{o.outstanding} outstanding</span></div>
    {it?.data.serialized?<p className="mt-1 text-[13px] text-muted">Issue serialized items from Movements with an asset tag.</p>:list.length===0?<p className="mt-1 text-[13px] font-semibold text-amber-800">None in stock · stays outstanding</p>:
    <div className="mt-2 grid grid-cols-[1fr_88px] gap-2">
     <label><span className="sr-only">Issue {it?.data.name} {it?.data.size} from</span><select value={line.location} onChange={e=>{const s=list.find(x=>x.location===e.target.value);setLine(o.item,{location:e.target.value,quantity:Math.min(line.quantity||o.outstanding,o.outstanding,s?.available||0)})}}>{list.map(s=><option key={s.location} value={s.location}>{s.name} ({s.available} available)</option>)}</select></label>
     <label><span className="sr-only">Quantity of {it?.data.name} {it?.data.size}</span><input className="field text-right num" type="number" min={0} max={max} value={line.quantity} onChange={e=>setLine(o.item,{quantity:Math.max(0,Math.min(max,Math.floor(Number(e.target.value)||0)))})}/></label>
    </div>}
   </li>})}</ul>
  </SheetSection>
  <SheetSection label={terms?'Issue terms · version published '+formatDate(terms.created_at):'Issue terms'}>
   {!terms?<Alert tone="warning">Publish approved terms in Settings first.</Alert>:<>
    <div className={cn('relative border-l-2 border-line-strong pl-3 text-[13.5px] leading-relaxed text-[#374151]',!showTerms&&'max-h-[4.5rem] overflow-hidden')}>{terms.data.body}</div>
    <button type="button" className="mt-1 min-h-9 text-[13px] font-bold underline-offset-4 hover:underline" onClick={()=>setShowTerms(v=>!v)} aria-expanded={showTerms}>{showTerms?'Show less':'Show full terms'}</button>
    <label className="mt-2 flex items-start gap-2.5 text-[14px] font-semibold"><input type="checkbox" required checked={accepted} onChange={e=>setAccepted(e.target.checked)} className="mt-0.5"/>The employee has reviewed the item list and agrees to these terms.</label>
    <label className="label">Employee’s typed name<input className="field" required value={signature} onChange={e=>setSignature(e.target.value)} placeholder={request.data.name} autoComplete="off"/></label>
   </>}
  </SheetSection>
  <div className="px-5 py-4">{units>0?<Alert tone="warning" title={`Recording this issue deducts ${units} item${units===1?'':'s'} from stock.`}>{remaining>0?`${remaining} unit${remaining===1?'':'s'} will stay outstanding on this request.`:'This completes the request.'}</Alert>:<Alert tone="neutral">Nothing can be issued from current stock. The request stays open until stock arrives.</Alert>}</div>
  <div className="sticky bottom-0 mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-line bg-white px-5 py-3 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
   <button type="button" className={buttonClass('outline')} onClick={onDone}>Back</button>
   <button className={buttonClass('primary')} disabled={!terms||units===0}>Record issue ({units})</button>
  </div>
 </form>
}

