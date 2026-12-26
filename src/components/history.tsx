import {useEffect,useState} from 'react'
import {useWorkspace} from '../app/workspace-data'
import {can} from '../app/nav'
import {href} from '../app/router'
import {SheetSection} from './ui/sheet'
import {actionLabel,countLine,describeDetails,mergeHistory,movementLine,receivedLine,recordMovements} from '../lib/activity'
import {itemLabel} from './link-barcode'
import {formatDate,relativeTime} from '../lib/inventory'

type Entry={id:string;at:string;actor:{id:string;name:string|null;email?:string}|{kind:string};action:string;details:unknown}
const who=(a:Entry['actor'])=>'name' in a&&a.name?a.name:'a staff member'

/** Newest changes to one record: stock movements plus, for inventory staff, edits to the record itself. */
export function History({recordId,kind}:{recordId:string;kind:'item'|'location'|'asset'}){
 const {staff,api,rows,movements,online,movementAccess}=useWorkspace()
 const [entries,setEntries]=useState<Entry[]>([]),showChanges=can(staff,'inventory')&&online
 useEffect(()=>{
  setEntries([])
  if(!showChanges)return
  let live=true
  api<{entries:Entry[]}>('activity?record='+encodeURIComponent(recordId)+'&type=records&limit=5').then(r=>{if(live&&Array.isArray(r?.entries))setEntries(r.entries)}).catch(()=>undefined)
  return()=>{live=false}
 },[api,recordId,showChanges])
 const mine=movementAccess?recordMovements(kind,recordId,movements):[]
 const lines=mergeHistory(mine,entries,5)
 // A movement posted from a list (a count or a delivery). A location's History already knows the place, so it names the item; elsewhere it names the location.
 const listText=(m:{item:string;location:string;kind:string;quantity:number;details:Record<string,any>|null}):string|null=>{
  if(!m.details?.list)return null
  const it=rows.find(r=>r.id===m.item),loc=rows.find(r=>r.id===m.location),place=loc?(loc.data.code||loc.data.name):'a location',what=it?itemLabel(it):'an item'
  if(m.kind==='receive')return receivedLine(m.quantity,m.details,kind==='location'?what:'into '+place)
  const line=countLine(m.details,kind==='location'?what:'in '+place)
  return line&&line+(m.details.reason?' · '+m.details.reason:'')
 }
 if(!movementAccess&&!can(staff,'inventory'))return null
 return <SheetSection label="History" aside={can(staff,'admin')?<a className="text-[13px] font-bold underline-offset-4 hover:underline" href={href('activity',{record:recordId})}>View all</a>:undefined}>
  {lines.length===0?<p className="text-[14px] text-muted">No history yet.</p>:<ul className="divide-y divide-line">{lines.map(l=>{
   const text=l.kind==='movement'
    ?<>{listText(l.movement)??movementLine(l.movement.kind,l.movement.quantity,l.movement.employee?rows.find(r=>r.id===l.movement.employee)?.data.name:null)} · by {l.movement.actor_name||'a staff member'}</>
    :<>{actionLabel(l.entry.action,l.entry.details)}{describeDetails(l.entry.details)[0]?' · '+describeDetails(l.entry.details)[0]:''} · by {who(l.entry.actor)}</>
   return <li key={l.key} className="flex min-h-10 items-center justify-between gap-3 py-1 text-[13.5px]"><span className="min-w-0">{text}</span><span className="shrink-0 text-muted" title={formatDate(l.at)}>{relativeTime(l.at)}</span></li>
  })}</ul>}
 </SheetSection>
}
