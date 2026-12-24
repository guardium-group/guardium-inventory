import {shortId} from './inventory'
// What changed in a record or staff account, for the activity log. Values only for stock records (spec §3.3).
export type Change={field:string;before?:unknown;after?:unknown;added?:unknown[];removed?:unknown[]}
export type Access={active:boolean;permissions:string[];sites:string[];name:string|null}

const canon=(v:unknown):string|undefined=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x)
const plain=(v:unknown)=>Array.isArray(v)&&v.every(x=>x===null||['string','number','boolean'].includes(typeof x))
const diff=(b:unknown[],a:unknown[])=>({added:a.filter(x=>!b.includes(x)),removed:b.filter(x=>!a.includes(x))})

export function describeChange(kind:string,before:Record<string,unknown>|null,after:Record<string,unknown>):Change[]{
 const old=before??{},fields=[...Object.keys(after),...Object.keys(old).filter(k=>!(k in after))]
 const shows=(f:string)=>['item','location','manufacturer','reason','asset'].includes(kind)||(kind==='order'&&(f==='lines'||f==='status'))
 return fields.filter(f=>f!=='gps'&&canon(old[f])!==canon(after[f])).map((field):Change=>{
  if(!shows(field))return {field}
  const b=old[field],a=after[field]
  if((plain(b)||b===undefined)&&(plain(a)||a===undefined)&&(b!==undefined||a!==undefined)&&(Array.isArray(b)||Array.isArray(a)))return {field,...diff((b as unknown[]|undefined)??[],(a as unknown[]|undefined)??[])}
  return {field,...(b!==undefined&&{before:b}),...(a!==undefined&&{after:a})}
 }).filter(c=>!(c.added&&!c.added.length&&c.removed&&!c.removed.length))
}

/** The movements that belong in one record's History. Asset ids may be logged in either case. */
export function recordMovements<M extends {item:string;location:string;destination:string|null;details:Record<string,any>|null}>(kind:'item'|'location'|'asset',id:string,movements:M[]):M[]{
 return movements.filter(m=>kind==='item'?m.item===id:kind==='location'?m.location===id||m.destination===id:String(m.details?.asset??'').toLowerCase()===id.toLowerCase())
}

export function describeAccess(before:Access|null,after:Access):Change[]{
 const out:Change[]=[]
 if(before?.active!==after.active)out.push({field:'active',...(before&&{before:before.active}),after:after.active})
 for(const field of ['permissions','sites'] as const){
  const d=diff(before?.[field]??[],after[field])
  if(d.added.length||d.removed.length)out.push({field,...d})
 }
 if((before?.name??null)!==after.name)out.push({field:'name'})
 return out
}

// How an entry names the record it touched. Employees and requests never show their data (spec §3.3).
export function recordLabel(kind:string|null,id:string,data:Record<string,unknown>|null):string{
 const d=data??{},text=(v:unknown)=>typeof v==='string'?v:''
 if(kind==='item')return text(d.name)+(text(d.size)?' · '+text(d.size):'')
 if(kind==='location')return text(d.name)+(text(d.code)?' ('+text(d.code)+')':'')
 if(kind==='asset')return text(d.tag)
 if(kind==='request')return shortId('R',id)
 if(kind==='order')return shortId('PO',id)
 if(kind==='employee')return 'Employee '+shortId('E',id)
 if(kind==='manufacturer'||kind==='reason'||kind==='supplier'||kind==='site')return text(d.name)
 if(kind==='terms')return 'Terms of issue'
 if(kind==='check')return 'Site check'
 return 'Removed record'
}

