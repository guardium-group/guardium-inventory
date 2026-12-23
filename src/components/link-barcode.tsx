import {useState} from 'react'
import {Dialog} from 'radix-ui'
import {ApiError,type RecordRow} from '../api'
import {useWorkspace} from '../app/workspace-data'
import {buttonClass} from '../ui'
import {Icon} from './icons'
import {Alert,SearchInput} from './ui/kit'
import {Sheet} from './ui/sheet'
import {recordLabel} from '../lib/activity'
import {RETAIL_FORMATS} from '../lib/scan/codes'

const formatNames:Record<string,string>={ean_13:'EAN-13',ean_8:'EAN-8',upc_a:'UPC-A',upc_e:'UPC-E'}
/** "EAN-13 · <code>" for a retail read, otherwise just the code. */
export const codeChip=(code:string,format?:string|null)=>format&&(RETAIL_FORMATS as readonly string[]).includes(format)?formatNames[format]+' · '+code:code
export const itemLabel=(item:RecordRow)=>recordLabel('item',item.id,item.data)

const words=(s:string)=>s.toLowerCase().split(/\s+/).filter(Boolean)
/** Items matching every word of the query against name, SKU or size. */
export function matchItems(rows:RecordRow[],q:string){
 const w=words(q)
 return rows.filter(r=>r.kind==='item'&&!r.closed_at).filter(r=>{const h=[r.data.name,r.data.sku,r.data.size].join(' ').toLowerCase();return w.every(x=>h.includes(x))}).slice(0,40)
}
const barcodeNote=(r:RecordRow)=>{const n=Array.isArray(r.data.barcodes)?r.data.barcodes.length:0;return n?n+(n===1?' barcode linked':' barcodes linked'):'no barcode yet'}

/** A search box over the items, each row naming its SKU and how many barcodes it has. */
export function ItemSearch({rows,onPick,className}:{rows:RecordRow[];onPick:(item:RecordRow)=>void;className?:string}){
 const [q,setQ]=useState(''),found=matchItems(rows,q)
 return <div className={className}>
  <SearchInput label="Search item, SKU or size" placeholder="Search item, SKU or size" value={q} onChange={setQ}/>
  <ul className="mt-2">
   {found.map(r=><li key={r.id} className="border-b border-line last:border-0"><button type="button" onClick={()=>onPick(r)} className="flex min-h-14 w-full flex-col justify-center py-2 text-left"><b className="text-[14px]">{itemLabel(r)}</b><span className="text-[12.5px] text-muted"><span className="font-mono">{r.data.sku}</span> · {barcodeNote(r)}</span></button></li>)}
   {!found.length&&<li className="py-4 text-[13.5px] text-muted">No item matches.</li>}
  </ul>
 </div>
}

/** Pick the item a barcode belongs to, confirm, and link it. `onLinked` receives the chosen item. */
export function LinkPicker({code,rows,onClose,onLinked}:{code:string;rows:RecordRow[];onClose:()=>void;onLinked:(item:RecordRow)=>void}){
 const [chosen,setChosen]=useState<RecordRow|null>(null)
 return <><Sheet open onOpenChange={o=>{if(!o)onClose()}} title="Link to an item" chip={<><Icon name="link" className="size-3.5"/>{code}</>}>
  <ItemSearch className="px-5 py-3" rows={rows} onPick={setChosen}/>
 </Sheet>{chosen&&<ConfirmLink code={code} item={chosen} onCancel={()=>setChosen(null)} onLinked={()=>onLinked(chosen)}/>}</>
}

/** "Link this barcode?" Posts only the barcode; a 409 shows the server's "Already linked to …". */
export function ConfirmLink({code,item,onCancel,onLinked}:{code:string;item:RecordRow;onCancel:()=>void;onLinked:()=>void}){
 const {api,notify,refresh}=useWorkspace()
 const [busy,setBusy]=useState(false),[error,setError]=useState('')
 async function link(){
  setBusy(true);setError('')
  try{
   await api('items/'+item.id+'/barcodes',{code})
   notify('success','Barcode linked.')
   try{await refresh()}catch{/* the link is saved; the next refresh shows it */}
   onLinked()
  }catch(e){setError(e instanceof ApiError&&e.status===409?e.message:e instanceof TypeError?"No signal. The barcode wasn't linked. Try again when you're back online.":(e as Error).message||'Couldn’t link the barcode.');setBusy(false)}
 }
 return <Dialog.Root open onOpenChange={o=>{if(!o&&!busy)onCancel()}}>
  <Dialog.Portal>
   <Dialog.Overlay className="fixed inset-0 z-[60] bg-night/40"/>
   <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-[70] w-[min(380px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white p-5 shadow-xl outline-none">
    <Dialog.Title className="font-display text-[18px] font-bold">Link this barcode?</Dialog.Title>
    <p className="mt-2 text-[14px]"><span className="font-mono">{code}</span> will find <b>{itemLabel(item)}</b> (<span className="font-mono">{item.data.sku}</span>) on every phone.</p>
    {error&&<Alert tone="error" live className="mt-3">{error}</Alert>}
    <div className="mt-4 flex gap-2">
     <button type="button" disabled={busy} className={buttonClass('outline','md','flex-1')} onClick={onCancel}>Cancel</button>
     <button type="button" disabled={busy} className={buttonClass('primary','md','flex-[1.4]')} onClick={()=>void link()}><Icon name="link"/>{busy?'Linking…':'Link barcode'}</button>
    </div>
   </Dialog.Content>
  </Dialog.Portal>
 </Dialog.Root>
}
