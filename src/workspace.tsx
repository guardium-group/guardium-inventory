import {Fragment,useEffect,useMemo,useState,type FormEvent} from 'react'
import type {RecordRow,Send,Staff} from './api'
import {Button,Card,Field,Input,buttonClass} from './ui'
import {draftTerms,movementKinds,permissionNames} from './domain'
import {SiteChecks} from './site-checks'
import {Extras} from './extras'
import {can} from './app/nav'
import {useRoute} from './app/router'
import {Shell} from './app/shell'
import {WorkspaceProvider,useWorkspace} from './app/workspace-data'
import {Overview} from './screens/overview'
import {Catalogue} from './screens/catalogue'
import {Requests} from './screens/requests'
import {People} from './screens/people'
import {Scan} from './screens/scan'
import {Settings} from './screens/settings'
import {Activity} from './screens/activity'
import {PageHeader,Panel,EmptyState,SkeletonRows,Alert} from './components/ui/kit'
import {StatusBadge} from './components/ui/badge'
import {Icon} from './components/icons'
import {BarcodeField} from './components/barcode-field'
import {orderFigures,type OrderData} from './lib/orders'
import {positions} from './lib/employees'
import {formatDateTime,shortId,type Movement as MovementRow} from './lib/inventory'
import {PrintLabels} from './components/print-labels'
import {sections} from './app/nav'

export {can}
export type WorkflowProps={staff:Staff;api:Send;rows:RecordRow[];save:(task:()=>Promise<unknown>,success?:string)=>Promise<boolean>}
export function Options({rows,label='Select'}:{rows:RecordRow[];label?:string}){return <><option value="">{label}</option>{rows.map(r=><option key={r.id} value={r.id}>{r.data.name||r.data.tag||r.id}{r.data.size&&r.data.size!=='One size'?' · '+r.data.size:''}{r.data.sku?' · '+r.data.sku:''}</option>)}</>}
export const group=(rows:RecordRow[],kind:string)=>rows.filter(r=>r.kind===kind)
export const movementNames:Record<string,string>={receive:'Receive stock',issue:'Issue to employee',return:'Return for inspection',clear:'Clear inspection',discard:'Discard from inspection',consume:'Consume',increase:'Count increase',decrease:'Count decrease',transfer:'Transfer',lost:'Lost',damaged:'Damaged without return'}

export function Workspace({staff,api,email,onSignOut}:{staff:Staff;api:Send;email?:string;onSignOut:()=>void}){
 return <WorkspaceProvider staff={staff} api={api} email={email}><Routed onSignOut={onSignOut}/></WorkspaceProvider>
}
function Routed({onSignOut}:{onSignOut:()=>void}){
 const {staff,rows,status,lastLoaded,refresh}=useWorkspace(),route=useRoute()
 const section=sections.find(s=>s.id===route.section&&s.visible(staff))||sections[0]
 const pending=rows.filter(r=>r.kind==='request'&&r.data.status==='pending').length
 useEffect(()=>{document.title=section.label+' · Guardium Inventory'},[section.label])
 // Without any loaded data, empty lists would read as "nothing to do". Sites and Settings still work (checks save on this device).
 const blocked=(status==='error'||(status==='offline'&&!lastLoaded))&&!['sites','settings','scan'].includes(section.id)
 if(blocked)return <Shell active={section.id} title={section.label} counts={{}} onSignOut={onSignOut}>
  <PageHeader title={section.label}/>
  {status==='error'?<Alert tone="error" live title="Couldn’t load inventory data." action={<button type="button" className={buttonClass('outline','sm')} onClick={()=>void refresh()}><Icon name="refresh"/>Retry</button>}>Check your connection and try again. Nothing shown here is up to date until it loads.</Alert>
  :<Alert tone="offline" live title="You’re offline and this device has no inventory data yet.">{can(staff,'check','sites')?<>Site checks still work offline. <a className="font-bold underline underline-offset-4" href="#/sites">Open Sites</a></>:'Reconnect to load requests, stock and employees.'}</Alert>}
 </Shell>
 return <Shell active={section.id} title={section.label} counts={{requests:pending}} onSignOut={onSignOut}>
  {section.id==='overview'&&<Overview/>}
  {section.id==='catalogue'&&<Catalogue params={route.params}/>}
  {section.id==='scan'&&<Scan params={route.params}/>}
  {section.id==='requests'&&<Requests params={route.params}/>}
  {section.id==='people'&&<People params={route.params}/>}
  {section.id==='movements'&&<Movements params={route.params}/>}
  {section.id==='sites'&&<Sites/>}
  {section.id==='purchasing'&&<Purchasing/>}
  {section.id==='reports'&&<Reports/>}
  {section.id==='activity'&&<Activity params={route.params}/>}
  {section.id==='settings'&&<Settings/>}
 </Shell>
}
function useProps():WorkflowProps{const {staff,api,rows,save}=useWorkspace();return {staff,api,rows,save}}

