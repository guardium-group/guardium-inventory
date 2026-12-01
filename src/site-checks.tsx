import {useEffect,useRef,useState,type FormEvent} from 'react'
import {local} from './offline'
import type {RecordRow} from './api'
import {Button,Card,Field,Input} from './ui'
import type {WorkflowProps} from './workspace'
type GPS={lat:number;lon:number;accuracy:number}
type Line={name:string;status:string;quantity?:number;notes:string}
type Report={id:string;site:string;version:string;checked:string;lines:Line[];gps:GPS|null;reason:string}
const format=(v:string)=>new Date(v).toLocaleString('en-CA',{timeZone:'America/Edmonton'})
async function downloadReport(api:WorkflowProps['api'],report:RecordRow,title:string){
 const {records}=await api<{records:RecordRow[]}>('export',{kind:'check',id:report.id,expiryOnly:false,includeGps:false})
 if(!records.length)throw new Error('Report is no longer available.')
 const {jsPDF}=await import('jspdf')
 const pdf=new jsPDF(), data=records[0].data
 let y=18
 function write(text:string){for(const line of pdf.splitTextToSize(text,176) as string[]){if(y>275){pdf.addPage();y=18}pdf.text(line,16,y);y+=7}}
 write('Guardium Security | Site check')
 write(title+' | '+format(data.checked))
 for(const line of data.lines as Line[])write(line.name+' | '+line.status+(line.quantity===undefined?'':' | '+line.quantity)+(line.notes?' | '+line.notes:''))
 if(data.reason)write('Location unavailable: '+data.reason)
 pdf.save('site-check-'+report.id.slice(0,8)+'.pdf')
}
export function SiteChecks({staff,rows,api}:WorkflowProps){
 const [sites,setSites]=useState<RecordRow[]>([]),[selected,setSelected]=useState(''),[queue,setQueue]=useState<Report[]>([]),[status,setStatus]=useState(''),[gps,setGps]=useState<GPS|null>(null),[locating,setLocating]=useState(false),[saving,setSaving]=useState(false)
 const syncing=useRef(false)
 const key='checks:'+staff.id,siteKey='sites:'+staff.id
 const site=sites.find(s=>s.id===selected)
 const reports=rows.filter(r=>r.kind==='check')
 useEffect(()=>{void local<RecordRow[]>(siteKey).then(s=>{if(s)setSites(s)})},[siteKey])
 useEffect(()=>{if(rows.length){const available=rows.filter(r=>r.kind==='site');setSites(available);void local(siteKey,available)}},[rows,siteKey])
 async function sync(){
  if(syncing.current||saving)return
  syncing.current=true
  try{
   const reports=await local<Report[]>(key)||[]
   setQueue(reports)
   if(!navigator.onLine||!reports.length)return
   let remaining=[...reports]
   for(const report of reports){
    try{await api('checks',report);remaining=remaining.filter(r=>r.id!==report.id);await local(key,remaining);setQueue(remaining)}
    catch(e){setStatus('Saved on this device. Sync needs attention: '+(e as Error).message);return}
   }
   setStatus('Reports synced. Refresh to view the updated history.')
  }catch(e){setStatus('Unable to read device storage: '+(e as Error).message)}
  finally{syncing.current=false}
 }
 useEffect(()=>{const online=()=>void sync();online();window.addEventListener('online',online);return()=>window.removeEventListener('online',online)},[key,api])
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(!site||saving||syncing.current)return
  const form=e.currentTarget,f=new FormData(form),reason=String(f.get('reason')||'').trim()
  if(!gps&&!reason){setStatus('Enter a reason for submitting without GPS.');return}
  setSaving(true)
  const report:Report={id:crypto.randomUUID(),site:site.id,version:site.updated_at,checked:new Date().toISOString(),gps,reason,lines:site.data.checklist.map((name:string,i:number)=>({name,status:String(f.get('status-'+i)),quantity:f.get('quantity-'+i)?Number(f.get('quantity-'+i)):undefined,notes:String(f.get('notes-'+i)||'')}))}
  try{
   const pending=[...(await local<Report[]>(key)||[]),report]
   await local(key,pending);setQueue(pending);form.reset();setGps(null);setStatus('Report saved on this device.')
  }catch(e){setStatus('Could not save this report: '+(e as Error).message)}finally{setSaving(false)}
 }
 useEffect(()=>{if(queue.length&&!saving&&navigator.onLine)void sync()},[queue.length,saving])
 function location(){
  if(!navigator.geolocation){setStatus('Location is unavailable. Enter a reason.');return}
  setLocating(true);setGps(null)
  navigator.geolocation.getCurrentPosition(p=>{setGps({lat:p.coords.latitude,lon:p.coords.longitude,accuracy:p.coords.accuracy});setLocating(false);setStatus('Location captured for this report.')},()=>{setLocating(false);setStatus('Location unavailable. Enter a reason.')},{enableHighAccuracy:true,timeout:9000})
 }
 return <><Card><h2>Complete a site check</h2><p>Open this page online before going to a site to prepare your assigned checklists.</p>
 <Field label="Site"><select aria-label="Site" value={selected} onChange={e=>{setSelected(e.target.value);setGps(null)}}><option value="">Select site</option>{sites.map(s=><option key={s.id} value={s.id}>{s.data.name}</option>)}</select></Field>
 {site&&<form key={site.id} onSubmit={submit}>{site.data.checklist.map((name:string,i:number)=><fieldset className="row" key={i}><legend>{name}</legend><div className="grid2">
 <Field label="Status"><select aria-label={'Status for '+name} name={'status-'+i} defaultValue="" required><option value="">Choose status</option><option value="present">Present</option><option value="missing">Missing</option><option value="damaged">Damaged</option></select></Field>
 <Field label="Observed quantity (optional)"><Input name={'quantity-'+i} type="number" min={0}/></Field><Field label="Notes"><Input name={'notes-'+i} maxLength={250}/></Field></div></fieldset>)}
 <p>Guardium uses a single location reading to document the site check. You can submit without location if you give a reason. Contact the Guardium privacy contact to request access or correction.</p>
 <Button type="button" className="secondary" disabled={locating} onClick={location}>{gps?'Refresh location':'Capture location'}</Button>
 {!gps&&<Field label="Reason for submitting without GPS"><Input name="reason" required maxLength={250}/></Field>}
 <Button disabled={saving||locating}>Save report</Button></form>}
 <p role="status">{status}</p><p>{queue.length} awaiting sync</p>{queue.some(x=>Date.now()-Date.parse(x.checked)>604800000)&&<p className="error">At least one unsynced report is more than seven days old.</p>}{queue.length>0&&<Button className="secondary" onClick={()=>void sync()}>Sync now</Button>}</Card>
 <Card><h2>Check history</h2>{reports.map(r=><details className="row" key={r.id}><summary>{sites.find(s=>s.id===r.data.site)?.data.name||'Site'} · {format(r.data.checked)}</summary><p>Received {format(r.created_at)}</p>{r.data.lines.map((l:Line,i:number)=><p key={i}>{l.name} · {l.status}{l.quantity===undefined?'':' · '+l.quantity}{l.notes?' · '+l.notes:''}</p>)}{r.data.reason&&<p>Location unavailable: {r.data.reason}</p>}</details>)}</Card></>
}
