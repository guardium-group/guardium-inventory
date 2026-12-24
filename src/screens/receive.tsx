import {useEffect,useRef,useState,type FormEvent} from 'react'
import type {RecordRow} from '../api'
import {useWorkspace} from '../app/workspace-data'
import {can} from '../app/nav'
import {navigate} from '../app/router'
import {buttonClass,cn,Field,Input} from '../ui'
import {Icon} from '../components/icons'
import {Scanner,type ScanState} from '../components/scanner'
import {Alert,PageHeader,SearchInput} from '../components/ui/kit'
import {StatusBadge} from '../components/ui/badge'
import {LinkPicker,itemLabel} from '../components/link-barcode'
import {CameraNotes,LocationSheet,SaveWarning} from '../components/scan-list'
import {normaliseCode} from '../lib/scan/codes'
import {feedback,primeAudio} from '../lib/scan/feedback'
import {formatDate,resolveCode,shortId} from '../lib/inventory'
import {orderFigures,orderMatches,type OrderData} from '../lib/orders'
import {listKey,readList,saveList,savedAt} from '../lib/scan/list-store'
import {addScan,binLabel,binShort,delivered,fits,groups,overItems,receiveOrder,setBin,setQuantity,startReceive,summary,type Bin,type ReceiveDraft,type ReceiveLine} from '../lib/scan/receive'

const plural=(n:number,one:string,many:string)=>n+' '+(n===1?one:many)
const skuLabel=(item:RecordRow)=>itemLabel(item)+' · '+item.data.sku
/** "Black sweater · L · UNI-SWT-L" → title "Black sweater · L", SKU "UNI-SWT-L". */
const split=(label:string)=>{const cut=label.lastIndexOf(' · ');return cut>0?{title:label.slice(0,cut),sku:label.slice(cut+3)}:{title:label,sku:''}}
const toBin=(r:RecordRow):Bin=>({id:r.id,name:String(r.data.name||'Location'),code:String(r.data.code||'')})
const heading=(d:ReceiveDraft)=>d.order?'Receiving '+[d.order.number,d.order.supplier.name].filter(Boolean).join(' · '):'Receiving a delivery'
const supplierLine=(d:ReceiveDraft)=>d.order?[d.order.supplier.name,d.order.supplier.phone,d.order.supplier.email].filter(Boolean).join(' · '):''
const ASSET=(name:string)=>name+' is tracked as individual assets. Receive it with Record a movement, one at a time.'
const MISSING_CATALOGUE="This phone has no catalogue data yet, so scans can't be matched. Your delivery is saved; carry on when you're back online."
const LOAD_FAILED="Couldn't load the open orders. Check your signal and try again."
function overMessage(d:ReceiveDraft,label:string,n:number){
 const title=split(label).title,po=d.order?.number??''
 return n>0?"That's all "+n+' '+title+' still to come on '+po+'.':'Nothing more of '+title+' is still to come on '+po+'.'
}