function Movements({params}:{params:URLSearchParams}){
 const props=useProps(),{movements,movementAccess,rows,status}=useWorkspace()
 const label=(id:string|null)=>id?rows.find(r=>r.id===id)?.data.name||rows.find(r=>r.id===id)?.data.tag||'Unavailable record':''
 return <>
  <PageHeader title="Movements" description="Receive, issue, return, count and transfer stock. Every movement is recorded in the ledger."/>
  <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
   <Movement key={(params.get('item')||'')+':'+(params.get('location')||'')} {...props} preset={{item:params.get('item')||undefined,location:params.get('location')||undefined}}/>
   {movementAccess&&<Panel title="Movement history" count={movements.length} id="history-h">
    {status==='loading'?<SkeletonRows/>:movements.length===0?<EmptyState icon="swap" title="No movements yet">Posted movements appear here, newest first.</EmptyState>:
    <ul className="divide-y divide-line">{movements.slice(0,100).map((h:MovementRow)=><li key={h.id} className="px-4 py-2.5 text-[14px]">
     <div className="flex flex-wrap items-baseline justify-between gap-x-3"><span className="font-semibold">{movementNames[h.kind]} · {label(h.item)} <span className="num">× {h.quantity}</span></span><span className="text-[12.5px] text-muted">{formatDateTime(h.created_at)}</span></div>
     <p className="text-[13px] text-muted">{label(h.location)}{h.destination?' → '+label(h.destination):''}{h.employee?' · '+label(h.employee):''}{h.details?.reason?' · '+h.details.reason:''}</p>
    </li>)}</ul>}
   </Panel>}
  </div>
 </>
}
function Sites(){
 const props=useProps()
 return <><PageHeader title="Sites" description="Site checklists, checks saved offline on this device, and check history."/>{can(props.staff,'sites')&&<Editor {...props} kind="site"/>}<SiteChecks {...props}/></>
}
function Purchasing(){
 const props=useProps()
 return <><PageHeader title="Purchasing" description="Suppliers and purchase orders. Receiving an order posts stock; orders alone leave stock unchanged."/><div className="grid gap-5 xl:grid-cols-2"><div><Orders {...props}/></div><div><Editor {...props} kind="supplier"/></div></div></>
}
function Reports(){
 const props=useProps()
 return <><PageHeader title="Import and reports" description="Excel employee import, CSV exports and records nearing their retention date."/><Extras {...props}/></>
}

