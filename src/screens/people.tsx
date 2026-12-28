import {useMemo,type ReactNode} from 'react'
import type {RecordRow} from '../api'
import {useWorkspace} from '../app/workspace-data'
import {can} from '../app/nav'
import {href,replaceParams} from '../app/router'
import {buttonClass,cn} from '../ui'
import {Icon} from '../components/icons'
import {StatusBadge} from '../components/ui/badge'
import {Sheet,SheetSection} from '../components/ui/sheet'
import {Alert,Avatar,EmptyState,FilterSelect,KeyValue,PageHeader,SearchInput,SkeletonRows} from '../components/ui/kit'
import {EditorForm} from '../workspace'
import {formatDay,positionLabel} from '../lib/employees'
import {employeeLedger,formatDate,relativeTime,shortId,MOVEMENT_LIMIT} from '../lib/inventory'
import {itemLabel} from './overview'

type Ledger=ReturnType<typeof employeeLedger>
const units=(l:Ledger)=>l.holds.reduce((n,h)=>n+h.quantity,0)
const verbs:Record<string,string>={issue:'Issued',return:'Returned',lost:'Lost',damaged:'Damaged',transfer:'Assigned',receive:'Received'}

export function People({params}:{params:URLSearchParams}){
 const {staff,rows,movements,holdings,movementAccess,status,api,save}=useWorkspace()
 const q=params.get('q')||'',groupFilter=params.get('group')||'',state=params.get('state')||'active',outstandingOnly=params.get('outstanding')==='1',openId=params.get('id'),editing=params.get('edit')
 const set=(next:Record<string,string|undefined|null>)=>replaceParams('people',{q,group:groupFilter,state:state==='active'?undefined:state,outstanding:outstandingOnly?'1':undefined,id:openId,edit:editing,...next})
 const requests=useMemo(()=>rows.filter(r=>r.kind==='request'),[rows])
 const people=useMemo(()=>rows.filter(r=>r.kind==='employee').map(e=>({employee:e,ledger:employeeLedger(e.id,movements,requests,holdings)})).sort((a,b)=>a.employee.data.name.localeCompare(b.employee.data.name)),[rows,movements,requests,holdings])
 const counts={active:people.filter(p=>!p.employee.data.ended).length,ended:people.filter(p=>p.employee.data.ended).length,outstanding:people.filter(p=>p.ledger.awaiting.length>0).length}
 const groups=[...new Set(people.map(p=>p.employee.data.group).filter(Boolean))].sort()
 const shown=people.filter(({employee:e,ledger})=>{
  if(state==='active'&&e.data.ended)return false
  if(state==='ended'&&!e.data.ended)return false
  if(groupFilter&&e.data.group!==groupFilter)return false
  if(outstandingOnly&&!ledger.awaiting.length)return false
  const t=q.trim().toLowerCase()
  return !t||[e.data.name,e.data.number,e.data.group].some(v=>String(v||'').toLowerCase().includes(t))
 })
 const open=people.find(p=>p.employee.id===openId)
 const editingRow=editing&&editing!=='new'?rows.find(r=>r.id===editing):null
 const chip=(label:string,value:number,on:boolean,onClick:()=>void)=><button type="button" aria-pressed={on} onClick={onClick} className={cn('inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold ring-1 ring-inset max-md:min-h-10',on?'bg-ink text-white ring-ink':'bg-white text-ink ring-line-strong hover:bg-paper')}>{label}<span className="num">{value}</span></button>
 return <>
  <PageHeader title="Employees" description="Who holds what, what’s still owed, and what came back." actions={can(staff,'people')?<button type="button" className={buttonClass('primary')} onClick={()=>set({edit:'new',id:null})}><Icon name="plus"/>Add employee</button>:undefined}/>
  <section aria-label="Staff directory" className="overflow-hidden rounded-xl border border-line bg-white">
   <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
    <div><h2 className="font-display text-[15px] font-bold">Staff directory</h2><p className="text-[12.5px] text-muted">Inventory and assignments only</p></div>
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick filters">
     {chip('Active',counts.active,state==='active'&&!outstandingOnly,()=>set({state:undefined,outstanding:undefined}))}
     {chip('Ended',counts.ended,state==='ended',()=>set({state:'ended',outstanding:undefined}))}
     {chip('With outstanding',counts.outstanding,outstandingOnly,()=>set({state:'all',outstanding:outstandingOnly?undefined:'1'}))}
    </div>
   </div>
   <div className="flex flex-col gap-2 border-b border-line p-3 sm:flex-row">
    <SearchInput className="min-w-0 flex-1 sm:max-w-[340px]" label="Search employees" placeholder="Search name, number, group" value={q} onChange={v=>set({q:v||undefined})}/>
    <div className="grid grid-cols-2 gap-2 sm:flex">
     <FilterSelect label="Group" value={groupFilter} onChange={v=>set({group:v||undefined})} options={[{value:'',label:'All groups'},...groups.map(g=>({value:g,label:g}))]}/>
     <FilterSelect label="Status" value={state} onChange={v=>set({state:v==='active'?undefined:v})} options={[{value:'active',label:'Active'},{value:'ended',label:'Ended'},{value:'all',label:'All statuses'}]}/>
    </div>
   </div>
   {status==='loading'?<SkeletonRows/>:shown.length===0?<EmptyState icon="users" title={people.length?'No one matches these filters':'No employees yet'}>{people.length?undefined:'Add employees here or import the UNIFORM workbook from Reports.'}</EmptyState>:<>
   <table className="hidden w-full md:table">
    <thead><tr className="border-b border-line bg-paper/70 text-[12px] font-semibold text-muted"><th className="h-10 px-4">Employee</th><th className="px-3">Group</th><th className="px-3">Status</th><th className="px-3 text-right">Units held</th><th className="px-3 text-right">Awaiting handover</th><th className="px-3">Last activity</th></tr></thead>
    <tbody>{shown.map(({employee:e,ledger})=>{const held=units(ledger),warn=!!e.data.ended&&held>0;return <tr key={e.id} className={cn('border-b border-line last:border-0 hover:bg-paper/50',e.id===openId&&'bg-paper/70')}>
     <td className="px-4 py-2"><button type="button" onClick={()=>set({id:e.id,edit:null})} className="flex items-center gap-2.5 text-left"><Avatar name={e.data.name}/><span><span className="block text-[14px] font-semibold underline-offset-4 hover:underline">{e.data.name}</span>{e.data.number&&<span className="font-mono text-[11.5px] text-muted">#{e.data.number}</span>}{positionLabel(e.data.position)&&<span className="text-[11.5px] text-muted">{e.data.number?' · ':''}{positionLabel(e.data.position)}</span>}</span></button></td>
     <td className="px-3 text-[14px]">{e.data.group||'—'}</td>
     <td className="px-3">{e.data.ended?<StatusBadge value="ended" label={'Ended '+formatDate(e.data.ended+'T12:00:00Z')}/>:<StatusBadge value="active"/>}</td>
     <td className={cn('px-3 text-right text-[14px] num',warn&&'font-bold text-amber-800')}>{movementAccess?<>{held}{warn&&<span title="Ended employee still holds items"> ⚠<span className="sr-only"> ended employee still holds items</span></span>}</>:'—'}</td>
     <td className="px-3 text-right text-[14px] num">{ledger.awaiting.reduce((n,a)=>n+a.quantity,0)||'—'}</td>
     <td className="px-3 text-[13.5px] text-muted">{ledger.lastActivity?relativeTime(ledger.lastActivity)+' ago':'—'}</td>
    </tr>})}</tbody>
   </table>
   <ul className="divide-y divide-line md:hidden">{shown.map(({employee:e,ledger})=>{const held=units(ledger),awaiting=ledger.awaiting.reduce((n,a)=>n+a.quantity,0);return <li key={e.id}><button type="button" onClick={()=>set({id:e.id,edit:null})} className="flex min-h-[64px] w-full items-center gap-3 px-4 py-2.5 text-left active:bg-paper">
    <Avatar name={e.data.name} className="size-9"/>
    <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-semibold">{e.data.name}{e.data.number&&<span className="ml-1.5 font-mono text-[11.5px] font-normal text-muted">#{e.data.number}</span>}</span><span className="block truncate text-[12.5px] text-muted">{[positionLabel(e.data.position),e.data.group,movementAccess?held+' held':'',awaiting?awaiting+' awaiting':''].filter(Boolean).join(' · ')}</span></span>
    {e.data.ended&&<StatusBadge value="ended"/>}<Icon name="right" className="size-4 text-muted"/>
   </button></li>})}</ul>
   </>}
   {movementAccess&&!holdings&&movements.length>=MOVEMENT_LIMIT&&<p className="border-t border-line px-4 py-2.5 text-[12.5px] text-muted">Holdings are worked out from the latest {MOVEMENT_LIMIT} movements. Older history may not be included.</p>}
  </section>
  {open&&<PersonSheet employee={open.employee} ledger={open.ledger} onClose={()=>set({id:null})} onEdit={()=>set({edit:open.employee.id,id:null})}/>}
  {editing&&can(staff,'people')&&<Sheet open onOpenChange={o=>{if(!o)set({edit:null})}} label={editingRow?'Edit employee':'Add employee'} title={editingRow?'Edit '+editingRow.data.name:'Add employee'} chip={<><Icon name="user" className="size-3.5"/>{editingRow?.data.number?'EMP #'+editingRow.data.number:'New employee'}</>}>
   <div className="px-5 py-4"><EditorForm kind="employee" staff={staff} api={api} rows={rows} save={save} editing={editingRow} onDone={()=>set({edit:null})}/></div>
  </Sheet>}
 </>
}

function PersonSheet({employee:e,ledger,onClose,onEdit}:{employee:RecordRow;ledger:Ledger;onClose:()=>void;onEdit:()=>void}){
 const {staff,rows,movementAccess,holdings}=useWorkspace()
 const item=(id:string)=>rows.find(r=>r.id===id)
 const label=(id:string|null)=>id?item(id)?.data.name||'':''
 const held=units(ledger),lost=ledger.lostDamaged.reduce((n,m)=>n+m.quantity,0)
 const noAccess=<p className="text-[13.5px] text-muted">Issue history needs issue or inventory access.</p>
 const line=(left:ReactNode,right:ReactNode,key:string)=><li key={key} className="flex min-h-10 items-center justify-between gap-3 py-1.5 text-[14px]"><span className="min-w-0">{left}</span><span className="shrink-0 text-right text-[12.5px] text-muted">{right}</span></li>
 const empty=(text:string)=><p className="text-[13.5px] text-muted">{text}</p>
 return <Sheet open onOpenChange={o=>{if(!o)onClose()}} label={'Employee '+e.data.name} title={<span className="flex items-center gap-3"><Avatar name={e.data.name} className="size-10 text-[13px]"/>{e.data.name}</span>} chip={<><Icon name="user" className="size-3.5"/>{e.data.number?'EMP #'+e.data.number:'Employee'}</>}
  badge={e.data.ended?<StatusBadge value="ended" label={'Ended '+formatDate(e.data.ended+'T12:00:00Z')}/>:<StatusBadge value="active"/>}
  subtitle={<>{e.data.group||'No group'}{e.data.phone&&<> · <a className="underline-offset-4 hover:underline" href={'tel:'+e.data.phone}>{e.data.phone}</a></>}</>}
  header={<div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">{[['Units held',movementAccess?held:'—'],['Outstanding',ledger.awaiting.reduce((n,a)=>n+a.quantity,0)],['Requests',ledger.requests.length],['Lost/damaged',movementAccess?lost:'—']].map(([k,v])=><div key={k as string} className="rounded-lg bg-paper px-3 py-2"><p className="text-[12px] text-muted">{k}</p><p className="font-display text-[19px] font-extrabold num">{v}</p></div>)}</div>}
  footer={can(staff,'people')?<><button type="button" className={buttonClass('outline')} onClick={onEdit}><Icon name="edit"/>Edit employee</button><button type="button" className={buttonClass('ghost')} onClick={onClose}>Close</button></>:undefined}>
  {e.data.ended&&held>0&&<div className="px-5 pt-4"><Alert tone="warning" title={`Still holds ${held} item${held===1?'':'s'} after employment ended.`}>Record returns, or loss or damage, from Movements.</Alert></div>}
  <SheetSection label="Employment"><KeyValue rows={[['TrackTik employee number',e.data.number?<span className="font-mono">{e.data.number}</span>:'Not set'],['Job position',positionLabel(e.data.position)||'Not set'],['Start date',e.data.started?formatDay(e.data.started):'Not set']]}/></SheetSection>
  <SheetSection label="Currently holds" aside={movementAccess?'issued − returned − lost/damaged':undefined}>
   {!movementAccess?noAccess:ledger.holds.length===0?empty('Nothing issued is currently held.'):<ul className="divide-y divide-line">{ledger.holds.map(h=>line(<><span className="font-semibold">{itemLabel(item(h.item))}</span> <span className="num">×{h.quantity}</span></>,h.since?'since '+formatDate(h.since):'',h.item))}</ul>}
   {movementAccess&&!holdings&&ledger.truncated&&<p className="mt-2 text-[12.5px] text-muted">Based on the latest {MOVEMENT_LIMIT} movements; older issues may be missing.</p>}
   {movementAccess&&ledger.truncated&&<p className="mt-2 text-[12.5px] text-muted">Returns and losses below show the latest {MOVEMENT_LIMIT} movements.</p>}
  </SheetSection>
  <SheetSection label="Still outstanding">
   {ledger.awaiting.length===0?empty('No approved items are waiting for handover.'):<ul className="divide-y divide-line">{ledger.awaiting.map(a=>line(<><span className="font-semibold">{itemLabel(item(a.item))}</span> <span className="num">×{a.quantity}</span></>,<a href={href('requests',{status:'approved',id:a.request})} className="inline-flex min-h-9 items-center gap-1 font-bold text-ink underline-offset-4 hover:underline">{shortId('R',a.request)}<Icon name="right" className="size-3"/></a>,a.request+a.item))}</ul>}
  </SheetSection>
  <SheetSection label="Requests">
   {ledger.requests.length===0?empty('No requests linked to this employee yet. Requests link here once approved.'):<ul className="divide-y divide-line">{ledger.requests.map(r=><li key={r.id}><a href={href('requests',{status:'all',id:r.id})} className="flex min-h-11 items-center justify-between gap-3 py-1.5 text-[14px] hover:bg-paper/50"><span><span className="font-mono text-[12.5px]">{shortId('R',r.id)}</span> · {formatDate(r.created_at)}</span><StatusBadge value={r.data.status}/></a></li>)}</ul>}
  </SheetSection>
  <SheetSection label="Returns">
   {!movementAccess?noAccess:ledger.returns.length===0?empty('No returns recorded.'):<ul className="divide-y divide-line">{ledger.returns.map(m=>line(<><span className="font-semibold">{itemLabel(item(m.item))}</span> <span className="num">×{m.quantity}</span>{m.details?.condition&&<span className="text-muted"> · {m.details.condition}</span>}</>,<>{formatDate(m.created_at)}{m.details?.reason&&<span className="block">{m.details.reason}</span>}</>,m.id))}</ul>}
  </SheetSection>
  <SheetSection label="Lost or damaged">
   {!movementAccess?noAccess:ledger.lostDamaged.length===0?empty('Nothing recorded as lost or damaged.'):<ul className="divide-y divide-line">{ledger.lostDamaged.map(m=>line(<><span className="font-semibold">{itemLabel(item(m.item))}</span> <span className="num">×{m.quantity}</span><span className="text-muted"> · {verbs[m.kind]}</span></>,<>{formatDate(m.created_at)}{m.details?.condition&&<span className="block">“{m.details.condition}”</span>}</>,m.id))}</ul>}
  </SheetSection>
  {movementAccess&&ledger.siteAssignments.length>0&&<SheetSection label="Site assignments">
   <ul className="divide-y divide-line">{ledger.siteAssignments.map(m=>line(<><span className="font-semibold">{itemLabel(item(m.item))}</span> <span className="num">×{m.quantity}</span></>,<>{label(m.destination)} · {formatDate(m.created_at)}</>,m.id))}</ul>
  </SheetSection>}
 </Sheet>
}
