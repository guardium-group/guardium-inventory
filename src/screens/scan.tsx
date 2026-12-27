import {Component,lazy,Suspense,useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react'
import type {RecordRow} from '../api'
import {useWorkspace} from '../app/workspace-data'
import {can} from '../app/nav'
import {href,navigate,replaceParams} from '../app/router'
import {buttonClass,Field,Input} from '../ui'
import {Icon} from '../components/icons'
import {Scanner,loadDecoder,PROBLEM,type ScanState} from '../components/scanner'
import {Sheet} from '../components/ui/sheet'
import {AssetPanel,ItemPanel,LocationPanel} from '../components/record-panels'
import {Alert,PageHeader} from '../components/ui/kit'
import {ConfirmLink,ItemSearch,LinkPicker,codeChip,itemLabel} from '../components/link-barcode'
import {countBanner,receiveBanner} from '../lib/scan/banners'
import {SavedListBanner} from '../components/scan-list'
import {listKey} from '../lib/scan/list-store'
import {normaliseCode} from '../lib/scan/codes'
import {recordLabel} from '../lib/activity'
import {feedback,primeAudio} from '../lib/scan/feedback'
import {formatTime,itemBalances,resolveCode} from '../lib/inventory'
import {PrintLabels} from '../components/print-labels'

const open=(code:string,format?:string)=>replaceParams('scan',{code,format})

/** Count and Receive download on first use. A failed download is tagged, so the boundary below handles only that. */
class LoadFailed extends Error {}
const loadCount=()=>import('./count'),loadReceive=()=>import('./receive')
const Count=lazy(()=>loadCount().then(m=>({default:m.Count}),e=>{throw new LoadFailed(String(e))}))
const Receive=lazy(()=>loadReceive().then(m=>({default:m.Receive}),e=>{throw new LoadFailed(String(e))}))
const jobs={count:{name:'Count',title:'Count a location',Screen:Count},receive:{name:'Receive',title:'Receive a delivery',Screen:Receive}}

/** `job=count` and `job=receive` render only their own screen: two camera streams at once fail on iPhones. */
export function Scan({params}:{params:URLSearchParams}){
 const job=params.get('job')
 if(job==='count'||job==='receive'){const {name,title,Screen}=jobs[job];return <JobLoad key={job} name={name} title={title}><Screen/></JobLoad>}
 return <ScanHome params={params}/>
}

/** "Loading…" while a job's screen downloads, and a message if it can't be downloaded. Any other error passes on. */
class JobLoad extends Component<{name:string;title:string;children:ReactNode},{error:unknown}>{
 state:{error:unknown}={error:undefined}
 static getDerivedStateFromError(error:unknown){return {error}}
 render(){
  const {name,title,children}=this.props,{error}=this.state
  if(error===undefined)return <Suspense fallback={<div><PageHeader title={title}/><p role="status" className="text-[14px] text-muted">Loading…</p></div>}>{children}</Suspense>
  if(!(error instanceof LoadFailed))throw error
  // A failed module download isn't retried by import() itself, so Try again reloads the app.
  return <div>
   <PageHeader title={title} actions={<button type="button" className={buttonClass('outline')} onClick={()=>navigate('scan')}><Icon name="left"/>Back</button>}/>
   <Alert tone="error" live><span>{navigator.onLine?"Couldn't load "+name+'. Check your signal and try again.':name+' needs one visit with signal before it works offline.'}</span>
    <div className="mt-2"><button type="button" className={buttonClass('outline','sm','min-h-11')} onClick={()=>location.reload()}>Try again</button></div>
   </Alert>
  </div>
 }
}

function ScanHome({params}:{params:URLSearchParams}){
 const {rows,stock,staff,notify,status,online,lastLoaded,failed,refresh}=useWorkspace()
 const code=params.get('code')||'',format=params.get('format')||'',linkId=params.get('link')||'',[camera,setCamera]=useState<ScanState>('starting'),[typed,setTyped]=useState(''),[photoError,setPhotoError]=useState(''),[busy,setBusy]=useState(false),[pending,setPending]=useState<string|null>(null),[picking,setPicking]=useState(false),[checked,setChecked]=useState('')
 const asked=useRef('')
 const fileRef=useRef<HTMLInputElement>(null),typeRef=useRef<HTMLFormElement>(null)
 const result=code?resolveCode(code,rows):null
 const row=result&&result.kind!=='unknown'?result.row:null
 const canLink=can(staff,'inventory'),linkItem=linkId?rows.find(r=>r.kind==='item'&&r.id===linkId)??null:null
 // cantTry: no signal, so no re-check is attempted. After an attempt, a failed records load decides what to show.
 const cantTry=!online||status==='offline',failedCheck=!!code&&checked===code&&(status==='error'||failed.includes('records')),offline=cantTry||failedCheck
 const checking=!!code&&result?.kind==='unknown'&&(status==='loading'||(!cantTry&&checked!==code))
 const close=()=>{setPicking(false);replaceParams('scan',linkId?{link:linkId}:{})}
 // Refresh once for an unknown code (another phone may have just linked it) before saying so.
 useEffect(()=>{
  if(!code){asked.current='';setChecked('');return}
  if(result?.kind!=='unknown'||status==='loading'||cantTry||asked.current===code)return
  asked.current=code;void refresh().catch(()=>{}).finally(()=>setChecked(code))
 })
 function got(c:string,fmt?:string){
  if(!linkItem)return open(c,fmt)
  const r=resolveCode(c,rows)
  if(r.kind==='unknown')setPending(c)
  else if(r.kind==='item'&&r.row.id===linkItem.id)notify('success','That barcode is already linked to this item.')
  else notify('error','Already linked to '+recordLabel(r.kind,r.row.id,r.row.data))
 }
 const typeInstead=()=>{close();setTimeout(()=>typeRef.current?.querySelector('input')?.focus(),150)}
 const [printing,setPrinting]=useState<RecordRow|null>(null)
 const printButton=(r:RecordRow)=><button type="button" className={buttonClass('outline')} onClick={()=>setPrinting(r)}><Icon name="printer"/>Print label</button>
 const back=()=>history.length>1?history.back():navigate('overview')
 function find(e:FormEvent){e.preventDefault();const c=normaliseCode(typed);if(c){setPhotoError('');got(c);setTyped('')}}
 async function photo(file:File|undefined){
  if(!file)return
  setBusy(true);setPhotoError('')
  try{
   const image=await createImageBitmap(file)
   const reads=await (await loadDecoder()).detect(image).finally(()=>image.close())
   if(!reads.length)return setPhotoError('No barcode or QR code found in that photo. Try again closer, or type the code.')
   const first=reads[0],c=normaliseCode(first.rawValue,first.format)
   if(c===null){feedback('problem');return setPhotoError(PROBLEM)}
   feedback('good');got(c,first.format)
  }catch{setPhotoError('No barcode or QR code found in that photo. Try again closer, or type the code.')}
  finally{setBusy(false);if(fileRef.current)fileRef.current.value=''}
 }
 return <div onPointerDown={primeAudio}>
  <PageHeader title="Scan" description="Scan a label or a product barcode, or type the code." actions={<button type="button" onClick={back} className={buttonClass('outline')}><Icon name="left"/>Back</button>}/>
  <JobBar/>
  <SavedListBanner storageKey={listKey.count(staff.id)} job="count" describe={countBanner}/>
  <SavedListBanner storageKey={listKey.receive(staff.id)} job="receive" describe={receiveBanner}/>
  <div className="grid gap-5 lg:grid-cols-[minmax(0,520px)_1fr]">
   <div>
    {camera==='blocked'&&<>
     <Alert tone="warning" title="The camera is blocked for this app.">Allow camera access, then come back. You can type the code under the label meanwhile.</Alert>
     <details open className="mt-4 text-[13.5px]"><summary className="min-h-11 cursor-pointer py-2.5 font-semibold">How to allow the camera</summary>
      <p className="mt-1"><b>iPhone:</b> Settings → Apps → Safari → Camera → Allow.</p>
      <p className="mt-1"><b>Android:</b> in Chrome, tap the icon left of the address → Permissions → Camera → Allow.</p>
     </details>
    </>}
    {camera==='unavailable'&&<Alert tone="warning">No camera is available on this device. Type the code instead.</Alert>}
    {camera==='failed'&&<Alert tone="warning">The scanner couldn’t load. Check your signal, then open Scan again. You can type the code meanwhile.</Alert>}
    {linkItem&&<Alert tone="info" className="mb-3" action={<button type="button" className={buttonClass('outline','sm')} onClick={()=>replaceParams('scan',{})}>Cancel</button>}>Scan the manufacturer barcode for <b>{itemLabel(linkItem)}</b></Alert>}
    <Scanner paused={!!code||!!pending} onState={setCamera} onRead={r=>got(r.code,r.format)}/>
    <form ref={typeRef} onSubmit={find} className="mt-4">
     <Field label="Code"><Input value={typed} onChange={e=>setTyped(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} className="font-mono"/></Field>
     <p className="mt-1 text-[13px] text-muted">The value printed under the barcode, a SKU, or an asset tag.</p>
     <div className="mt-3 flex gap-2">
      <button type="submit" className={buttonClass('primary','md','flex-1')}>Find</button>
      <label className={buttonClass('outline','md','flex-1 focus-within:ring-2 focus-within:ring-ink')}>
       <Icon name="scan"/>{busy?'Reading…':'Take a photo'}
       <input ref={fileRef} type="file" accept="image/*" capture="environment" className="sr-only" onChange={e=>void photo(e.target.files?.[0])}/>
      </label>
     </div>
    </form>
    {photoError&&<Alert tone="error" live className="mt-3">{photoError}</Alert>}
   </div>
  </div>
  {row?.kind==='item'&&<ItemPanel item={row} onClose={close} footer={<>{can(staff,'inventory','issue','purchasing')&&<button type="button" className={buttonClass('primary')} onClick={()=>navigate('movements',{item:row.id,location:itemBalances(row.id,stock,rows).filter(b=>b.kind==='location')[0]?.location})}><Icon name="swap"/>Record a movement</button>}{canLink&&<button type="button" className={buttonClass('outline')} onClick={()=>replaceParams('scan',{link:row.id})}><Icon name="link"/>Link barcode</button>}{printButton(row)}</>}/>}
  {row?.kind==='location'&&<LocationPanel location={row} onClose={close} footer={<>{printButton(row)}<a className={buttonClass('outline')} href={href('catalogue',{location:row.id})}>View in catalogue</a></>}/>}
  {row?.kind==='asset'&&<AssetPanel asset={row} onClose={close} footer={printButton(row)}/>}
  {printing&&<PrintLabels rows={[printing]} onClose={()=>setPrinting(null)}/>}
  {result?.kind==='unknown'&&!picking&&<Sheet open onOpenChange={o=>{if(!o)close()}} title={checking?'Checking this code…':offline?"Couldn't check this code":'Not recognised'} chip={codeChip(code,format)} subtitle={checking?undefined:offline?<>{status==='error'||failed.includes('records')?'The records didn’t load.':"You're offline."}{lastLoaded?<> It isn't in the data loaded at {formatTime(lastLoaded)}.</>:null}</>:<>{canLink?'No item, location or asset uses this code yet. Checked again with the latest data.':'No item or location uses this code yet.'}</>}
   footer={checking?undefined:offline?<><button type="button" className={buttonClass('outline')} onClick={typeInstead}>Type it instead</button><button type="button" className={buttonClass('primary')} onClick={close}>Scan again</button></>:canLink?undefined:<button type="button" className={buttonClass('outline','md','w-full')} onClick={close}>Scan again</button>}>
   {checking?<p className="px-5 py-4 text-[14px] text-muted" role="status">Looking it up in the latest records.</p>:offline?<p className="px-5 py-4 text-[14px] text-muted">Type the code again when you’re back online, or scan another label.</p>:canLink?<div className="px-5 py-4">
    <Alert tone="info">If this is the manufacturer's barcode on a product you stock, link it once and every phone will recognize it from then on.</Alert>
    <p className="mt-4 text-[12px] font-semibold uppercase tracking-wide text-muted">Code read</p>
    <p className="mt-1 font-mono text-[22px] tracking-wider">{code}</p>
    <div className="mt-5 flex flex-col gap-2"><button type="button" className={buttonClass('primary')} onClick={()=>setPicking(true)}><Icon name="link"/>Link to an item</button><button type="button" className={buttonClass('outline')} onClick={typeInstead}>Type it instead</button><button type="button" className={buttonClass('outline')} onClick={close}>Scan again</button></div>
   </div>:<div className="px-5 py-4">
    <Alert tone="warning"><b>Ask an inventory manager to link this barcode.</b> Until then, find the item by searching.</Alert>
    <ItemSearch className="mt-4" rows={rows} onPick={r=>open(normaliseCode(String(r.data.sku))||r.id)}/>
   </div>}
  </Sheet>}
  {picking&&result?.kind==='unknown'&&<LinkPicker code={code} rows={rows} onClose={()=>setPicking(false)} onLinked={()=>{setPicking(false);open(code)}}/>}
  {pending&&linkItem&&<ConfirmLink code={pending} item={linkItem} onCancel={()=>setPending(null)} onLinked={()=>{const c=pending;setPending(null);replaceParams('scan',{code:c})}}/>}
 </div>
}

/** Jobs that start from the Scan page: Count for inventory staff, Receive for inventory or purchasing staff. */
function JobBar(){
 const {staff}=useWorkspace()
 const count=can(staff,'inventory'),receive=can(staff,'inventory','purchasing')
 // Start downloading the screens this person can open. The service worker stores them, so Count and Receive open offline later.
 useEffect(()=>{
  if(count)void loadCount().catch(()=>{})
  if(receive)void loadReceive().catch(()=>{})
 },[count,receive])
 if(!count&&!receive)return null
 return <div className="mb-4 flex flex-wrap gap-2">
  {count&&<button type="button" className={buttonClass('outline','md','min-h-11')} onClick={()=>navigate('scan',{job:'count'})}><Icon name="package"/>Count</button>}
  {receive&&<button type="button" className={buttonClass('outline','md','min-h-11')} onClick={()=>navigate('scan',{job:'receive'})}><Icon name="truck"/>Receive</button>}
 </div>
}