type Kind='item'|'location'|'manufacturer'|'reason'|'employee'|'site'|'supplier'|'asset'
export const editorFields:Record<Kind,string[]>={item:['name','sku','size','manufacturer','category','threshold','requestable','serialized'],location:['name','type','code'],manufacturer:['name'],reason:['name'],employee:['name','phone','number','position','group','started','ended'],site:['name','checklist'],supplier:['name','email','phone','notes'],asset:['tag','item','serial']}
const captions:Record<string,string>={name:'Name',sku:'SKU',number:'TrackTik employee number',position:'Job position',started:'Employment start date',ended:'Employment end date',phone:'Phone',serial:'Serial number',item:'SKU',requestable:'Available on request form',serialized:'Track individual assets',checklist:'Checklist, one item per line',threshold:'Low stock threshold',tag:'Asset tag',size:'Size',manufacturer:'Manufacturer',category:'Category',type:'Type',code:'Location code',email:'Email',notes:'Notes',group:'Group'}
const titles:Record<Kind,string>={item:'Catalogue',location:'Stock locations',manufacturer:'Manufacturers',reason:'Return reasons',employee:'Employees',site:'Sites and checklists',supplier:'Suppliers',asset:'Serialized assets'}

/** Add/edit form for one record type. Posts the same payload as before to records/<kind>. */
export function EditorForm({kind,rows,api,save,editing,onDone,submitLabel}:WorkflowProps&{kind:Kind;editing?:RecordRow|null;onDone?:()=>void;submitLabel?:string}){
 const data=editing?.data||{},[saving,setSaving]=useState(false)
 // The button stays disabled from the first tap until the labels check and the save have finished.
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(saving)return;setSaving(true)
  try{await submitForm(e.currentTarget)}finally{setSaving(false)}
 }
 async function submitForm(form:HTMLFormElement){
  const values=new FormData(form),next:Record<string,unknown>={}
  for(const k of editorFields[kind]){
   const v=String(values.get(k)||'').trim()
   next[k]=k==='code'?v.toUpperCase():k==='checklist'?v.split('\n').map(x=>x.trim()).filter(Boolean):k==='threshold'?Number(v):['requestable','serialized'].includes(k)?values.has(k):k==='ended'||k==='started'?v||null:k==='position'?v||undefined:v
  }
  if(kind==='item'){try{const b=JSON.parse(String(values.get('barcodes')||'[]'));next.barcodes=Array.isArray(b)?b:[]}catch{next.barcodes=[]}}
  const long=String(kind==='item'?next.sku:kind==='location'?next.code:kind==='asset'?next.tag:''),problem=long?await import('./lib/labels').then(m=>{try{return m.barsProblem(long)}catch{return null}},()=>null):null
  const done=(editing?'Updated ':'Added ')+(next.name||next.tag||kind)+'.'
  if(await save(()=>api('records/'+kind,{id:editing?.id,data:next}),problem==='characters'?'Saved. "'+long+'" has characters a barcode can\'t print, so its labels will show the QR code and text only.':problem==='long'?'Saved. "'+long+'" is too long to print as a barcode, so its labels will show the QR code and text only.':done)){form.reset();onDone?.()}
 }
 return <form key={editing?.id||kind} onSubmit={submit}><div className="grid2">{editorFields[kind].map(k=>{
  const check=['requestable','serialized'].includes(k)
  if(check)return <label key={k} className="my-2 flex min-h-11 items-center gap-2.5 text-[14px] font-semibold"><input type="checkbox" name={k} defaultChecked={data[k]===true}/>{captions[k]}</label>
  if(k==='code')return <Field key={k} label={captions[k]}><Input name="code" required={!editing} pattern="[A-Za-z0-9\-]{1,20}" maxLength={20} autoCapitalize="characters" defaultValue={data.code||''} onInput={e=>{e.currentTarget.value=e.currentTarget.value.toUpperCase()}}/>{editing&&<span className="mt-1 block text-[12.5px] font-normal text-muted">Asked for when you print a label. Letters, numbers and dashes, up to 20.</span>}</Field>
  return <Fragment key={k}>{k==='threshold'&&kind==='item'&&<BarcodeField defaultValue={Array.isArray(data.barcodes)?data.barcodes:[]}/>}<Field label={captions[k]||k}>
   {k==='checklist'?<textarea name={k} required rows={4} defaultValue={data[k]?.join('\n')}/>:k==='position'?<select name="position" defaultValue={data.position||''} required={!editing||!!data.position}><option value="">Select</option>{positions.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select>:k==='manufacturer'||k==='item'||k==='category'||k==='type'?<select name={k} defaultValue={data[k]||''} required={k!=='manufacturer'}>{k==='item'?<Options rows={group(rows,'item').filter(i=>i.data.serialized)}/>:<><option value="">Select</option>{(k==='manufacturer'?group(rows,'manufacturer').map(r=>r.data.name):k==='category'?['uniform','office','it','site']:['room','shelf','bin']).map(v=><option key={v}>{v}</option>)}</>}</select>:<Input name={k} required={['name','sku','tag'].includes(k)} type={k==='ended'||k==='started'?'date':k==='threshold'?'number':k==='email'?'email':k==='phone'?'tel':'text'} min={k==='threshold'?0:undefined} defaultValue={data[k]??(k==='threshold'?0:'')}/>}
  </Field></Fragment>})}</div>
  <div className="mt-3 flex flex-wrap gap-2"><button disabled={saving} className={buttonClass('primary')}>{submitLabel||(editing?'Save changes':'Add '+(kind==='item'?'item':kind))}</button>{onDone&&<button type="button" className={buttonClass('outline')} onClick={onDone}>Cancel</button>}</div>
 </form>
}
/** Record list with an inline add/edit form, used for secondary record types. */
export function Editor(props:WorkflowProps&{kind:Kind;editable?:boolean;filter?:string}){
 const {kind,rows,editable=true,filter=''}=props
 const [editing,setEditing]=useState<RecordRow|null>(null),[adding,setAdding]=useState(false)
 const [printing,setPrinting]=useState<RecordRow[]|null>(null)
 const list=group(rows,kind).filter(r=>!filter||[r.data.name,r.data.sku,r.data.tag,r.data.size].some(v=>String(v||'').toLowerCase().includes(filter.toLowerCase())))
 const open=adding||!!editing
 return <Panel title={titles[kind]} count={list.length} className="mb-5" actions={<>{kind==='location'&&list.length>0&&<button type="button" className={buttonClass('outline','sm')} onClick={()=>setPrinting(list)}><Icon name="printer"/>Print labels</button>}{editable&&!open&&<button type="button" className={buttonClass('outline','sm')} onClick={()=>setAdding(true)}><Icon name="plus"/>Add</button>}</>}>
  {editable&&open&&<div className="border-b border-line bg-paper/50 px-4 py-3"><p className="font-display text-[14px] font-bold">{editing?'Edit '+(editing.data.name||editing.data.tag):'Add '+titles[kind].toLowerCase().replace(/s$/,'')}</p><EditorForm {...props} editing={editing} onDone={()=>{setEditing(null);setAdding(false)}}/></div>}
  {list.length===0?<EmptyState icon="file" title={'No '+titles[kind].toLowerCase()+' yet'}/>:<ul className="divide-y divide-line">{list.map(r=><li key={r.id} className="flex min-h-12 items-center gap-3 px-4 py-2 text-[14px]">
   <span className="min-w-0 flex-1"><span className="font-semibold">{r.data.name||r.data.tag}</span>{(r.data.sku||r.data.type||r.data.group||r.data.email)&&<span className="ml-2 font-mono text-[12px] text-muted">{r.data.sku||r.data.type||r.data.group||r.data.email}</span>}{kind==='location'&&(r.data.code?<span className="ml-2 font-mono text-[12px] text-muted">{r.data.code}</span>:<span className="ml-2 text-[12.5px] text-muted">no code</span>)}{kind==='site'&&<span className="ml-2 text-[12.5px] text-muted">{r.data.checklist?.length} checklist items</span>}</span>
   {r.data.status&&<StatusBadge value={r.data.status}/>}
   {(kind==='location'||kind==='asset')&&<button type="button" className={buttonClass('outline','sm')} onClick={()=>setPrinting([r])} aria-label={'Print label for '+(r.data.name||r.data.tag)}><Icon name="printer"/>Label</button>}
   {editable&&kind!=='asset'&&<button type="button" className={buttonClass('ghost','sm')} onClick={()=>{setAdding(false);setEditing(r)}} aria-label={'Edit '+(r.data.name||r.data.tag)}><Icon name="edit"/>Edit</button>}
  </li>)}</ul>}
  {printing&&<PrintLabels rows={printing} choose={printing.length>1?list:undefined} onClose={()=>setPrinting(null)}/>}
 </Panel>
}

