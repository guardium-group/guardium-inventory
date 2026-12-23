import {useEffect,useRef,useState} from 'react'
import {Dialog} from 'radix-ui'
import {buttonClass} from '../ui'
import {Icon} from './icons'
import {Alert} from './ui/kit'
import {Scanner,loadDecoder,PROBLEM,type ScanRead,type ScanState} from './scanner'
import {normaliseCode} from '../lib/scan/codes'

const NO_PHOTO='No barcode or QR code found in that photo. Try again closer, or type the code.'
const CAMERA_OFF:Partial<Record<ScanState,string>>={blocked:'The camera is blocked for this app. Take a photo instead, or type the code.',unavailable:'No camera is available. Take a photo instead, or type the code.',failed:'The scanner couldn’t load. Check your signal, then try again. You can take a photo or type the code meanwhile.'}

/** A dialog with the live camera and a "Take a photo" fallback. A read calls onRead once and the caller closes it. */
export function ScanDialog({title,onRead,onClose}:{title:string;onRead:(r:ScanRead)=>void;onClose:()=>void}){
 const [state,setState]=useState<ScanState>('starting'),[error,setError]=useState(''),[busy,setBusy]=useState(false),fileRef=useRef<HTMLInputElement>(null)
 async function photo(file?:File){
  if(!file)return
  setBusy(true);setError('')
  try{
   const image=await createImageBitmap(file)
   const reads=await (await loadDecoder()).detect(image).finally(()=>image.close())
   if(!reads.length)return setError(NO_PHOTO)
   const first=reads[0],code=normaliseCode(first.rawValue,first.format)
   if(code===null)return setError(PROBLEM)
   onRead({code,raw:first.rawValue,format:first.format})
  }catch{setError(NO_PHOTO)}
  finally{setBusy(false);if(fileRef.current)fileRef.current.value=''}
 }
 return <Dialog.Root open onOpenChange={o=>{if(!o)onClose()}}>
  <Dialog.Portal>
   <Dialog.Overlay className="fixed inset-0 z-[60] bg-night/40"/>
   <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-[70] max-h-[calc(100dvh-2rem)] w-[min(420px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl bg-white p-4 shadow-xl outline-none">
    <div className="mb-3 flex items-center justify-between gap-2"><Dialog.Title className="font-display text-[18px] font-bold">{title}</Dialog.Title><Dialog.Close className="inline-flex size-11 items-center justify-center rounded-full hover:bg-ink/5" aria-label="Close scanner"><Icon name="x"/></Dialog.Close></div>
    <Scanner onRead={onRead} onState={setState}/>
    {CAMERA_OFF[state]&&<Alert tone="warning" className="mb-2">{CAMERA_OFF[state]}</Alert>}
    {error&&<Alert tone="warning" live className="mb-2">{error}</Alert>}
    <label className={buttonClass('outline','md','mt-3 w-full cursor-pointer')}><Icon name="scan"/>{busy?'Reading…':'Take a photo'}
     <input ref={fileRef} type="file" accept="image/*" capture="environment" className="sr-only" onChange={e=>void photo(e.target.files?.[0])}/>
    </label>
   </Dialog.Content>
  </Dialog.Portal>
 </Dialog.Root>
}

/** Manufacturer barcodes as pills with Add and Scan. The list rides along in a hidden `barcodes` field as JSON. */
export function BarcodeField({defaultValue=[]}:{defaultValue?:string[]}){
 const [list,setList]=useState<string[]>(defaultValue),[text,setText]=useState(''),[note,setNote]=useState(''),[scanning,setScanning]=useState(false)
 const boxRef=useRef<HTMLInputElement>(null)
 // A code typed but not added is saved with the item; text that isn't a barcode blocks Save.
 const typed=text.trim()?normaliseCode(text):undefined,pending=typed&&!list.includes(typed)&&list.length<10?typed:null
 const saved=pending?[...list,pending]:list
 useEffect(()=>{boxRef.current?.setCustomValidity(text.trim()&&(typed===null||(typed&&!list.includes(typed)&&list.length>=10))?'Tap Add to keep this barcode, or clear the box.':'')},[text,typed,list])
 function add(raw:string,format?:string){
  const code=normaliseCode(raw,format)
  if(code===null){setNote('Couldn’t read that code.');return}
  if(list.includes(code)){setNote('');return}
  if(list.length>=10){setNote('Up to 10.');return}
  setList([...list,code]);setNote('');setText('')
 }
 return <div className="my-2 sm:col-span-2" role="group" aria-labelledby="barcodes-label">
  <span id="barcodes-label" className="label">Manufacturer barcodes</span>
  <input type="hidden" name="barcodes" value={JSON.stringify(saved)}/>
  {list.length>0&&<ul className="flex flex-wrap gap-1.5">{list.map(c=><li key={c} className="inline-flex min-h-11 items-center gap-1 rounded-full bg-paper py-1 pl-3 pr-1 font-mono text-[13px] ring-1 ring-line">{c}<button type="button" aria-label={'Remove '+c} className="inline-flex size-11 items-center justify-center rounded-full hover:bg-ink/5" onClick={()=>setList(list.filter(x=>x!==c))}><Icon name="x" className="size-4"/></button></li>)}</ul>}
  <div className="mt-2 flex gap-2">
   <input ref={boxRef} aria-label="Add a barcode" placeholder="Add a barcode" inputMode="text" autoComplete="off" value={text} onChange={e=>setText(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();add(text)}}} className="min-w-0 flex-1"/>
   <button type="button" className={buttonClass('outline','md','shrink-0')} onClick={()=>add(text)}>Add</button>
   <button type="button" className={buttonClass('outline','md','shrink-0')} onClick={()=>setScanning(true)}><Icon name="scan"/>Scan</button>
  </div>
  {note&&<p role="alert" className="mt-1 text-[13px] font-semibold text-red-700">{note}</p>}
  <p className="mt-1 text-[12.5px] text-muted">Up to 10. Each barcode can belong to one item only.</p>
  {scanning&&<ScanDialog title="Scan a barcode" onClose={()=>setScanning(false)} onRead={r=>{setScanning(false);add(r.code)}}/>}
 </div>
}
