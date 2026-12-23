import {useRef,useState,type FormEvent} from 'react'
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
import {normaliseCode} from '../lib/scan/codes'
import {feedback,primeAudio} from '../lib/scan/feedback'
import {itemBalances,resolveCode} from '../lib/inventory'
import {labelText,printLabel} from '../lib/labels'

const open=(code:string)=>replaceParams('scan',{code})

export function Scan({params}:{params:URLSearchParams}){
 const {rows,stock,staff,notify}=useWorkspace()
 const code=params.get('code')||'',[camera,setCamera]=useState<ScanState>('starting'),[typed,setTyped]=useState(''),[photoError,setPhotoError]=useState(''),[busy,setBusy]=useState(false)
 const fileRef=useRef<HTMLInputElement>(null)
 const result=code?resolveCode(code,rows):null
 const row=result&&result.kind!=='unknown'?result.row:null
 const close=()=>replaceParams('scan',{})
 const print=(r:RecordRow)=>{void printLabel(r.id,labelText(r)).catch(e=>notify('error',(e as Error).message))}
 const printButton=(r:RecordRow)=><button type="button" className={buttonClass('outline')} onClick={()=>print(r)}><Icon name="printer"/>Print label</button>
 const back=()=>history.length>1?history.back():navigate('overview')
 function find(e:FormEvent){e.preventDefault();const c=normaliseCode(typed);if(c){setPhotoError('');open(c);setTyped('')}}
 async function photo(file:File|undefined){
  if(!file)return
  setBusy(true);setPhotoError('')
  try{
   const image=await createImageBitmap(file)
   const reads=await (await loadDecoder()).detect(image).finally(()=>image.close())
   if(!reads.length)return setPhotoError('No barcode or QR code found in that photo. Try again closer, or type the code.')
   const first=reads[0],c=normaliseCode(first.rawValue,first.format)
   if(c===null){feedback('problem');return setPhotoError(PROBLEM)}
   feedback('good');open(c)
  }catch{setPhotoError('No barcode or QR code found in that photo. Try again closer, or type the code.')}
  finally{setBusy(false);if(fileRef.current)fileRef.current.value=''}
 }
 return <div onPointerDown={primeAudio}>
  <PageHeader title="Scan" description="Scan a label or a product barcode, or type the code." actions={<button type="button" onClick={back} className={buttonClass('outline')}><Icon name="left"/>Back</button>}/>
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
    <Scanner paused={!!code} onState={setCamera} onRead={r=>open(r.code)}/>
    <form onSubmit={find} className="mt-4">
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
  {row?.kind==='item'&&<ItemPanel item={row} onClose={close} footer={<>{can(staff,'inventory','issue','purchasing')&&<button type="button" className={buttonClass('primary')} onClick={()=>navigate('movements',{item:row.id,location:itemBalances(row.id,stock,rows).filter(b=>b.kind==='location')[0]?.location})}><Icon name="swap"/>Record a movement</button>}{printButton(row)}</>}/>}
  {row?.kind==='location'&&<LocationPanel location={row} onClose={close} footer={<>{printButton(row)}<a className={buttonClass('outline')} href={href('catalogue',{location:row.id})}>View in catalogue</a></>}/>}
  {row?.kind==='asset'&&<AssetPanel asset={row} onClose={close} footer={printButton(row)}/>}
  {result?.kind==='unknown'&&<Sheet open onOpenChange={o=>{if(!o)close()}} title="Not recognised" chip={code} subtitle={<>Nothing in the inventory matches <span className="font-mono">{code}</span>.</>}>
   <div className="px-5 py-4 text-[14px] text-muted">Check the code, or type it again.</div>
  </Sheet>}
 </div>
}