export function Movement(props:WorkflowProps&{preset?:{kind?:string;item?:string;location?:string;employee?:string}}){
 const {rows,staff,api,save,preset}=props,[kind,setKind]=useState(preset?.kind||''),[requestId,setRequestId]=useState('')
 const locations=rows.filter(r=>r.kind==='location'||r.kind==='site'),terms=group(rows,'terms').find(r=>!r.closed_at),request=rows.find(r=>r.id===requestId)
 const employee=['issue','return','lost','damaged'].includes(kind)
 const [operation,setOperation]=useState(()=>crypto.randomUUID())
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const form=e.currentTarget,f=new FormData(form),payload:Record<string,unknown>={id:operation,kind,quantity:Number(f.get('quantity')),terms:kind==='issue'?terms?.id:undefined,accepted:f.has('accepted')}
  for(const key of ['item','location','destination','employee','request','order','asset','reason','condition','signature'])if(f.get(key))payload[key]=f.get(key)
  if(request)payload.employee=request.data.employee
  if(await save(()=>api('movements',payload),movementNames[kind]+' posted.')){form.reset();setKind('');setRequestId('');setOperation(crypto.randomUUID())}
 }
 return <Card className="mb-0"><h2>Record a movement</h2><form onSubmit={submit}><div className="grid2"><Field label="Movement"><select value={kind} required onChange={e=>{setKind(e.target.value);setRequestId('')}}><option value="">Select</option>{movementKinds.filter(k=>employeeKinds(k)?can(staff,'issue'):k==='receive'?can(staff,'inventory','purchasing'):can(staff,'inventory')).map(k=><option value={k} key={k}>{movementNames[k]}</option>)}</select></Field>
 {kind==='issue'&&<Field label="Approved request (optional)"><select name="request" value={requestId} onChange={e=>setRequestId(e.target.value)}><option value="">Direct issue</option>{group(rows,'request').filter(r=>['approved','partial'].includes(r.data.status)).map(r=><option key={r.id} value={r.id}>{r.data.name} · {shortId('R',r.id)}</option>)}</select></Field>}
 <Field label="SKU"><select name="item" required defaultValue={preset?.item}><Options rows={group(rows,'item').filter(i=>!request||request.data.lines.some((l:any)=>l.item===i.id))}/></select></Field><Field label="Location"><select name="location" required defaultValue={preset?.location}><Options rows={locations}/></select></Field>
 {kind==='transfer'&&<Field label="Destination"><select name="destination" required><Options rows={locations}/></select></Field>}
 {kind==='transfer'&&can(staff,'issue','people')&&<Field label="Guard assignment (optional)"><select name="employee"><Options rows={group(rows,'employee')} label="Shared site stock"/></select></Field>}
 {employee&&!request&&<Field label="Employee"><select name="employee" required defaultValue={preset?.employee}><Options rows={group(rows,'employee')}/></select></Field>}
 {kind==='receive'&&can(staff,'purchasing','inventory')&&<Field label="Purchase order"><select name="order" required={!can(staff,'inventory')}><option value="">No purchase order</option>{group(rows,'order').filter(r=>!r.closed_at).map(r=><option key={r.id} value={r.id}>{shortId('PO',r.id)}</option>)}</select></Field>}
 <Field label="Asset tag (optional)"><select name="asset"><Options rows={group(rows,'asset')} label="Quantity stock"/></select></Field>
 <Field label="Quantity"><Input name="quantity" type="number" required min={1} defaultValue={1}/></Field><Field label="Reason"><Input name="reason" list="movement-reasons" required/><datalist id="movement-reasons">{group(rows,'reason').map(r=><option key={r.id} value={r.data.name}/>)}</datalist></Field>
 {['return','lost','damaged'].includes(kind)&&<Field label="Condition"><Input name="condition" required/></Field>}</div>
 {kind==='issue'&&(terms?<div className="mt-2 rounded-lg bg-paper p-3 text-[13.5px]"><p className="leading-relaxed">{terms.data.body}</p><label className="mt-2 flex items-start gap-2 font-semibold"><input type="checkbox" name="accepted" required className="mt-0.5"/>I have reviewed the item list and agree to these terms.</label><Field label="Employee’s typed name"><Input name="signature" required/></Field></div>:<Alert tone="warning" className="mt-2">Publish approved terms in Settings before issuing stock.</Alert>)}
 <div className="mt-3"><button className={buttonClass('primary')} disabled={!kind||(kind==='issue'&&!terms)}>Post movement</button></div></form></Card>
}
function employeeKinds(k:string){return ['issue','return','lost','damaged'].includes(k)}