const stockLabels:Record<string,string>={receive:'Received stock',issue:'Issued stock',return:'Returned stock',transfer:'Moved stock',increase:'Increased stock',decrease:'Decreased stock',clear:'Cleared inspection',discard:'Discarded stock',consume:'Used stock',lost:'Marked lost',damaged:'Marked damaged'}
const otherLabels:Record<string,string>={'item.barcode_add':'Linked a barcode','labels.printed':'Printed labels','staff.access':'Changed staff access','staff.temporary_password_reissued':'Reissued a temporary password','staff.initial_password':'Set first password','request.submitted':'Request submitted','request.approved':'Approved a request','request.declined':'Declined a request','order.cancel':'Cancelled an order','site.check':'Recorded a site check','retention.hold':'Held from deletion','retention.release':'Released hold','retention.run':'Retention run','notifications.on':'Turned on notifications','notifications.off':'Turned off notifications','import.employees':'Imported employees','count.post':'Counted stock','receive.post':'Received stock'}
const exportLabels:Record<string,string>={employee:'employees',movement:'movements',audit:'activity',request:'requests',check:'site checks',gps:'locations'}
/** Readable name for an audit action. Unknown actions read as the raw action. */
export function actionLabel(action:string,details:unknown):string{
 if(otherLabels[action])return otherLabels[action]
 const [head,...rest]=action.split('.'),tail=rest.join('.')
 if(head==='stock'&&stockLabels[tail])return stockLabels[tail]
 if(head==='export'&&tail)return 'Exported '+(exportLabels[tail]??tail)
 if(tail==='save'&&/^[a-z_]+$/.test(head)){
  const created=(details as {created?:unknown}|null|undefined)?.created,noun=(/^[aeiou]/.test(head)?'an ':'a ')+head.replace(/_/g,' ')
  return (created===true?'Added ':created===false?'Edited ':'Saved ')+noun
 }
 return action
}
/** "lowStock" → "Low stock" */
export const fieldLabel=(field:string)=>{const t=field.replace(/([a-z0-9])([A-Z])/g,'$1 $2').replace(/_/g,' ').toLowerCase();return t.charAt(0).toUpperCase()+t.slice(1)}

const isChange=(v:unknown):v is Change=>!!v&&typeof v==='object'&&typeof (v as Change).field==='string'
/** The `changes` list of a save/access entry, or null when the entry has none. */
export const changesOf=(details:unknown):Change[]|null=>{const c=(details as {changes?:unknown}|null)?.changes;return Array.isArray(c)?c.filter(isChange):null}
const idPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
/** `label` names a loaded record's id, or gives undefined when it isn't loaded. Order lines then read "Removed record"; other ids stay as they are. */
export function formatValue(v:unknown,label:(id:unknown)=>string|undefined=String):string{
 if(v===null||v===undefined||v==='')return '—'
 if(typeof v==='string')return idPattern.test(v)?label(v)??v:v
 if(typeof v==='number'||typeof v==='boolean')return String(v)
 if(Array.isArray(v)&&v.every(x=>x&&typeof x==='object'&&'item' in x&&'quantity' in x))return v.map(l=>(label((l as {item:unknown}).item)??'Removed record')+' ×'+(l as {quantity:unknown}).quantity).join(', ')||'—'
 return JSON.stringify(v)
}
/** One line per change. A new record lists its hidden fields on a single "With:" line. */
export function describeDetails(details:unknown,label?:(id:unknown)=>string|undefined):string[]{
 const changes=changesOf(details)
 if(!changes)return []
 const created=(details as {created?:unknown}).created===true,list=(v:unknown[])=>v.map(x=>formatValue(x,label)).join(', '),hidden:string[]=[],lines:string[]=[]
 for(const c of changes){
  const f=fieldLabel(c.field)
  if(c.added||c.removed)lines.push(f+': '+[c.added?.length?'+'+list(c.added):'',c.removed?.length?'−'+list(c.removed):''].filter(Boolean).join(' '))
  else if('before' in c||'after' in c)lines.push(f+': '+(created&&!('before' in c)?formatValue(c.after,label):formatValue(c.before,label)+' → '+formatValue(c.after,label)))
  else if(created)hidden.push(f)
  else lines.push(f+' changed')
 }
 return hidden.length?[...lines,'With: '+hidden.join(', ')]:lines
}

