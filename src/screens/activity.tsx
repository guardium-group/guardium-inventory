import {Fragment,useCallback,useEffect,useRef,useState} from 'react'
import {useWorkspace} from '../app/workspace-data'
import {can} from '../app/nav'
import {navigate,replaceParams} from '../app/router'
import {buttonClass,cn} from '../ui'
import {Icon,type IconName} from '../components/icons'
import {Sheet,SheetSection} from '../components/ui/sheet'
import {Alert,Avatar,EmptyState,FilterSelect,KeyValue,PageHeader,Panel,SearchInput,SkeletonRows} from '../components/ui/kit'
import {actionLabel,fieldLabel,type Change} from '../lib/activity'
import {formatDate,formatDateTime,formatTime} from '../lib/inventory'

type Actor={id:string;name:string|null;email?:string}|{kind:'public'|'system'}
type Entry={id:string;at:string;actor:Actor;action:string;record:{id:string;kind:string|null;label:string}|null;details:unknown;hold:boolean;removableFrom:string}
type Page={entries:Entry[];next:string|null}
type Account={id:string;name?:string|null;email:string}

const zone='America/Edmonton'
const types=[['records','Records'],['stock','Stock'],['requests','Requests'],['orders','Orders'],['access','Staff access'],['exports','Exports'],['retention','Retention'],['labels','Labels'],['notifications','Notifications'],['checks','Site checks']]
const dayKey=(iso:string)=>new Date(iso).toLocaleDateString('en-CA',{timeZone:zone})
const actionIcon=(a:string):IconName=>a.startsWith('stock.')?'swap':a.startsWith('request.')?'inbox':a.startsWith('staff.')||a.startsWith('notifications.')?'user':a.startsWith('export.')||a.startsWith('import.')?'file':a.startsWith('retention.')?'clock':'edit'
/** A local day (YYYY-MM-DD) to ISO at local midnight, plus `plus` days. */
const localMidnight=(day:string,plus=0)=>{const [y,m,d]=day.split('-').map(Number);return new Date(y,m-1,d+plus).toISOString()}
const isChange=(v:unknown):v is Change=>!!v&&typeof v==='object'&&typeof (v as Change).field==='string'
const changesOf=(details:unknown):Change[]|null=>{const c=(details as {changes?:unknown}|null)?.changes;return Array.isArray(c)?c.filter(isChange):null}