export function Orders({rows,api,save}:WorkflowProps){
 const [lines,setLines]=useState(1),items=group(rows,'item'),orders=group(rows,'order')
 return <><Card><h2>New purchase order</h2><form onSubmit={e=>{e.preventDefault();const form=e.currentTarget,f=new FormData(form);void save(()=>api('records/order',{data:{supplier:f.get('supplier'),lines:Array.from({length:lines},(_,i)=>({item:f.get('item-'+i),quantity:Number(f.get('qty-'+i))}))}}),'Purchase order created.').then(ok=>{if(ok){form.reset();setLines(1)}})}}><Field label="Supplier"><select name="supplier" required><Options rows={group(rows,'supplier')}/></select></Field>
 {Array.from({length:lines},(_,i)=><div className="grid grid-cols-[1fr_110px] gap-3" key={i}><Field label={'SKU, line '+(i+1)}><select name={'item-'+i} required><Options rows={items}/></select></Field><Field label="Quantity"><Input name={'qty-'+i} type="number" min={1} required defaultValue={1}/></Field></div>)}
 <div className="mt-2 flex flex-wrap gap-2"><button type="button" className={buttonClass('outline')} onClick={()=>setLines(n=>Math.min(n+1,50))}><Icon name="plus"/>Add line</button><button className={buttonClass('primary')}>Create order</button></div></form></Card>
 <Panel title="Purchase orders" count={orders.length}>{orders.length===0?<EmptyState icon="truck" title="No purchase orders yet"/>:<ul className="divide-y divide-line">{orders.map(r=><li className="px-4 py-3" key={r.id}>
  <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-display font-bold">{shortId('PO',r.id)} <span className="font-sans text-[13px] font-normal text-muted">· {rows.find(x=>x.id===r.data.supplier)?.data.name||'Supplier'}</span></p><StatusBadge value={r.data.status||'open'} label={r.data.status==='partial'?'Partly received':undefined}/></div>
  <ul className="mt-1 text-[13.5px] text-muted">{r.data.lines.map((l:any,i:number)=><li key={i}>{items.find(x=>x.id===String(l.item).toLowerCase())?.data.name||l.item} {items.find(x=>x.id===String(l.item).toLowerCase())?.data.size} · <span className="num">{orderFigures(r.data as OrderData).received[String(l.item).toLowerCase()]||0}/{l.quantity}</span> received</li>)}</ul>
  <div className="mt-2 flex flex-wrap gap-2"><button type="button" className={buttonClass('outline','sm')} onClick={()=>void import('jspdf').then(({jsPDF})=>{const pdf=new jsPDF();pdf.text('Guardium Security · Purchase order '+shortId('PO',r.id),15,20);pdf.text('Supplier: '+(rows.find(x=>x.id===r.data.supplier)?.data.name||''),15,30);let y=44;for(const l of r.data.lines){if(y>270){pdf.addPage();y=20}pdf.text((items.find(x=>x.id===String(l.item).toLowerCase())?.data.name||l.item)+' × '+l.quantity,15,y);y+=8}pdf.save('purchase-order.pdf')})}><Icon name="printer"/>Download PDF</button>{!r.closed_at&&<button type="button" className={buttonClass('destructive','sm')} onClick={()=>void save(()=>api('orders/'+r.id+'/cancel',{}),'Remaining quantities cancelled.')}>Cancel remainder</button>}</div>
 </li>)}</ul>}</Panel></>
}

