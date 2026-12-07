import {useEffect,useMemo,useState} from 'react'
import type {RecordRow} from '../api'
import {useWorkspace} from '../app/workspace-data'
import {can} from '../app/nav'
import {href} from '../app/router'
import {local} from '../offline'
import {cn} from '../ui'
import {Icon,type IconName} from '../components/icons'
import {StatusBadge} from '../components/ui/badge'
import {EmptyState,PageHeader,Panel,Segmented,SkeletonRows} from '../components/ui/kit'
import {availableNow,daysSince,isLowStock,relativeTime,requestProgress,shortId} from '../lib/inventory'

type QueueItem={id:string;group:'requests'|'stock'|'sites'|'records';status:string;statusLabel?:string;title:string;detail:string;action:string;href:string;order:number}
type Metric={id:string;icon:IconName;label:string;value:number;detail:string;href:string}

export const itemLabel=(r?:RecordRow)=>r?[r.data.name,r.data.size&&r.data.size!=='One size'?r.data.size:r.data.size==='One size'?'OS':''].filter(Boolean).join(' · '):'Unavailable item'

export function Overview(){
 const {staff,rows,stock,movements,status,stockAccess,api}=useWorkspace()
 const requestAccess=can(staff,'approve','issue'),checkAccess=can(staff,'check','sites')
 const [filter,setFilter]=useState<'all'|'requests'|'stock'|'sites'>('all')
 const [unsynced,setUnsynced]=useState<{checked:string}[]>([]),[expiring,setExpiring]=useState(0)
 useEffect(()=>{if(checkAccess)void local<{checked:string}[]>('checks:'+staff.id).then(q=>setUnsynced(q||[])).catch(()=>undefined)},[checkAccess,staff.id])
 useEffect(()=>{if(can(staff,'retention')&&navigator.onLine)void api<unknown[]>('expiry').then(x=>setExpiring(x.length)).catch(()=>undefined)},[api,staff])
 const byId=useMemo(()=>new Map(rows.map(r=>[r.id,r])),[rows])
 const data=useMemo(()=>{
  const requests=rows.filter(r=>r.kind==='request'),items=rows.filter(r=>r.kind==='item')
  const pending=requests.filter(r=>r.data.status==='pending').sort((a,b)=>a.created_at.localeCompare(b.created_at))
  const awaiting=requests.filter(r=>['approved','partial'].includes(r.data.status)).sort((a,b)=>a.created_at.localeCompare(b.created_at))
  const levels=items.map(i=>({item:i,...availableNow(i.id,stock,rows)}))
  const low=levels.filter(l=>isLowStock(l.item,l.available)).sort((a,b)=>a.available-b.available)
  const inspection=levels.filter(l=>l.inspection>0).sort((a,b)=>b.inspection-a.inspection)
  const exceptions=rows.filter(r=>r.kind==='check'&&r.data.lines?.some((l:any)=>l.status!=='present')).sort((a,b)=>String(b.data.checked).localeCompare(String(a.data.checked)))
  return {pending,awaiting,low,inspection,exceptions,inspectionUnits:stock.reduce((n,s)=>n+s.inspection,0)}
 },[rows,stock])
 const metrics:Metric[]=[]
 if(requestAccess)metrics.push(
  {id:'pending',icon:'clock',label:'Pending requests',value:data.pending.length,detail:data.pending.length?'oldest '+daysSince(data.pending[0].created_at)+' day'+(daysSince(data.pending[0].created_at)===1?'':'s'):'none waiting',href:href('requests',{status:'pending'})},
  {id:'awaiting',icon:'swap',label:'Requests awaiting issue',value:data.awaiting.length,detail:data.awaiting.filter(r=>r.data.status==='partial').length+' partly issued',href:href('requests',{status:'approved'})})
 if(stockAccess)metrics.push(
  {id:'low',icon:'trend',label:'Low-stock SKUs',value:data.low.length,detail:data.low.filter(l=>l.available<=0).length+' out of stock',href:href('catalogue',{stock:'low'})},
  {id:'inspection',icon:'undo',label:'Returns awaiting inspection',value:data.inspectionUnits,detail:'across '+data.inspection.length+' SKUs',href:href('catalogue',{stock:'inspection'})})
 if(!requestAccess&&!stockAccess&&checkAccess){
  const sites=rows.filter(r=>r.kind==='site')
  metrics.push(
   {id:'sites',icon:'pin',label:'Assigned sites',value:sites.length,detail:'checklists ready offline',href:href('sites')},
   {id:'unsynced',icon:'refresh',label:'Checks awaiting sync',value:unsynced.length,detail:unsynced.length?'saved on this device':'all synced',href:href('sites')},
   {id:'exceptions',icon:'alert',label:'Site exceptions',value:data.exceptions.length,detail:'missing or damaged items',href:href('sites')})
 }
 const queue:QueueItem[]=[]
 if(requestAccess){
  data.pending.forEach((r,i)=>queue.push({id:r.id,group:'requests',status:'pending',title:r.data.name,detail:`${r.data.lines.length} item${r.data.lines.length===1?'':'s'} · waiting ${daysSince(r.created_at)} day${daysSince(r.created_at)===1?'':'s'}`,action:can(staff,'approve')?'Review':'Open',href:href('requests',{status:'pending',id:r.id}),order:i}))
  data.awaiting.forEach((r,i)=>{const p=requestProgress(r);queue.push({id:r.id,group:'requests',status:r.data.status,title:r.data.name,detail:`${p.issued} of ${p.requested} issued`,action:can(staff,'issue')?'Handover':'Open',href:href('requests',{status:'approved',id:r.id}),order:100+i})})
 }
 if(stockAccess){
  data.low.slice(0,6).forEach((l,i)=>queue.push({id:'low'+l.item.id,group:'stock',status:l.available<=0?'out':'low',title:itemLabel(l.item),detail:`${l.available} left · threshold ${l.item.data.threshold}`,action:'View',href:href('catalogue',{stock:'low',id:l.item.id}),order:200+i}))
  data.inspection.slice(0,4).forEach((l,i)=>queue.push({id:'insp'+l.item.id,group:'stock',status:'inspection',title:itemLabel(l.item),detail:`${l.inspection} returned, awaiting inspection`,action:'Inspect',href:href('catalogue',{stock:'inspection',id:l.item.id}),order:300+i}))
 }
 if(checkAccess){
  if(unsynced.length)queue.push({id:'unsynced',group:'sites',status:'pending',statusLabel:'Unsynced',title:`${unsynced.length} site check${unsynced.length===1?'':'s'} on this device`,detail:'Sync when you’re back online',action:'Open',href:href('sites'),order:-1})
  data.exceptions.slice(0,4).forEach((r,i)=>queue.push({id:r.id,group:'sites',status:'out',statusLabel:'Exception',title:(byId.get(r.data.site)?.data.name||'Site')+' site check',detail:r.data.lines.filter((l:any)=>l.status!=='present').length+' items missing or damaged · '+relativeTime(r.data.checked)+' ago',action:'Open',href:href('sites'),order:400+i}))
 }
 if(expiring)queue.push({id:'expiry',group:'records',status:'pending',statusLabel:'Retention',title:`${expiring} records due for deletion within 30 days`,detail:'Review holds before they expire',action:'Review',href:href('reports'),order:500})
 queue.sort((a,b)=>a.order-b.order)
 const shown=queue.filter(q=>filter==='all'||q.group===filter)
 const groups=(['requests','stock','sites'] as const).filter(g=>queue.some(q=>q.group===g))
 const activity=useMemo(()=>{
  const label=(id:string|null)=>id?(byId.get(id)?.kind==='item'?itemLabel(byId.get(id)):byId.get(id)?.data.name)||'':''
  const icons:Record<string,IconName>={issue:'package',return:'undo',receive:'truck',transfer:'swap',lost:'alert',damaged:'alert',clear:'check',discard:'x',consume:'package',increase:'plus',decrease:'trend'}
  const verbs:Record<string,string>={issue:'Issued',return:'Returned',receive:'Received',transfer:'Transferred',lost:'Lost',damaged:'Damaged',clear:'Cleared',discard:'Discarded',consume:'Consumed',increase:'Count increased',decrease:'Count decreased'}
  const fromMovements=movements.slice(0,12).map(m=>({id:m.id,icon:icons[m.kind]||'swap',title:`${verbs[m.kind]||m.kind} ${m.quantity}× ${label(m.item)}`,detail:[m.employee?label(m.employee):'',m.destination?label(m.location)+' → '+label(m.destination):label(m.location)].filter(Boolean).join(' · '),at:m.created_at}))
  const fromRequests=rows.filter(r=>r.kind==='request').map(r=>({id:r.id,icon:'inbox' as IconName,title:r.data.status==='pending'?'New request':'Request '+(r.data.status==='partial'?'partly issued':r.data.status),detail:r.data.name+' · '+shortId('R',r.id),at:r.updated_at||r.created_at}))
  return [...fromMovements,...fromRequests].sort((a,b)=>b.at.localeCompare(a.at)).slice(0,8)
 },[movements,rows,byId])
 const today=new Date().toLocaleDateString('en-CA',{timeZone:'America/Edmonton',weekday:'long',day:'numeric',month:'long'})
 return <>
  <PageHeader title="Overview" description={<>What needs attention · {today} · Edmonton time</>}/>
  {metrics.length>0&&<div className={cn('mb-5 grid overflow-hidden rounded-xl border border-line bg-white',metrics.length===3?'grid-cols-1 sm:grid-cols-3':metrics.length===4?'grid-cols-2 xl:grid-cols-4':'grid-cols-2')}>
   {metrics.map((m,i)=><a key={m.id} href={m.href} className={cn('group flex min-h-[112px] flex-col p-4 hover:bg-paper/60 focus-visible:-outline-offset-2 sm:p-5','border-line',metrics.length===3?'max-sm:border-t sm:border-l max-sm:first:border-t-0 sm:first:border-l-0':cn(i%2===1&&'border-l',i>1&&'max-xl:border-t',i>0&&'xl:border-l'))}>
    <span className="flex items-start gap-2 text-[13px] font-semibold text-muted"><Icon name={m.icon} className="mt-0.5 size-4"/>{m.label}</span>
    <span className="mt-2 font-display text-[32px] font-extrabold leading-none tracking-[-0.03em] num sm:text-[36px]">{status==='loading'?'–':m.value}</span>
    <span className="mt-auto flex items-center justify-between gap-2 pt-3 text-[12.5px] text-muted"><span>{m.detail}</span><span className="inline-flex items-center gap-1 font-bold text-ink max-sm:sr-only">Open<Icon name="right" className="size-3.5 transition-transform group-hover:translate-x-0.5"/></span></span>
   </a>)}
  </div>}
  <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
   <Panel title="Work queue" count={queue.length} id="queue-h" actions={groups.length>1?<Segmented label="Filter work queue" value={filter} onChange={setFilter} options={[{value:'all',label:'All'},...groups.map(g=>({value:g,label:g[0].toUpperCase()+g.slice(1)}))]}/>:undefined}>
    {status==='loading'?<SkeletonRows/>:shown.length===0?<EmptyState title="You’re all caught up">Nothing needs a decision right now.</EmptyState>:
    <ul className="divide-y divide-line">{shown.map(q=><li key={q.id}><a href={q.href} className="flex min-h-[60px] items-center gap-3 px-4 py-2.5 hover:bg-paper/60">
     <span className="hidden w-[116px] shrink-0 sm:block"><StatusBadge value={q.status} label={q.statusLabel}/></span>
     <span className="min-w-0 flex-1"><span className="block truncate text-[14.5px] font-semibold">{q.title}</span><span className="mt-0.5 flex items-center gap-2 text-[12.5px] text-muted"><span className="sm:hidden"><StatusBadge value={q.status} label={q.statusLabel}/></span><span className="truncate">{q.detail}</span></span></span>
     <span className="inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-[13px] font-semibold ring-1 ring-inset ring-line-strong max-sm:sr-only">{q.action}<Icon name="right" className="size-3.5"/></span>
     <Icon name="right" className="size-4 text-muted sm:hidden"/>
    </a></li>)}</ul>}
   </Panel>
   {(requestAccess||stockAccess)&&<Panel title="Recent activity" id="activity-h" actions={can(staff,'inventory','issue','purchasing')?<a href={href('movements')} className="inline-flex min-h-9 items-center text-[13px] font-bold underline-offset-4 hover:underline">Movements</a>:undefined}>
    {status==='loading'?<SkeletonRows rows={4}/>:activity.length===0?<EmptyState icon="clock" title="No activity yet"/>:
    <ol className="px-4 py-2">{activity.map(a=><li key={a.id+a.at} className="flex gap-3 py-2">
     <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-line bg-paper text-muted"><Icon name={a.icon} className="size-3.5"/></span>
     <span className="min-w-0 flex-1"><span className="block text-[13.5px] font-semibold">{a.title}</span><span className="block truncate text-[12.5px] text-muted">{a.detail}</span></span>
     <span className="shrink-0 text-[12px] text-muted num">{relativeTime(a.at)}</span>
    </li>)}</ol>}
   </Panel>}
  </div>
 </>
}
