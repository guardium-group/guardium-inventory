import {useEffect,useState,type FormEvent} from 'react'
import type {RecordRow,Send,Staff,Stock} from './api'
import {Button,Card,Field,Input} from './ui'
import {draftTerms,movementKinds,permissionNames} from './domain'
import {NotificationSettings} from './notifications'
import {SiteChecks} from './site-checks'
import {Extras} from './extras'
export type WorkflowProps={staff:Staff;api:Send;rows:RecordRow[];save:(task:()=>Promise<unknown>)=>Promise<boolean>}
const nav=['Overview','Catalogue','Movements','Requests','People','Sites','Purchasing','Import and reports','Settings'] as const
type Page=typeof nav[number]
export const can=(staff:Staff,...permissions:string[])=>staff.superadmin||permissions.some(p=>staff.permissions.includes(p))
export function Options({rows,label='Select'}:{rows:RecordRow[];label?:string}){return <><option value="">{label}</option>{rows.map(r=><option key={r.id} value={r.id}>{r.data.name||r.data.tag||r.id}{r.data.sku?' · '+r.data.sku:''}</option>)}</>}
export const group=(rows:RecordRow[],kind:string)=>rows.filter(r=>r.kind===kind)
const names:Record<string,string>={receive:'Receive stock',issue:'Issue to employee',return:'Return for inspection',clear:'Clear inspection',discard:'Discard from inspection',consume:'Consume',increase:'Count increase',decrease:'Count decrease',transfer:'Transfer',lost:'Lost',damaged:'Damaged without return'}
export function Workspace({staff,api}:{staff:Staff;api:Send}){
 const [tab,setTab]=useState<Page>('Overview'),[rows,setRows]=useState<RecordRow[]>([]),[stock,setStock]=useState<Stock[]>([]),[history,setHistory]=useState<any[]>([]),[message,setMessage]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const stockAccess=can(staff,'inventory','issue','purchasing','sites')
 async function refresh(){
  const [records,balances,entries]=await Promise.all([api<RecordRow[]>('records'),stockAccess?api<Stock[]>('stock'):Promise.resolve([]),can(staff,'inventory','issue')?api<any[]>('movements'):Promise.resolve([])])
  setRows(records);setStock(balances);setHistory(entries)
 }
 useEffect(()=>{const load=()=>{if(navigator.onLine)void refresh().catch(e=>setError(e.message))};load();window.addEventListener('online',load);return()=>window.removeEventListener('online',load)},[staff.id])
 async function save(task:()=>Promise<unknown>){
  setBusy(true);setError('');setMessage('')
  try{await task();setMessage('Saved.');try{await refresh()}catch{setError('Saved. Refresh this page to load the updated records.')}return true}
  catch(e){setError((e as Error).message);return false}finally{setBusy(false)}
 }
 const props={staff,api,rows,save}
 const pages=nav.filter(p=>p==='Overview'||(p==='Catalogue'&&stockAccess)||(p==='Movements'&&can(staff,'inventory','issue','purchasing'))||(p==='Requests'&&can(staff,'approve','issue'))||(p==='People'&&can(staff,'people','issue','approve'))||(p==='Sites'&&can(staff,'sites','check'))||(p==='Purchasing'&&can(staff,'purchasing'))||(p==='Import and reports'&&can(staff,'import','export','retention'))||(p==='Settings'&&can(staff,'admin')))
 const items=group(rows,'item'),pending=group(rows,'request').filter(r=>r.data.status==='pending'),approved=group(rows,'request').filter(r=>['approved','partial'].includes(r.data.status))
 const low=stockAccess?items.filter(r=>r.data.threshold>0&&stock.filter(s=>s.item===r.id&&group(rows,'location').some(l=>l.id===s.location)).reduce((sum,s)=>sum+s.available,0)<=r.data.threshold):[]
 const label=(id:string)=>rows.find(r=>r.id===id)?.data.name||id
 return <><h1>Inventory workspace</h1><a href="/request">Employee uniform request form</a><nav aria-label="Inventory sections">{pages.map(p=><Button key={p} aria-current={tab===p?'page':undefined} className={tab===p?'':'secondary'} onClick={()=>setTab(p)}>{p}</Button>)}</nav>
 <div aria-live="polite">{error&&<p className="error">{error}</p>}{message&&<p className="note">{message}</p>}</div><div aria-busy={busy}>
 {tab==='Overview'&&<><NotificationSettings api={api}/><div className="stats">{can(staff,'approve','issue')&&<><Card><p>Pending requests</p><p className="stat">{pending.length}</p></Card><Card><p>Awaiting issue</p><p className="stat">{approved.length}</p></Card></>}{stockAccess&&<><Card><p>Low-stock SKUs</p><p className="stat">{low.length}</p></Card><Card><p>Items awaiting inspection</p><p className="stat">{stock.reduce((n,s)=>n+s.inspection,0)}</p></Card></>}</div>
 {low.length>0&&<Card><h2>Low stock</h2>{low.map(i=><p key={i.id}>{i.data.name} · {i.data.size} · {i.data.sku}</p>)}</Card>}
 {group(rows,'check').some(r=>r.data.lines.some((l:any)=>l.status!=='present'))&&<Card><h2>Site check exceptions</h2>{group(rows,'check').filter(r=>r.data.lines.some((l:any)=>l.status!=='present')).slice(0,8).map(r=><p key={r.id}>{label(r.data.site)} · {new Date(r.data.checked).toLocaleString('en-CA',{timeZone:'America/Edmonton'})}</p>)}</Card>}</>}
 {tab==='Catalogue'&&<Catalogue {...props} stock={stock}/>}
 {tab==='Movements'&&<><Movement {...props}/><Card><h2>Movement history</h2>{history.map(h=><p key={h.id} className="row">{names[h.kind]} · {label(h.item)} × {h.quantity} · {label(h.location)}{h.destination?' → '+label(h.destination):''}{h.employee?' · '+label(h.employee):''} · {h.details.reason}</p>)}</Card></>}
 {tab==='People'&&<><Editor {...props} kind="employee" editable={can(staff,'people')}/><Card><h2>Employee issue history</h2>{history.filter(h=>h.employee).map(h=><p key={h.id} className="row">{label(h.employee)} · {names[h.kind]} · {label(h.item)} × {h.quantity} · {new Date(h.created_at).toLocaleString('en-CA',{timeZone:'America/Edmonton'})}</p>)}</Card></>}
 {tab==='Requests'&&<Card><h2>Uniform requests</h2>{group(rows,'request').map(r=><div className="row" key={r.id}><h3>{r.data.name} · {r.data.status}</h3><p>{r.data.phone} · Signed {r.data.signature}</p>{r.data.lines.map((l:any)=><p key={l.item}>{label(l.item)} · {r.data.issued?.[l.item]||0} of {l.quantity} issued</p>)}{r.data.status==='pending'&&can(staff,'approve')&&<form onSubmit={e=>{e.preventDefault();const data=new FormData(e.currentTarget);void save(()=>api('requests/'+r.id,{status:'approved',employee:data.get('employee')}))}}><Field label="Verified employee"><select name="employee" required><Options rows={group(rows,'employee')}/></select></Field><Button>Approve</Button><Button type="button" className="secondary" onClick={()=>void save(()=>api('requests/'+r.id,{status:'declined'}))}>Decline</Button></form>}</div>)}</Card>}
 {tab==='Sites'&&<>{can(staff,'sites')&&<Editor {...props} kind="site"/>}<SiteChecks {...props}/></>}
 {tab==='Purchasing'&&<><Editor {...props} kind="supplier"/><Orders {...props}/></>}
 {tab==='Import and reports'&&<Extras {...props}/>}
 {tab==='Settings'&&<Accounts {...props}/>}</div></>
}
type Kind='item'|'location'|'manufacturer'|'reason'|'employee'|'site'|'supplier'|'asset'
const fields:Record<Kind,string[]>={item:['name','sku','size','manufacturer','category','threshold','requestable','serialized'],location:['name','type'],manufacturer:['name'],reason:['name'],employee:['name','phone','number','group','ended'],site:['name','checklist'],supplier:['name','email','phone','notes'],asset:['tag','item','serial']}
const captions:Record<string,string>={name:'Name',sku:'SKU',number:'Employee number',ended:'Employment end date',phone:'Phone',serial:'Serial number',item:'SKU',requestable:'Available on request form',serialized:'Track individual assets',checklist:'Checklist, one item per line',threshold:'Low stock threshold',tag:'Asset tag'}
function Editor({kind,rows,api,save,editable=true,filter=''}:WorkflowProps&{kind:Kind;editable?:boolean;filter?:string}){
 const [editing,setEditing]=useState<RecordRow|null>(null)
 const data=editing?.data||{}
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const form=e.currentTarget,values=new FormData(form),next:Record<string,unknown>={}
  for(const k of fields[kind]){
   const v=String(values.get(k)||'').trim()
   next[k]=k==='checklist'?v.split('\n').map(x=>x.trim()).filter(Boolean):k==='threshold'?Number(v):['requestable','serialized'].includes(k)?values.has(k):k==='ended'?v||null:v
  }
  if(await save(()=>api('records/'+kind,{id:editing?.id,data:next}))){form.reset();setEditing(null)}
 }
 return <Card><h2>{({item:'Catalogue',location:'Stock locations',manufacturer:'Manufacturers',reason:'Return reasons',employee:'Employees',site:'Sites and checklists',supplier:'Suppliers',asset:'Serialized assets'})[kind]}</h2>
 {editable&&<details open={editing?true:undefined}><summary>{editing?'Edit record':'Add record'}</summary><form key={editing?.id||kind} onSubmit={submit}><div className="grid2">{fields[kind].map(k=><Field key={k} label={captions[k]||k[0].toUpperCase()+k.slice(1)}>
 {k==='checklist'?<textarea name={k} required rows={4} defaultValue={data[k]?.join('\n')}/>:k==='manufacturer'||k==='item'||k==='category'||k==='type'?<select name={k} defaultValue={data[k]||''} required={k!=='manufacturer'}>{k==='item'?<Options rows={group(rows,'item')}/>:<><option value="">Select</option>{(k==='manufacturer'?group(rows,'manufacturer').map(r=>r.data.name):k==='category'?['uniform','office','it','site']:['room','shelf','bin']).map(v=><option key={v}>{v}</option>)}</>}</select>:<Input name={k} required={['name','sku','tag'].includes(k)} type={k==='ended'?'date':k==='threshold'?'number':['requestable','serialized'].includes(k)?'checkbox':'text'} min={k==='threshold'?0:undefined} defaultChecked={['requestable','serialized'].includes(k)&&data[k]===true} defaultValue={['requestable','serialized'].includes(k)?undefined:data[k]??(k==='threshold'?0:'')}/>}
 </Field>)}</div><Button>Save {kind}</Button>{editing&&<Button type="button" className="secondary" onClick={()=>setEditing(null)}>Cancel edit</Button>}</form></details>}
 {group(rows,kind).filter(r=>!filter||[r.data.name,r.data.sku,r.data.tag,r.data.size].some(v=>String(v||'').toLowerCase().includes(filter.toLowerCase()))).map(r=><div className="row" key={r.id}><strong>{r.data.name||r.data.tag}</strong> {r.data.sku} {r.data.size} {r.data.status}{editable&&kind!=='asset'&&<Button className="secondary" onClick={()=>setEditing(r)}>Edit</Button>}</div>)}</Card>
}
function Catalogue(props:WorkflowProps&{stock:Stock[]}){
 const [filter,setFilter]=useState(''),[tag,setTag]=useState(''),[label,setLabel]=useState(''),[scanError,setScanError]=useState('')
 async function printLabel(id:string,name:string){
  setScanError('')
  try{const qr=await import('qrcode'),{jsPDF}=await import('jspdf');const pdf=new jsPDF({unit:'mm',format:[75,46],orientation:'landscape'});pdf.addImage(await qr.toDataURL(id),'PNG',5,4,34,34);pdf.setFontSize(10);pdf.text(pdf.splitTextToSize(name,31),40,12);pdf.save('inventory-label.pdf')}catch(e){setScanError((e as Error).message)}
 }
 async function readPhoto(file:File){
  try{const {default:jsQR}=await import('jsqr');const image=await createImageBitmap(file);const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;const context=canvas.getContext('2d')!;context.drawImage(image,0,0);image.close();const data=context.getImageData(0,0,canvas.width,canvas.height);const result=jsQR(data.data,data.width,data.height);if(!result)throw new Error('No QR label found. Try entering the code manually.');setFilter(result.data);setTag(result.data);setScanError('')}catch(e){setScanError((e as Error).message)}
 }
 const matches=props.rows.filter(r=>['item','location','asset'].includes(r.kind)&&(!filter||[r.data.name,r.data.sku,r.data.tag,r.id].some(v=>String(v||'').toLowerCase().includes(filter.toLowerCase()))))
 return <><Card><h2>Find stock and print labels</h2><Field label="Search SKU, name, asset tag or label ID"><Input value={filter} onChange={e=>setFilter(e.target.value)}/></Field><Field label="Scan a QR label from a photo"><Input type="file" accept="image/*" capture="environment" onChange={e=>{const f=e.target.files?.[0];if(f)void readPhoto(f)}}/></Field>{scanError&&<p className="error">{scanError}</p>}
 <div className="table"><table><thead><tr><th>Record</th><th>Code</th><th>Available / Inspection</th><th>Label</th></tr></thead><tbody>{matches.map(r=>{const balances=props.stock.filter(s=>s.item===r.id||s.location===r.id);return <tr key={r.id}><td>{r.data.name||r.data.tag} {r.data.size}</td><td>{r.data.sku||r.data.tag||r.id}</td><td>{balances.reduce((n,s)=>n+s.available,0)} / {balances.reduce((n,s)=>n+s.inspection,0)}</td><td><Button className="secondary" onClick={()=>void printLabel(r.id,[r.data.name||r.data.tag,r.data.sku,r.data.size].filter(Boolean).join(' · '))}>PDF label</Button></td></tr>})}</tbody></table></div></Card>
 {can(props.staff,'inventory')&&(['item','location','manufacturer','reason','asset'] as const).map(k=><Editor key={k} {...props} kind={k} filter={k==='item'&&filter!==tag?filter:''}/>)}</>
}
function Movement(props:WorkflowProps){
 const {rows,staff,api,save}=props,[kind,setKind]=useState(''),[requestId,setRequestId]=useState('')
 const locations=rows.filter(r=>r.kind==='location'||r.kind==='site'),terms=group(rows,'terms').find(r=>!r.closed_at),request=rows.find(r=>r.id===requestId)
 const employee=['issue','return','lost','damaged'].includes(kind)
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const form=e.currentTarget,f=new FormData(form),payload:Record<string,unknown>={id:crypto.randomUUID(),kind,quantity:Number(f.get('quantity')),terms:kind==='issue'?terms?.id:undefined,accepted:f.has('accepted')}
  for(const key of ['item','location','destination','employee','request','order','asset','reason','condition','signature'])if(f.get(key))payload[key]=f.get(key)
  if(request)payload.employee=request.data.employee
  if(await save(()=>api('movements',payload))){form.reset();setKind('');setRequestId('')}
 }
 return <Card><h2>Record stock movement</h2><form onSubmit={submit}><div className="grid2"><Field label="Movement"><select value={kind} required onChange={e=>{setKind(e.target.value);setRequestId('')}}><option value="">Select</option>{movementKinds.filter(k=>employeeKinds(k)?can(staff,'issue'):k==='receive'?can(staff,'inventory','purchasing'):can(staff,'inventory')).map(k=><option value={k} key={k}>{names[k]}</option>)}</select></Field>
 {kind==='issue'&&<Field label="Approved request (optional)"><select name="request" value={requestId} onChange={e=>setRequestId(e.target.value)}><option value="">Direct issue</option>{group(rows,'request').filter(r=>['approved','partial'].includes(r.data.status)).map(r=><option key={r.id} value={r.id}>{r.data.name}</option>)}</select></Field>}
 <Field label="SKU"><select name="item" required><Options rows={group(rows,'item').filter(i=>!request||request.data.lines.some((l:any)=>l.item===i.id))}/></select></Field><Field label="Location"><select name="location" required><Options rows={locations}/></select></Field>
 {kind==='transfer'&&<Field label="Destination"><select name="destination" required><Options rows={locations}/></select></Field>}
 {kind==='transfer'&&can(staff,'issue','people')&&<Field label="Guard assignment (optional)"><select name="employee"><Options rows={group(rows,'employee')} label="Shared site stock"/></select></Field>}
 {employee&&!request&&<Field label="Employee"><select name="employee" required><Options rows={group(rows,'employee')}/></select></Field>}
 {kind==='receive'&&can(staff,'purchasing')&&<Field label="Purchase order"><select name="order" required={!can(staff,'inventory')}><option value="">No purchase order</option>{group(rows,'order').filter(r=>!r.closed_at).map(r=><option key={r.id} value={r.id}>{r.id.slice(0,8).toUpperCase()}</option>)}</select></Field>}
 <Field label="Asset tag (optional)"><select name="asset"><Options rows={group(rows,'asset')} label="Quantity stock"/></select></Field>
 <Field label="Quantity"><Input name="quantity" type="number" required min={1} defaultValue={1}/></Field><Field label="Reason"><Input name="reason" list="movement-reasons" required/><datalist id="movement-reasons">{group(rows,'reason').map(r=><option key={r.id} value={r.data.name}/>)}</datalist></Field>
 {['return','lost','damaged'].includes(kind)&&<Field label="Condition"><Input name="condition" required/></Field>}</div>
 {kind==='issue'&&(terms?<><p>{terms.data.body}</p><label><input type="checkbox" name="accepted" required/>I have reviewed the item list and agree to these terms.</label><Field label="Employee’s typed name"><Input name="signature" required/></Field></>:<p className="error">Publish approved terms before issuing stock.</p>)}
 <Button disabled={!kind||(kind==='issue'&&!terms)}>Post movement</Button></form></Card>
}
function employeeKinds(k:string){return ['issue','return','lost','damaged'].includes(k)}
function Orders({rows,api,save}:WorkflowProps){
 const [lines,setLines]=useState(1),items=group(rows,'item')
 return <Card><h2>Purchase orders</h2><form onSubmit={e=>{e.preventDefault();const form=e.currentTarget,f=new FormData(form);void save(()=>api('records/order',{data:{supplier:f.get('supplier'),lines:Array.from({length:lines},(_,i)=>({item:f.get('item-'+i),quantity:Number(f.get('qty-'+i))}))}})).then(ok=>{if(ok){form.reset();setLines(1)}})}}><Field label="Supplier"><select name="supplier" required><Options rows={group(rows,'supplier')}/></select></Field>
 {Array.from({length:lines},(_,i)=><div className="grid2" key={i}><Field label="SKU"><select name={'item-'+i} required><Options rows={items}/></select></Field><Field label="Quantity"><Input name={'qty-'+i} type="number" min={1} required defaultValue={1}/></Field></div>)}
 <Button type="button" className="secondary" onClick={()=>setLines(n=>Math.min(n+1,50))}>Add line</Button><Button>Create order</Button></form>
 {group(rows,'order').map(r=><div className="row" key={r.id}><h3>PO {r.id.slice(0,8).toUpperCase()} · {r.data.status||'open'}</h3>{r.data.lines.map((l:any,i:number)=><p key={i}>{items.find(x=>x.id===l.item)?.data.name||l.item} · {r.data.received?.[l.item]||0}/{l.quantity} received</p>)}<Button className="secondary" onClick={()=>void import('jspdf').then(({jsPDF})=>{const pdf=new jsPDF();pdf.text('Guardium Security · Purchase order '+r.id.slice(0,8).toUpperCase(),15,20);pdf.text('Supplier: '+(rows.find(x=>x.id===r.data.supplier)?.data.name||''),15,30);let y=44;for(const l of r.data.lines){if(y>270){pdf.addPage();y=20}pdf.text((items.find(x=>x.id===l.item)?.data.name||l.item)+' × '+l.quantity,15,y);y+=8}pdf.save('purchase-order.pdf')})}>Download PDF</Button>{!r.closed_at&&<Button className="secondary" onClick={()=>void save(()=>api('orders/'+r.id+'/cancel',{}))}>Cancel remainder</Button>}</div>)}</Card>
}
function Accounts({api,rows,save,staff}:WorkflowProps){
 const [accounts,setAccounts]=useState<any[]>([]),[id,setId]=useState(''),[err,setErr]=useState(''),[temporary,setTemporary]=useState<{password:string;expiresAt:string}|null>(null)
 const selected=accounts.find(r=>r.id===id)
 const load=()=>void api<any[]>('accounts').then(setAccounts).catch(e=>setErr(e.message))
 useEffect(()=>{if(staff.superadmin)load()},[staff.superadmin])
 return <>{staff.superadmin&&<Card><h2>Staff accounts and permissions</h2>{err&&<p className="error">{err}</p>}<Field label="Account"><select value={id} onChange={e=>{setTemporary(null);setId(e.target.value)}}><option value="">Create new staff account</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.email}{a.active?'':' (disabled)'}</option>)}</select></Field>
 <form key={id} onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);setTemporary(null);void save(async()=>{const result=await api<{temporaryPassword?:string;expiresAt?:string}>('accounts',{id:id||undefined,email:f.get('email'),active:f.has('active'),permissions:f.getAll('permissions'),sites:f.getAll('sites')});if(result.temporaryPassword&&result.expiresAt)setTemporary({password:result.temporaryPassword,expiresAt:result.expiresAt})}).then(ok=>{if(ok)load()})}}><Field label="Work email"><Input type="email" required name="email" readOnly={!!id} defaultValue={selected?.email}/></Field><label><input type="checkbox" name="active" defaultChecked={selected?.active??true}/>Account active</label><div className="grid2"><fieldset><legend>Permissions</legend>{permissionNames.map(p=><label className="block" key={p}><input type="checkbox" name="permissions" value={p} defaultChecked={selected?.permissions.includes(p)}/>{p}</label>)}</fieldset><fieldset><legend>Assigned sites</legend>{group(rows,'site').map(r=><label className="block" key={r.id}><input type="checkbox" name="sites" value={r.id} defaultChecked={selected?.sites.includes(r.id)}/>{r.data.name}</label>)}</fieldset></div><Button>{id?'Save access':'Create account'}</Button></form>{temporary&&<aside className="note"><h3>Temporary password</h3><p><code>{temporary.password}</code></p><p>Share it privately with this staff member. Expires {new Date(temporary.expiresAt).toLocaleString('en-CA',{timeZone:'America/Edmonton'})} Alberta time.</p><Button className="secondary" onClick={()=>setTemporary(null)}>Hide password</Button></aside>}{selected?.active&&!selected?.superadmin&&<Button className="secondary" onClick={()=>{setTemporary(null);void save(async()=>{const result=await api<{temporaryPassword:string;expiresAt:string}>('accounts/'+id+'/temporary-password',{});setTemporary({password:result.temporaryPassword,expiresAt:result.expiresAt})})}}>Reissue temporary password</Button>}{selected?.active&&!selected?.superadmin&&<form key={'recover-'+id} onSubmit={e=>{e.preventDefault();void save(()=>api('accounts/'+id+'/recover-mfa',{identityVerified:true}))}}><label><input type="checkbox" required/>I verified this staff member’s identity outside the app.</label><Button className="secondary">Reset authenticators</Button></form>}</Card>}
 <Card><h2>Issue terms</h2><form onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);void save(()=>api('records/terms',{data:{body:f.get('body')}}))}}><Field label="Terms shown during issue"><textarea name="body" required minLength={20} rows={8} defaultValue={group(rows,'terms').find(r=>!r.closed_at)?.data.body||draftTerms}/></Field><label><input type="checkbox" required/>Guardium has approved this wording for staff use.</label><p><Button>Publish terms version</Button></p></form></Card></>
}