export function Activity({params}:{params:URLSearchParams}){
 const {staff,rows,api,notify}=useWorkspace()
 const person=params.get('person')||'',type=params.get('type')||'',from=params.get('from')||'',to=params.get('to')||'',q=params.get('q')||'',record=params.get('record')||''
 const set=(next:Record<string,string|undefined|null>)=>replaceParams('activity',{person,type,from,to,q,record,...next})
 const [text,setText]=useState(q),[entries,setEntries]=useState<Entry[]>([]),[next,setNext]=useState<string|null>(null)
 const [state,setState]=useState<'loading'|'ready'|'error'>('loading'),[more,setMore]=useState<'idle'|'loading'|'error'>('idle')
 const [accounts,setAccounts]=useState<Account[]>([]),[openId,setOpenId]=useState<string|null>(null),[holding,setHolding]=useState(false)
 const serial=useRef(0)
 const open=entries.find(e=>e.id===openId)

 useEffect(()=>{setText(q)},[q])
 useEffect(()=>{if(text===q)return;const t=setTimeout(()=>set({q:text.trim()||undefined}),300);return()=>clearTimeout(t)})
 useEffect(()=>{
  if(!staff.superadmin)return
  let live=true
  // A 403 (or any failure) just leaves the staff options out.
  api<Account[]>('accounts').then(a=>{if(live&&Array.isArray(a))setAccounts(a)}).catch(()=>undefined)
  return()=>{live=false}
 },[api,staff.superadmin])

 const query=useCallback((before?:string)=>{
  const p=new URLSearchParams()
  if(person)p.set('person',person)
  if(type)p.set('type',type)
  if(record)p.set('record',record)
  if(q.trim())p.set('q',q.trim())
  if(/^\d{4}-\d{2}-\d{2}$/.test(from))p.set('from',localMidnight(from))
  if(/^\d{4}-\d{2}-\d{2}$/.test(to))p.set('to',localMidnight(to,1))
  if(before)p.set('before',before)
  return 'activity'+(p.toString()?'?'+p:'')
 },[person,type,record,q,from,to])
 const load=useCallback(()=>{
  const n=++serial.current
  setState('loading');setMore('idle');setOpenId(null)
  api<Page>(query()).then(r=>{if(n!==serial.current)return;setEntries(r.entries);setNext(r.next);setState('ready')}).catch(()=>{if(n!==serial.current)return;setState('error')})
 },[api,query])
 useEffect(load,[load])
 function loadMore(){
  if(!next)return
  const n=serial.current;setMore('loading')
  api<Page>(query(next)).then(r=>{if(n!==serial.current)return;setEntries(e=>[...e,...r.entries.filter(x=>!e.some(y=>y.id===x.id))]);setNext(r.next);setMore('idle')}).catch(()=>{if(n===serial.current)setMore('error')})
 }

 const name=(a:Actor)=>'kind' in a?(a.kind==='public'?'Public form':'System'):a.name||a.email||'Staff member'
 const label=(id:unknown)=>{const r=typeof id==='string'?rows.find(x=>x.id===id):undefined;return r?String(r.data.name||r.data.tag||'Record'):'Removed record'}
 const people=[{value:'',label:'All people'},...accounts.map(a=>({value:a.id,label:a.name||a.email})),{value:'public',label:'Public form'},{value:'system',label:'System'}]
 if(person&&!people.some(o=>o.value===person))people.splice(1,0,{value:person,label:'Selected person'})
 const filtered=!!(person||type||from||to||q||record)
 const days:{key:string;entries:Entry[]}[]=[]
 for(const e of entries){const k=dayKey(e.at),last=days.at(-1);if(last?.key===k)last.entries.push(e);else days.push({key:k,entries:[e]})}
 const today=dayKey(new Date().toISOString()),yesterday=dayKey(new Date(Date.now()-864e5).toISOString())
 const dayTitle=(k:string,iso:string)=>(k===today?'Today · ':k===yesterday?'Yesterday · ':'')+formatDate(iso)

 const value=(v:unknown):string=>{
  if(v===null||v===undefined||v==='')return '—'
  if(typeof v==='string')return v
  if(typeof v==='number'||typeof v==='boolean')return String(v)
  if(Array.isArray(v)&&v.every(x=>x&&typeof x==='object'&&'item' in x&&'quantity' in x))return v.map(l=>label((l as {item:unknown}).item)+' ×'+(l as {quantity:unknown}).quantity).join(', ')||'—'
  return JSON.stringify(v)
 }
 const list=(v:unknown[])=>v.map(value).join(', ')
 const changeText=(c:Change)=>{
  const f=fieldLabel(c.field)
  if(c.added||c.removed){const parts=[c.added?.length?'+'+list(c.added):'',c.removed?.length?'−'+list(c.removed):''].filter(Boolean);return f+': '+parts.join(' ')}
  if('before' in c||'after' in c)return f+': '+value(c.before)+' → '+value(c.after)
  return f+' changed'
 }
 /** One line for the table and phone list. */
 const summary=(e:Entry):string=>{
  const d=e.details as Record<string,unknown>|null
  if(!d||typeof d!=='object')return 'No detail recorded'
  const c=changesOf(d)
  if(c)return c.length?c.map(changeText).join(' · '):'No changes'
  if(e.action.startsWith('stock.')&&d.quantity!==undefined)return '×'+d.quantity+' · '+(d.location?label(d.location):'')+(d.destination?' → '+label(d.destination):'')
  const bits=Object.entries(d).filter(([,v])=>['string','number','boolean'].includes(typeof v)).slice(0,4).map(([k,v])=>fieldLabel(k)+': '+v)
  return bits.join(' · ')||'No detail recorded'
 }
 async function toggleHold(e:Entry){
  setHolding(true)
  try{await api('retention/hold',{kind:'audit',id:e.id,hold:!e.hold});setEntries(list=>list.map(x=>x.id===e.id?{...x,hold:!e.hold}:x));notify('success',e.hold?'Hold released.':'Entry held from deletion.')}
  catch(err){notify('error',err instanceof Error?err.message:'Couldn’t change the hold.')}
  finally{setHolding(false)}
 }
 const retention=can(staff,'retention')&&can(staff,'admin')
 const chipLabel=record?(entries[0]?.record?.label||'one record'):''

 const filters=<div className="flex flex-col gap-2 border-b border-line p-3 lg:flex-row lg:flex-wrap lg:items-center">
  <SearchInput className="min-w-0 flex-1 lg:max-w-[300px]" label="Search activity" placeholder="Search person or record" value={text} onChange={setText}/>
  <div className="grid grid-cols-2 gap-2 lg:flex">
   <FilterSelect label="Person" value={person} onChange={v=>set({person:v||undefined})} options={people}/>
   <FilterSelect label="Kind of change" value={type} onChange={v=>set({type:v||undefined})} options={[{value:'',label:'All changes'},...types.map(([value,label])=>({value,label}))]}/>
  </div>
  <div className="grid gap-2 sm:grid-cols-2 lg:flex">
   <label className="flex min-w-0 items-center gap-2 text-[13px] font-semibold text-muted"><span className="shrink-0">From</span><input type="date" value={from} max={to||undefined} onChange={e=>set({from:e.target.value||undefined})} className="h-10 min-w-0 flex-1 rounded-full border border-line-strong bg-white px-3 text-[13.5px] text-ink max-md:h-11"/></label>
   <label className="flex min-w-0 items-center gap-2 text-[13px] font-semibold text-muted"><span className="shrink-0">To</span><input type="date" value={to} min={from||undefined} onChange={e=>set({to:e.target.value||undefined})} className="h-10 min-w-0 flex-1 rounded-full border border-line-strong bg-white px-3 text-[13.5px] text-ink max-md:h-11"/></label>
  </div>
  {filtered&&<button type="button" className={buttonClass('ghost','sm')} onClick={()=>replaceParams('activity',{})}>Clear filters</button>}
 </div>

 return <>
  <PageHeader title="Activity" description="Every change in the app: who made it, when, and what changed."/>
  <Panel>
   {filters}
   {record&&<div className="border-b border-line px-3 py-2"><span className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-paper px-3 text-[13px] font-semibold ring-1 ring-inset ring-line-strong">Filtered to {chipLabel}<button type="button" aria-label="Remove record filter" onClick={()=>set({record:undefined})} className="-mr-1.5 inline-flex size-7 items-center justify-center rounded-full hover:bg-ink/5"><Icon name="x" className="size-3.5"/></button></span></div>}
   {state==='loading'?<SkeletonRows/>
   :state==='error'?<div className="p-4"><Alert tone="error" live title="Couldn’t load activity." action={<button type="button" className={buttonClass('outline','sm')} onClick={load}><Icon name="refresh"/>Retry</button>}>Check your connection and try again.</Alert></div>
   :entries.length===0?<EmptyState icon="clock" title={filtered?'No activity matches these filters':'No activity yet'}>{filtered?'Try a wider date range or fewer filters.':'Changes made in the app appear here, newest first.'}</EmptyState>
   :<>
    <table className="hidden w-full md:table">
     <thead><tr className="border-b border-line bg-paper/70 text-left text-[12px] font-semibold text-muted"><th className="h-10 w-[110px] px-4">When</th><th className="px-3">Person</th><th className="px-3">Action</th><th className="px-3">Record</th><th className="px-3">What changed</th></tr></thead>
     <tbody>{days.map(d=><Fragment key={d.key}>
      <tr className="border-b border-line bg-paper/40"><th colSpan={5} scope="colgroup" className="px-4 py-1.5 text-left text-[12px] font-bold text-muted">{dayTitle(d.key,d.entries[0].at)}</th></tr>
      {d.entries.map(e=><tr key={e.id} onClick={()=>setOpenId(e.id)} className={cn('cursor-pointer border-b border-line align-top last:border-0 hover:bg-paper/50',e.id===openId&&'bg-paper/70')}>
       <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[12.5px] text-muted">{formatTime(e.at)}</td>
       <td className={cn('px-3 py-2.5 text-[14px]','kind' in e.actor&&'text-muted')}>{name(e.actor)}</td>
       <td className="px-3 py-2.5 text-[14px]"><button type="button" onClick={ev=>{ev.stopPropagation();setOpenId(e.id)}} className="text-left font-semibold underline-offset-4 hover:underline">{actionLabel(e.action,e.details)}</button>{e.hold&&<span className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-950">Held</span>}</td>
       <td className="px-3 py-2.5 text-[14px]">{e.record?.label||'—'}</td>
       <td className="max-w-[340px] px-3 py-2.5 text-[13.5px] text-muted">{summary(e)}</td>
      </tr>)}
     </Fragment>)}</tbody>
    </table>
    <div className="md:hidden">{days.map(d=><section key={d.key} aria-label={dayTitle(d.key,d.entries[0].at)}>
     <h3 className="eyebrow border-b border-line bg-paper/40 px-4 py-1.5 text-muted">{dayTitle(d.key,d.entries[0].at)}</h3>
     <ul className="divide-y divide-line border-b border-line last:border-0">{d.entries.map(e=><li key={e.id}><button type="button" onClick={()=>setOpenId(e.id)} className="flex min-h-[64px] w-full items-center gap-3 px-4 py-2.5 text-left active:bg-paper">
      <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-paper text-ink"><Icon name={actionIcon(e.action)} className="size-4"/></span>
      <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-semibold">{'kind' in e.actor?actionLabel(e.action,e.details):<>{name(e.actor)} <span className="font-normal">{actionLabel(e.action,e.details).replace(/^./,c=>c.toLowerCase())}</span></>}</span><span className="block truncate text-[12.5px] text-muted">{['kind' in e.actor?name(e.actor):'',e.record?.label,summary(e)].filter(Boolean).join(' · ')}</span></span>
      <span className="shrink-0 whitespace-nowrap font-mono text-[12px] text-muted">{formatTime(e.at)}</span>
     </button></li>)}</ul>
    </section>)}</div>
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2.5 text-[13px] text-muted">
     <span>Showing {entries.length}{next?'+':''} {entries.length===1?'entry':'entries'}</span>
     {more==='error'&&<span role="alert" className="text-red-800">Couldn’t load more.</span>}
     {next&&<button type="button" disabled={more==='loading'} className={buttonClass('outline','sm','max-md:min-h-11')} onClick={loadMore}>{more==='loading'?'Loading…':more==='error'?'Try again':'Load more'}</button>}
    </div>
   </>}
  </Panel>
  {open&&<EntrySheet entry={open} name={name} summaryChanges={changesOf(open.details)} changeText={changeText} fallback={summary(open)} canHold={retention} holding={holding} onHold={()=>void toggleHold(open)} onClose={()=>setOpenId(null)}/>}
 </>
}

function EntrySheet({entry:e,name,summaryChanges,changeText,fallback,canHold,holding,onHold,onClose}:{entry:Entry;name:(a:Actor)=>string;summaryChanges:Change[]|null;changeText:(c:Change)=>string;fallback:string;canHold:boolean;holding:boolean;onHold:()=>void;onClose:()=>void}){
 const who=name(e.actor),action=actionLabel(e.action,e.details)
 const detailed=e.details!==null&&e.details!==undefined
 return <Sheet open onOpenChange={o=>{if(!o)onClose()}} label={'Activity entry '+e.id} title={e.record?.label||action} chip={<><Icon name="clock" className="size-3.5"/>{action}</>}
  subtitle={<span className="flex items-center gap-2"><Avatar name={who} className="size-5 text-[9px]"/>{who} · {formatDateTime(e.at)}</span>}
  footer={<>{canHold?<button type="button" disabled={holding} className={buttonClass('outline')} onClick={onHold}>{e.hold?'Release hold':'Hold entry'}</button>:<span/>}
   {e.record?.kind==='item'?<button type="button" className={buttonClass('primary')} onClick={()=>navigate('catalogue',{id:e.record!.id})}>Open record</button>:<button type="button" className={buttonClass('ghost')} onClick={onClose}>Close</button>}</>}>
  <SheetSection label="What changed">
   {!detailed?<p className="text-[14px] text-muted">No detail recorded</p>
   :summaryChanges?(summaryChanges.length===0?<p className="text-[14px] text-muted">No changes</p>:<ul className="divide-y divide-line">{summaryChanges.map((c,i)=><li key={i} className="py-1.5 text-[14px]">{'before' in c||'after' in c||c.added||c.removed?changeText(c):<>{fieldLabel(c.field)} changed <span className="text-muted">(value hidden)</span></>}</li>)}</ul>)
   :<p className="text-[14px]">{fallback}</p>}
  </SheetSection>
  <SheetSection label="Entry">
   <KeyValue rows={[['Record',e.record?.label||'—'],['Person',who],['Time',formatDateTime(e.at)],['Reference',<span className="font-mono text-[13px]">Entry #{e.id}</span>],['Removal','Can be removed from '+new Date(e.removableFrom).toLocaleDateString('en-CA',{timeZone:zone,day:'numeric',month:'short',year:'numeric'})],...(e.hold?[['Hold','Held from deletion'] as [string,string]]:[])]}/>
  </SheetSection>
 </Sheet>
}