/** Receive a delivery: pick the order (or none), scan a bin, scan what goes into it, switch bins as you go. */
export function Receive(){
 const {rows,staff,status,online,refresh,notify}=useWorkspace()
 const key=listKey.receive(staff.id),inventory=can(staff,'inventory'),allowed=can(staff,'inventory','purchasing')
 const [draft,setDraft]=useState<ReceiveDraft|null|undefined>(undefined),draftRef=useRef<ReceiveDraft|null>(null)
 const [readFailed,setReadFailed]=useState(false),[saveFailed,setSaveFailed]=useState(false)
 const [camera,setCamera]=useState<ScanState>('starting'),[typed,setTyped]=useState(''),[notice,setNotice]=useState(''),[error,setError]=useState('')
 const [search,setSearch]=useState(''),[starting,setStarting]=useState(false),startingRef=useRef(false)
 const [choosing,setChoosing]=useState(false),[linking,setLinking]=useState<string|null>(null),[checking,setChecking]=useState(false),checkingRef=useRef(false)
 const [tab,setTab]=useState<'delivery'|'order'>('delivery'),[flash,setFlash]=useState<string|null>(null),flashTimer=useRef<ReturnType<typeof setTimeout>>(undefined)
 const [editing,setEditing]=useState<string|null>(null),editingRef=useRef<string|null>(null),[editValue,setEditValue]=useState('')
 useEffect(()=>{
  let live=true
  void readList<ReceiveDraft>(key).then(r=>{if(!live)return;if(!r.ok){setReadFailed(true);setDraft(null);return}draftRef.current=r.value??null;setDraft(r.value??null)})
  return()=>{live=false;clearTimeout(flashTimer.current)}
 },[key])

 // Saves to the phone; a failure shows a warning until the next save works.
 const save=(next:ReceiveDraft)=>saveList(key,next).then(ok=>{setSaveFailed(!ok);return ok})
 function put(next:ReceiveDraft){draftRef.current=next;setDraft(next);return save(next)}
 function update(change:(d:ReceiveDraft)=>ReceiveDraft){const d=draftRef.current;if(d)void put(change(d))}
 const problem=(text:string)=>{feedback('problem');setNotice(text)}

 async function begin(order:RecordRow|null){
  if(startingRef.current)return
  startingRef.current=true;setStarting(true);setError('')
  try{
   const got=await refresh() // one load: the order's received figures must be current when the list starts
   if(!got.rows){setError(LOAD_FAILED);return}
   let picked:ReturnType<typeof receiveOrder>|undefined
   if(order){
    const now=got.rows.find(r=>r.kind==='order'&&r.id===order.id),number=shortId('PO',order.id)
    if(!now||now.closed_at){setError(number+' is closed now. Pick another order.');return}
    const items=new Map(got.rows.filter(r=>r.kind==='item').map(r=>[r.id.toLowerCase(),r]))
    const supplier=got.rows.find(r=>r.kind==='supplier'&&r.id===now.data.supplier)
    picked=receiveOrder(now,supplier?.data,number,i=>{const it=items.get(i);return it?skuLabel(it):'An item'})
   }
   setTab('delivery');setNotice('')
   void put(startReceive(crypto.randomUUID(),new Date().toISOString(),picked))
  }catch{setError(LOAD_FAILED)}
  finally{startingRef.current=false;setStarting(false)}
 }
 function scanItem(item:RecordRow){
  const d=draftRef.current;if(!d)return
  const label=skuLabel(item),r=addScan(d,item.id.toLowerCase(),label,()=>crypto.randomUUID())
  if(!r.ok){
   if(r.reason==='no-bin')return problem('Scan a bin label first, so the app knows where '+split(label).title+' goes.')
   if(r.reason==='off-order')return problem(split(label).title+" isn't on "+(d.order?.number??'')+'.')
   return problem(overMessage(d,label,r.fits))
  }
  void put(r.draft)
  feedback('good');setFlash(r.line);clearTimeout(flashTimer.current);flashTimer.current=setTimeout(()=>setFlash(null),600)
 }
 function pickBin(place:RecordRow){
  setChoosing(false)
  const d=draftRef.current;if(!d||d.bin===place.id)return
  const bin=toBin(place)
  void put(setBin(d,bin));feedback('good')
  if(d.lines.length)notify('success','Now receiving into '+binLabel(bin))
 }
 // The known-code branches, shared by a first read and by the re-check of an unknown code.
 function act(r:ReturnType<typeof resolveCode>,all:RecordRow[]){
  if(r.kind==='location')return pickBin(r.row)
  if(r.kind==='asset'){const owner=all.find(x=>x.id===r.row.data.item);return problem(ASSET(owner?String(owner.data.name):'This item'))}
  if(r.kind==='item'){
   if(r.row.data.serialized===true)return problem(ASSET(String(r.row.data.name)))
   return scanItem(r.row)
  }
 }
 async function recheck(c:string){
  checkingRef.current=true;setChecking(true)
  try{
   const got=await refresh().catch(()=>({} as {rows?:RecordRow[]}))
   if(!got.rows)return problem("Couldn't check this code. Check your signal and try again.")
   const r=resolveCode(c,got.rows)
   if(r.kind!=='unknown')return act(r,got.rows)
   if(inventory){feedback('problem');setLinking(c)}
   else problem('Ask inventory staff to link this barcode.')
  }finally{checkingRef.current=false;setChecking(false)}
 }
 function handle(c:string){
  if(checkingRef.current||!draftRef.current)return
  if(!rows.length){feedback('problem');return}
  setNotice('')
  const r=resolveCode(c,rows)
  if(r.kind!=='unknown')return act(r,rows)
  if(!online)return problem("That code isn't in the data on this phone. Link it to an item when you're back online.")
  void recheck(c)
 }
 function find(e:FormEvent){e.preventDefault();const c=normaliseCode(typed);if(c){handle(c);setTyped('')}}
 function startEdit(id:string,n:number){editingRef.current=id;setEditing(id);setEditValue(String(n))}
 function commit(id:string){
  if(editingRef.current!==id)return
  editingRef.current=null;setEditing(null)
  const text=editValue.trim(),n=Number(text),d=draftRef.current
  if(!text||!d)return // empty cancels: nothing changes
  if(!Number.isInteger(n)||n<0||n>1_000_000)return notify('error','Enter a whole number from 0 to 1,000,000.')
  const r=setQuantity(d,id,n)
  if(!r.ok)return problem(overMessage(d,d.lines.find(l=>l.id===id)?.label??'',r.fits)) // the line keeps its old figure
  void put(r.draft);setNotice('')
 }

 // Screens
 const back=<button type="button" disabled={starting} className={buttonClass('outline')} onClick={()=>navigate('scan')}><Icon name="left"/>Back</button>
 const saveWarning=<SaveWarning show={saveFailed} noun="delivery"/>
 if(!allowed)return <div><PageHeader title="Receive a delivery" actions={back}/><Alert tone="warning">Receiving needs the inventory or purchasing permission.</Alert></div>
 if(draft===undefined)return <div><PageHeader title="Receive a delivery"/></div>
 if(readFailed)return <div><PageHeader title="Receive a delivery" actions={back}/><Alert tone="error" live>Couldn't read the delivery saved on this phone. Reload the app before starting a new one.</Alert></div>
 if(!draft){
  const sum=(m:Record<string,number>)=>Object.values(m).reduce((a,b)=>a+b,0)
  const open=rows.filter(r=>r.kind==='order'&&!r.closed_at).map(r=>{
   const supplier=rows.find(x=>x.kind==='supplier'&&x.id===r.data.supplier),f=orderFigures(r.data as OrderData)
   return {r,number:shortId('PO',r.id),supplier:String(supplier?.data.name||'Supplier'),lines:Object.keys(f.ordered).length,ordered:sum(f.ordered),received:sum(f.received)}
  }).filter(o=>orderMatches(o.r.id,o.supplier,search)).sort((a,b)=>b.r.created_at.localeCompare(a.r.created_at))
  return <div>
   <PageHeader title="Receive a delivery" description="Pick the purchase order for this delivery." actions={back}/>
   {error&&<Alert tone="error" live className="mb-3">{error}</Alert>}
   {starting&&<p className="mb-3 text-[13.5px] text-muted" role="status">Loading the order…</p>}
   <SearchInput label="Search orders" placeholder="PO number or supplier" value={search} onChange={setSearch}/>
   <ul className="mt-2">
    {open.map(o=><li key={o.r.id} className="border-b border-line">
     <button type="button" disabled={starting} onClick={()=>void begin(o.r)} className="flex min-h-14 w-full items-center justify-between gap-3 py-2 text-left">
      <span className="min-w-0"><b className="block text-[14px]">{o.number} · {o.supplier}</b><span className="text-[13px] text-muted">{plural(o.lines,'line','lines')} · {o.received} of {plural(o.ordered,'unit','units')} received · ordered {formatDate(o.r.created_at)}</span></span>
      <StatusBadge value={o.received>0?'partial':'open'} label={o.received>0?'Partly received':'Open'}/>
     </button>
    </li>)}
    {!open.length&&<li className="py-4 text-[13.5px] text-muted">{search.trim()?'No open order matches.':'No open purchase orders.'}</li>}
   </ul>
   {inventory&&<div className="mt-4">
    <button type="button" disabled={starting} className={buttonClass('outline','md','w-full')} onClick={()=>void begin(null)}>No purchase order</button>
    <p className="mt-2 text-[13px] text-muted">Inventory staff only: deliveries without an order, and extras beyond one.</p>
   </div>}
  </div>
 }
 const over=new Set(overItems(draft).map(o=>o.item))
 const onlyFit=(item:string)=>{const n=fits(draft,item);return n>0?'Only '+n+' more fit':'No more fit'}
 const sum=summary(draft),bin=draft.bin?draft.bins[draft.bin]:undefined
 const toCome=draft.order?draft.order.lines.filter(l=>l.ordered-l.before-delivered(draft,l.item)>0).length:0
 const lineItem=(l:ReceiveLine,b:Bin)=>{
  const {title,sku}=split(l.label),name=l.label+' in '+binShort(b)
  return <li key={l.id} className={cn('flex min-h-14 items-center justify-between gap-3 border-b border-line px-1 py-2 transition-colors duration-300',flash===l.id&&'bg-green-50')}>
   <span className="min-w-0"><b className="block text-[14px]">{title}</b>{sku&&<span className="font-mono text-[12.5px] text-muted">{sku}</span>}{over.has(l.item)&&<span className="block text-[13px] text-amber-800">{onlyFit(l.item)}</span>}</span>
   {editing===l.id
    ?<input autoFocus type="text" inputMode="numeric" aria-label={'New quantity for '+name} value={editValue} onChange={e=>setEditValue(e.target.value)} onFocus={e=>e.target.select()} onBlur={()=>commit(l.id)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();commit(l.id)}if(e.key==='Escape'){editingRef.current=null;setEditing(null)}}} className="field !w-24 text-center font-mono"/>
    :<button type="button" aria-label={'Quantity for '+name+': '+l.quantity} onClick={()=>startEdit(l.id,l.quantity)} className={buttonClass('outline','md','min-h-11 min-w-14 font-mono text-[16px]')}>{l.quantity}</button>}
  </li>
 }
 return <div onPointerDown={primeAudio}>
  <PageHeader title={heading(draft)} description={'started '+savedAt(draft.startedAt)+' · saved on this phone'} actions={back}/>
  <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,520px)_minmax(0,1fr)]">
   <div>
    <CameraNotes camera={camera}/>
    <div className="mb-3 flex min-h-12 items-center justify-between gap-3 rounded-xl border border-line bg-white px-3 py-2">
     {bin?<span className="min-w-0 text-[14px] font-semibold">{'Into '+binLabel(bin)}</span>:<span className="text-[14px] text-muted">No bin yet</span>}
     <button type="button" aria-label={bin?'Change bin':undefined} className={buttonClass('outline','sm','min-h-11 shrink-0')} onClick={()=>setChoosing(true)}>{bin?'Change':'Choose a bin'}</button>
    </div>
    <Scanner paused={!!linking||choosing||starting||checking} onState={setCamera} onRead={r=>handle(r.code)}/>
    <form onSubmit={find} className="mt-4">
     <Field label="Code"><Input value={typed} onChange={e=>setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} className="font-mono"/></Field>
     <div className="mt-3 flex gap-2"><button type="submit" className={buttonClass('primary','md','flex-1')}>Add</button></div>
    </form>
    {checking&&<p className="mt-3 text-[13.5px] text-muted" role="status">Checking this code…</p>}
   </div>
   <div>
    {status==='error'&&<Alert tone="error" live className="mb-3" action={<button type="button" onClick={()=>void refresh()} className={buttonClass('outline','sm','min-h-11')}>Retry</button>}>Couldn't load inventory data.</Alert>}
    {!rows.length&&status!=='loading'&&status!=='error'&&<Alert tone="warning" live className="mb-3">{MISSING_CATALOGUE}</Alert>}
    {saveWarning}
    {notice&&<Alert tone="warning" live className="mb-3">{notice}</Alert>}
    <p className="text-[13.5px] text-muted">Scan a bin label, then the items that go into it. Scan another bin label any time to switch.</p>
    {draft.order&&<div role="group" aria-label="Receiving view" className="mt-3 flex flex-wrap gap-2">
     {(['delivery','order'] as const).map(t=><button key={t} type="button" aria-pressed={tab===t} onClick={()=>setTab(t)} className={buttonClass(tab===t?'primary':'outline','sm','min-h-11')}>{t==='delivery'?'This delivery':'Order · '+toCome+' of '+plural(draft.order!.lines.length,'line','lines')+' to come'}</button>)}
    </div>}
    {(tab==='delivery'||!draft.order)&&<div className="mt-3">
     {!draft.lines.length&&<p className="py-4 text-[13.5px] text-muted">Nothing received yet.</p>}
     {groups(draft).map(g=><section key={g.bin.id} className="mb-3" aria-label={binLabel(g.bin)}>
      <h2 className="flex items-center justify-between border-b border-line py-2 text-[13.5px] font-bold"><span>{binLabel(g.bin)}</span><span className="font-normal text-muted">{plural(g.units,'unit','units')}</span></h2>
      <ul>{g.lines.map(l=>lineItem(l,g.bin))}</ul>
     </section>)}
    </div>}
    {tab==='order'&&draft.order&&<div className="mt-3">
     {supplierLine(draft)&&<p className="mb-2 text-[13.5px] text-muted">{supplierLine(draft)}</p>}
     <div className="overflow-x-auto"><table className="w-full text-left text-[13.5px]">
      <thead><tr className="border-b border-line text-[12.5px] text-muted"><th className="py-2 pr-2 font-semibold">Item</th><th className="py-2 pl-1 text-right font-semibold">Ordered</th><th className="py-2 pl-1 text-right font-semibold">Before</th><th className="py-2 pl-1 text-right font-semibold">Now</th><th className="py-2 pl-1 text-right font-semibold">To come</th></tr></thead>
      <tbody>{draft.order.lines.map(l=>{
       const now=delivered(draft,l.item),left=Math.max(0,l.ordered-l.before-now),{title,sku}=split(l.label)
       return <tr key={l.item} className="border-b border-line"><td className="py-2 pr-2"><b className="block">{title}</b>{sku&&<span className="font-mono text-[12.5px] text-muted">{sku}</span>}</td><td className="py-2 pl-1 text-right font-mono">{l.ordered}</td><td className="py-2 pl-1 text-right font-mono">{l.before}</td><td className="py-2 pl-1 text-right font-mono">{now||'–'}</td><td className={cn('py-2 pl-1 text-right font-mono font-bold',!left&&'text-green-700')}>{left||'0 ✓'}</td></tr>
      })}</tbody>
     </table></div>
    </div>}
    <div className="sticky bottom-0 z-10 mt-3 flex items-center justify-between gap-3 border-t border-line bg-white py-3 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]">
     <span className="text-[14px] font-semibold">{plural(sum.bins,'bin','bins')} · {plural(sum.units,'unit','units')}</span>
    </div>
   </div>
  </div>
  {choosing&&<LocationSheet title="Choose a bin" rows={rows} onPick={pickBin} onClose={()=>setChoosing(false)}/>}
  {linking&&<LinkPicker code={linking} rows={rows} onClose={()=>setLinking(null)} onLinked={item=>{setLinking(null);if(item.data.serialized===true)problem(ASSET(String(item.data.name)));else scanItem(item)}}/>}
 </div>
}