const zone='America/Edmonton'
/** The day after a YYYY-MM-DD date. */
export const dayAfter=(date:string)=>{const [y,m,d]=date.split('-').map(Number);return new Date(Date.UTC(y,m-1,d+1)).toISOString().slice(0,10)}
/** Midnight at the start of a YYYY-MM-DD day in Edmonton, as ISO with that date's UTC offset from the runtime's time-zone data (Alberta has kept −06:00 all year since November 2026). */
export function edmontonDayStart(date:string):string{
 const [y,m,d]=date.split('-').map(Number)
 // Local midnight is always on the same side of the 2 a.m. change as UTC midnight of that date.
 const part=new Intl.DateTimeFormat('en-CA',{timeZone:zone,timeZoneName:'longOffset'}).formatToParts(new Date(Date.UTC(y,m-1,d))).find(p=>p.type==='timeZoneName')!.value
 const [,sign,hh,mm='00']=/GMT([+−-])(\d{1,2})(?::(\d{2}))?/.exec(part)??[,'-','6']
 return `${date}T00:00:00${sign==='+'?'+':'-'}${hh.padStart(2,'0')}:${mm}`
}

export type HistoryLine<M,E>={kind:'movement';at:string;key:string;movement:M}|{kind:'change';at:string;key:string;entry:E}
/** Movements and record changes on one list, newest first. */
export function mergeHistory<M extends {id:string;created_at:string},E extends {id:string;at:string}>(movements:M[],entries:E[],limit:number):HistoryLine<M,E>[]{
 const lines:HistoryLine<M,E>[]=[...movements.map((movement):HistoryLine<M,E>=>({kind:'movement',at:movement.created_at,key:'m'+movement.id,movement})),...entries.map((entry):HistoryLine<M,E>=>({kind:'change',at:entry.at,key:'a'+entry.id,entry}))]
 return lines.sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).slice(0,limit)
}

/** "2 increases · 1 decrease · 1 unchanged" for a posted count. Empty when the numbers are missing. */
export function countSummary(details:unknown):string{
 const d=(details&&typeof details==='object'?details:{}) as Record<string,unknown>,{increases:i,decreases:x,unchanged:u}=d
 if(typeof i!=='number'||typeof x!=='number'||typeof u!=='number')return ''
 return [i?`${i} ${i===1?'increase':'increases'}`:'',x?`${x} ${x===1?'decrease':'decreases'}`:'',u?`${u} unchanged`:''].filter(Boolean).join(' · ')||'No changes'
}
/** "Counted in B-02: 10 → 11" for a movement made by a count, or null when it has no before/counted figures. */
export function countLine(details:unknown,target:string):string|null{
 const d=(details&&typeof details==='object'?details:{}) as Record<string,unknown>
 return typeof d.before==='number'&&typeof d.counted==='number'?`Counted ${target}: ${d.before} → ${d.counted}`:null
}
/** "38 units · 2 bins · PS-5531" for a posted delivery. Empty when the numbers are missing. */
export function receiveSummary(details:unknown):string{
 const d=(details&&typeof details==='object'?details:{}) as Record<string,unknown>,{units:u,bins:b,reference:r}=d
 if(typeof u!=='number'||typeof b!=='number')return ''
 return [`${u} ${u===1?'unit':'units'}`,`${b} ${b===1?'bin':'bins'}`,typeof r==='string'?r:''].filter(Boolean).join(' · ')
}
/** "Received 12 into A-03 · PO-7F3A · PS-5531" for a movement posted from a delivery list. `target` is "into <bin>" or the item. */
export function receivedLine(quantity:number,details:unknown,target:string):string{
 const d=(details&&typeof details==='object'?details:{}) as Record<string,unknown>
 return [`Received ${quantity} ${target}`,typeof d.reason==='string'?d.reason:'',typeof d.reference==='string'?d.reference:''].filter(Boolean).join(' · ')
}

/** What happened in a stock movement, in words. Only issues and returns name the employee. */
export function movementLine(kind:string,quantity:number,employee?:string|null):string{
 const n=quantity,who=employee?' '+employee:''
 switch(kind){
  case 'issue':return `Issued ${n}`+(employee?' to'+who:'')
  case 'return':return `Returned ${n}`+(employee?' from'+who:'')
  case 'receive':return `Received ${n}`
  case 'transfer':return `Moved ${n}`
  case 'increase':return `Increased by ${n}`
  case 'decrease':return `Decreased by ${n}`
  case 'clear':return `Cleared ${n} from inspection`
  case 'discard':return `Discarded ${n}`
  case 'consume':return `Used ${n}`
  case 'lost':return `Marked ${n} lost`
  case 'damaged':return `Marked ${n} damaged`
  default:return `${kind} ${n}`
 }
}
