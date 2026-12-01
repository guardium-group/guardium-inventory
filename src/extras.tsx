import {useEffect,useState} from 'react'
import {Button,Card,Field,Input} from './ui'
import {can,type WorkflowProps} from './workspace'
type Entry={section:string;name:string;phone:string;row:number}
type Expiry={id:string;kind:string;expires:string;hold:boolean}
export function Extras({staff,api,save}:WorkflowProps){
 const [entries,setEntries]=useState<Entry[]>([]),[selected,setSelected]=useState<number[]>([]),[batch,setBatch]=useState(''),[detail,setDetail]=useState(''),[expiry,setExpiry]=useState<Expiry[]>([]),[exportKind,setExportKind]=useState('check')
 function refresh(){if(can(staff,'retention'))void api<Expiry[]>('expiry').then(setExpiry).catch(e=>setDetail(e.message))}
 useEffect(refresh,[])
 async function inspect(file:File){
  setEntries([]);setSelected([]);setDetail('')
  if(file.size>5_000_000){setDetail('Use an XLSX workbook smaller than 5 MB.');return}
  try{
   const reader=await import('read-excel-file/browser')
   const cells=await reader.readSheet(file,'UNIFORM')
   const v=(x:unknown)=>String(x??'').trim()
   let section='',header=false
   const parsed:Entry[]=[]
   cells.forEach((r,i)=>{
    if(v(r[0]).startsWith('Uniform -')){section=v(r[0]).slice(10).trim();header=false;return}
    const name=v(r[1])
    if(['guard name','guard'].includes(name.toLowerCase())){header=true;return}
    if(section&&header&&name&&!name.startsWith('NOTE:'))parsed.push({section,name,phone:v(r[2]),row:i+1})
   })
   if(!parsed.length)throw new Error('No staff rows found in UNIFORM.')
   const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer())
   setBatch(Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join(''))
   setEntries(parsed);setDetail('Select the staff records to import. Verify uniform quantities separately against actual employee assignments and inventory counts.')
  }catch(e){setDetail((e as Error).message)}
 }
 async function download(kind:string,expiryOnly:boolean){
  setDetail('')
  try{
   const data=await api<{filename:string;csv:string}>('export',{kind,expiryOnly,includeGps:false})
   const url=URL.createObjectURL(new Blob([data.csv],{type:'text/csv;charset=utf-8'}))
   const a=document.createElement('a');a.href=url;a.download=data.filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
  }catch(e){setDetail((e as Error).message)}
 }
 return <><div role="status">{detail}</div>
 {can(staff,'import')&&<Card><h2>Review Excel employee import</h2><Field label="UNIFORM workbook"><Input type="file" accept=".xlsx" onChange={e=>{const f=e.target.files?.[0];if(f)void inspect(f)}}/></Field>
 {entries.map(r=>{const duplicate=entries.some(x=>x.row!==r.row&&(x.name.toLowerCase()===r.name.toLowerCase()||!!r.phone&&x.phone===r.phone));return <label className="row block" key={r.row}><input type="checkbox" checked={selected.includes(r.row)} onChange={e=>setSelected(e.target.checked?[...selected,r.row]:selected.filter(i=>i!==r.row))}/>Row {r.row} · {r.section} · {r.name} · {r.phone||'Phone missing'}{duplicate?' · Check possible duplicate':''}</label>})}
 {entries.length>0&&<Button disabled={!selected.length} onClick={()=>void save(()=>api('import/employees',{batch,entries:entries.filter(e=>selected.includes(e.row))})).then(ok=>{if(ok){setEntries([]);setSelected([])}})}>Import {selected.length} selected staff records</Button>}</Card>}
 {can(staff,'export')&&<Card><h2>Inventory and site exports</h2><Field label="Record type"><select value={exportKind} onChange={e=>setExportKind(e.target.value)}>{['employee','request','check','gps','movement','audit'].filter(kind=>kind!=='gps'||can(staff,'gps')).map(kind=><option key={kind} value={kind}>{kind}</option>)}</select></Field><Button onClick={()=>void download(exportKind,false)}>Download CSV</Button>{can(staff,'retention')&&<Button className="secondary" onClick={()=>void download(exportKind,true)}>Download records due within 30 days</Button>}</Card>}
 {can(staff,'retention')&&<Card><h2>Records near expiry</h2>{expiry.length===0&&<p>No records due within 30 days.</p>}{expiry.map(r=><div className="row" key={r.kind+r.id}>{r.kind} · {r.id} · {new Date(r.expires).toLocaleDateString('en-CA')} {r.hold?'· On hold':''}<Button className="secondary" onClick={()=>void save(()=>api('retention/hold',{id:r.id,kind:r.kind,hold:!r.hold})).then(ok=>{if(ok)refresh()})}>{r.hold?'Release hold':'Place hold'}</Button></div>)}</Card>}</>
}