export function Accounts({api,rows,save,staff}:WorkflowProps){
 const [accounts,setAccounts]=useState<any[]>([]),[id,setId]=useState(''),[err,setErr]=useState(''),[temporary,setTemporary]=useState<{password:string;expiresAt:string}|null>(null)
 const selected=accounts.find(r=>r.id===id)
 const load=()=>void api<any[]>('accounts').then(setAccounts).catch(e=>setErr(e.message))
 useEffect(()=>{if(staff.superadmin)load()},[staff.superadmin])
 const sites=useMemo(()=>group(rows,'site'),[rows])
 const row=(label:string,hint:string,control:React.ReactNode)=><div className="grid gap-3 border-b border-line px-5 py-4 last:border-b-0 md:grid-cols-[260px_1fr] md:gap-6"><div><p className="text-[14px] font-bold">{label}</p><p className="text-[13px] text-muted">{hint}</p></div><div className="min-w-0">{control}</div></div>
 return <div className="grid gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
  <Panel title="Accounts" count={accounts.length}>
   <div className="border-b border-line p-2"><button type="button" onClick={()=>{setTemporary(null);setId('')}} className={buttonClass(id?'outline':'primary','md','w-full')}><Icon name="plus"/>New staff account</button></div>
   {err&&<Alert tone="error" className="m-2">{err}</Alert>}
   <ul className="max-h-[420px] overflow-y-auto">{accounts.map(a=><li key={a.id}><button type="button" onClick={()=>{setTemporary(null);setId(a.id)}} aria-current={a.id===id?'true':undefined} className={'block min-h-12 w-full border-b border-line px-3 py-2 text-left text-[13.5px] last:border-0 '+(a.id===id?'bg-paper':'hover:bg-paper/60')}><span className="block truncate font-semibold">{a.name?a.name+' · '+a.email:a.email}</span><span className="text-[12px] text-muted">{a.superadmin?'Superadmin':a.active?'Active':'Disabled'}</span></button></li>)}</ul>
  </Panel>
  <section className="overflow-hidden rounded-xl border border-line bg-white" aria-label={id?'Edit staff access':'Create staff account'}>
   <form key={id} onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);setTemporary(null);void save(async()=>{const result=await api<{temporaryPassword?:string;expiresAt?:string}>('accounts',{id:id||undefined,email:f.get('email'),name:f.has('name')?String(f.get('name')||'').trim():undefined,active:f.has('active'),permissions:f.getAll('permissions'),sites:f.getAll('sites')});if(result.temporaryPassword&&result.expiresAt)setTemporary({password:result.temporaryPassword,expiresAt:result.expiresAt})},id?'Access saved.':'Account created.').then(ok=>{if(ok)load()})}}>
    {row('Work email','Sign-in email. It can’t be changed after creation.',<Field label={<span className="sr-only">Work email</span>} className="m-0"><Input type="email" required name="email" readOnly={!!id} defaultValue={selected?.email} className={id?'bg-paper':''}/></Field>)}
    {row('Name',selected?.superadmin?'Superadmin names are set in the database.':'Optional. Shown in the activity log and on movements.',<Field label={<span className="sr-only">Name</span>} className="m-0"><Input name="name" maxLength={80} defaultValue={selected?.name||''} disabled={!!selected?.superadmin}/></Field>)}
    {row('Account active','Disabling signs the person out everywhere.',<label className="flex min-h-11 items-center gap-2.5 text-[14px] font-semibold"><input type="checkbox" name="active" defaultChecked={selected?.active??true}/>Account active</label>)}
    {row('Permissions','What this person can see and change.',<fieldset className="m-0 grid grid-cols-2 gap-x-4 gap-y-1 border-0 p-0 sm:grid-cols-3"><legend className="sr-only">Permissions</legend>{permissionNames.map(p=><label className="flex min-h-10 items-center gap-2 text-[14px]" key={p}><input type="checkbox" name="permissions" value={p} defaultChecked={selected?.permissions.includes(p)}/>{p}</label>)}</fieldset>)}
    {row('Assigned sites','For supervisors without the sites permission.',sites.length?<fieldset className="m-0 flex flex-wrap gap-x-5 border-0 p-0"><legend className="sr-only">Assigned sites</legend>{sites.map(r=><label className="flex min-h-10 items-center gap-2 text-[14px]" key={r.id}><input type="checkbox" name="sites" value={r.id} defaultChecked={selected?.sites.includes(r.id)}/>{r.data.name}</label>)}</fieldset>:<p className="text-[13.5px] text-muted">No sites yet.</p>)}
    <div className="flex justify-end border-b border-line px-5 py-3"><button className={buttonClass('primary')}>{id?'Save access':'Create account'}</button></div>
   </form>
   {temporary&&<div className="m-5 rounded-lg bg-paper p-4 ring-1 ring-line" role="status"><p className="font-display font-bold">Temporary password</p><p className="mt-1"><code className="font-mono text-[15px]">{temporary.password}</code></p><p className="mt-1 text-[13.5px] text-muted">Share it privately with this staff member. Expires {new Date(temporary.expiresAt).toLocaleString('en-CA',{timeZone:'America/Edmonton'})} Alberta time.</p><button type="button" className={buttonClass('outline','sm','mt-2')} onClick={()=>setTemporary(null)}>Hide password</button></div>}
   {selected?.active&&!selected?.superadmin&&<div className="px-5 py-4"><p className="text-[14px] font-bold text-red-800">Account recovery</p>
    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[13.5px]"><span className="text-muted">Reissue a temporary password (accounts still in setup)</span><button type="button" className={buttonClass('outline','sm')} onClick={()=>{setTemporary(null);void save(async()=>{const result=await api<{temporaryPassword:string;expiresAt:string}>('accounts/'+id+'/temporary-password',{});setTemporary({password:result.temporaryPassword,expiresAt:result.expiresAt})},'Temporary password reissued.')}}>Reissue temporary password</button></div>
   </div>}
  </section>
 </div>
}

export function IssueTerms({rows,api,save}:WorkflowProps){
 const current=group(rows,'terms').find(r=>!r.closed_at)
 return <section className="max-w-3xl overflow-hidden rounded-xl border border-line bg-white"><form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void save(()=>api('records/terms',{data:{body:f.get('body')}}),'Terms version published.')}} className="p-5">
  <Field label="Terms shown during issue"><textarea name="body" required minLength={20} rows={8} defaultValue={current?.data.body||draftTerms}/></Field>
  <p className="text-[13px] text-muted">{current?'Current version published '+formatDateTime(current.created_at)+'. ':''}Publishing creates a new version; earlier issues keep the version they were signed against.</p>
  <label className="mt-3 flex items-center gap-2 text-[14px] font-semibold"><input type="checkbox" required/>Guardium has approved this wording for staff use.</label>
  <div className="mt-4"><button className={buttonClass('primary')}>Publish terms version</button></div>
 </form></section>
}
export {Button}
