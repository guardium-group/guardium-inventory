import {useMemo,useRef,useState} from 'react'
import {DropdownMenu} from 'radix-ui'
import type {RecordRow} from '../api'
import {useWorkspace} from '../app/workspace-data'
import {can} from '../app/nav'
import {href,replaceParams} from '../app/router'
import {buttonClass,cn} from '../ui'
import {Icon} from '../components/icons'
import {StatusBadge} from '../components/ui/badge'
import {Sheet,SheetSection} from '../components/ui/sheet'
import {Alert,EmptyState,FilterSelect,KeyValue,PageHeader,SearchInput,SectionTabs,Segmented,SkeletonRows} from '../components/ui/kit'
import {Editor,EditorForm,movementNames} from '../workspace'
import {labelText,printLabel} from '../lib/labels'
import {availableNow,formatDate,itemBalances,isLowStock,lookupCode,relativeTime,stockStatus} from '../lib/inventory'

type StockFilter='all'|'low'|'out'|'inspection'
type Tab='stock'|'location'|'manufacturer'|'reason'|'asset'
const sizeOrder=['XS','S','M','L','XL','2XL','3XL','4XL','5XL','One size']
const sortSizes=(a:string,b:string)=>(sizeOrder.indexOf(a)+1||99)-(sizeOrder.indexOf(b)+1||99)||a.localeCompare(b)

async function decodePhoto(file:File){
 const {default:jsQR}=await import('jsqr')
 const image=await createImageBitmap(file),canvas=document.createElement('canvas')
 canvas.width=image.width;canvas.height=image.height
 const context=canvas.getContext('2d')!;context.drawImage(image,0,0);image.close()
 const data=context.getImageData(0,0,canvas.width,canvas.height),result=jsQR(data.data,data.width,data.height)
 if(!result)throw new Error('No QR label found in that photo. Try again closer, or type the code printed under the label.')
 return result.data
}

export function Catalogue({params}:{params:URLSearchParams}){
 const ws=useWorkspace(),{staff,rows,stock,movements,status,movementAccess,api,save,notify}=ws
 const inventory=can(staff,'inventory')
 const tab=(params.get('tab')||'stock') as Tab,filter=(params.get('stock')||'all') as StockFilter
 const q=params.get('q')||'',category=params.get('category')||'',size=params.get('size')||'',location=params.get('location')||''
 const openId=params.get('id'),editing=params.get('edit')
 const set=(next:Record<string,string|undefined|null>)=>replaceParams('catalogue',{tab:tab==='stock'?undefined:tab,stock:filter==='all'?undefined:filter,q,category,size,location,id:openId,edit:editing,...next})
 const [scanError,setScanError]=useState(''),[scanning,setScanning]=useState(false)
 const fileRef=useRef<HTMLInputElement>(null)

 const items=useMemo(()=>rows.filter(r=>r.kind==='item').map(item=>{
  const now=availableNow(item.id,stock,rows),balances=itemBalances(item.id,stock,rows).filter(b=>b.kind==='location')
  return {item,...now,balances,status:stockStatus(item,now.available),low:isLowStock(item,now.available)}
 }).sort((a,b)=>a.item.data.name.localeCompare(b.item.data.name)||sortSizes(a.item.data.size||'',b.item.data.size||'')),[rows,stock])
 const match=useMemo(()=>lookupCode(q,rows),[q,rows])
 const base=items.filter(x=>{
  if(category&&x.item.data.category!==category)return false
  if(size&&x.item.data.size!==size)return false
  if(location&&!x.balances.some(b=>b.location===location))return false
  if(match?.kind==='item')return x.item.id===match.row.id
  if(match)return match.kind==='location'?x.balances.some(b=>b.location===match.row.id):x.item.id===match.row.data.item
  const t=q.trim().toLowerCase()
  return !t||[x.item.data.name,x.item.data.sku,x.item.data.size,x.item.data.manufacturer].some(v=>String(v||'').toLowerCase().includes(t))
 })
 const counts={all:base.length,low:base.filter(x=>x.low).length,out:base.filter(x=>x.available<=0).length,inspection:base.filter(x=>x.inspection>0).length}
 const shown=base.filter(x=>filter==='low'?x.low:filter==='out'?x.available<=0:filter==='inspection'?x.inspection>0:true)
 const categories=[...new Set(items.map(x=>x.item.data.category).filter(Boolean))].sort()
 const sizes=[...new Set(items.map(x=>x.item.data.size).filter(Boolean))].sort(sortSizes)
 const places=rows.filter(r=>r.kind==='location')
 const open=items.find(x=>x.item.id===openId)
 const editingItem=editing&&editing!=='new'?rows.find(r=>r.id===editing):null
 const print=(r:RecordRow)=>{void printLabel(r.id,labelText(r)).catch(e=>notify('error',(e as Error).message))}
 async function scan(file:File){
  setScanError('');setScanning(true)
  try{set({q:await decodePhoto(file),id:null})}catch(e){setScanError((e as Error).message)}finally{setScanning(false);if(fileRef.current)fileRef.current.value=''}
 }
 const locationLabel=(x:typeof items[number])=>x.balances.length===0?'—':x.balances.length===1?x.balances[0].name:x.balances.length+' locations'
 const tabs:{value:Tab;label:string}[]=[{value:'stock',label:'Stock'},...(inventory?[{value:'location' as Tab,label:'Locations'},{value:'manufacturer' as Tab,label:'Manufacturers'},{value:'reason' as Tab,label:'Return reasons'},{value:'asset' as Tab,label:'Assets'}]:[])]

 return <>
  <PageHeader title="Catalogue" description="Stock by SKU and size across rooms, shelves and bins." actions={tab==='stock'&&inventory?<button type="button" className={buttonClass('primary')} onClick={()=>set({edit:'new',id:null})}><Icon name="plus"/>Add item</button>:undefined}/>
  {tabs.length>1&&<SectionTabs label="Catalogue sections" value={tab} onChange={v=>set({tab:v==='stock'?undefined:v,id:null,edit:null})} tabs={tabs}/>}
  {tab!=='stock'?<Editor staff={staff} api={api} rows={rows} save={save} kind={tab}/>:<>
  <section aria-label="Stock" className="overflow-hidden rounded-xl border border-line bg-white">
   <div className="flex flex-col gap-2 border-b border-line p-3 lg:flex-row lg:flex-wrap lg:items-center">
    <div className="flex min-w-0 flex-1 gap-2 lg:max-w-[460px]">
     <SearchInput className="min-w-0 flex-1" shortcut label="Search stock or enter a label code" placeholder="Search item, SKU, size or code" value={q} onChange={v=>set({q:v||undefined,id:null})}/>
     <button type="button" onClick={()=>fileRef.current?.click()} disabled={scanning} className={buttonClass('outline','md','shrink-0')} aria-label="Scan a QR label"><Icon name="scan"/><span className="max-sm:sr-only">{scanning?'Reading…':'Scan'}</span></button>
     <input ref={fileRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={e=>{const f=e.target.files?.[0];if(f)void scan(f)}}/>
    </div>
    <div className="grid grid-cols-3 gap-2 lg:flex">
     <FilterSelect label="Category" value={category} onChange={v=>set({category:v||undefined})} options={[{value:'',label:'Category'},...categories.map(c=>({value:c,label:c[0].toUpperCase()+c.slice(1)}))]}/>
     <FilterSelect label="Size" value={size} onChange={v=>set({size:v||undefined})} options={[{value:'',label:'Size'},...sizes.map(s=>({value:s,label:s}))]}/>
     <FilterSelect label="Location" value={location} onChange={v=>set({location:v||undefined})} options={[{value:'',label:'Location'},...places.map(p=>({value:p.id,label:p.data.name}))]}/>
    </div>
    <Segmented className="lg:ml-auto" label="Stock level" value={filter} onChange={v=>set({stock:v==='all'?undefined:v})} options={[{value:'all',label:'All',count:counts.all},{value:'low',label:'Low',count:counts.low},{value:'out',label:'Out',count:counts.out},{value:'inspection',label:'Inspection',count:counts.inspection}]}/>
   </div>
   {scanError&&<Alert tone="warning" className="m-3" live>{scanError}</Alert>}
   {match&&match.kind!=='item'&&<MatchedLabel row={match.row} rows={rows} stock={stock} onClear={()=>set({q:undefined})} onPrint={()=>print(match.row)}/>}
   {status==='loading'?<SkeletonRows rows={8}/>:shown.length===0?<EmptyState icon="package" title={items.length?'No stock matches these filters':'No catalogue items yet'} action={(q||category||size||location||filter!=='all')?<button type="button" className={buttonClass('outline')} onClick={()=>replaceParams('catalogue',{})}>Clear filters</button>:undefined}>{q&&!match?'Check the code, or search by name, SKU or size.':undefined}</EmptyState>:<>
   <table className="hidden w-full md:table">
    <thead><tr className="border-b border-line bg-paper/70 text-[12px] font-semibold text-muted">
     <th className="h-10 px-4">Item</th><th className="px-3">Size</th><th className="px-3">Location</th><th className="px-3 text-right">Available</th><th className="px-3 text-right">Inspection</th><th className="px-3">Status</th><th className="w-14 px-3"><span className="sr-only">Actions</span></th>
    </tr></thead>
    <tbody>{shown.map(x=><tr key={x.item.id} className={cn('border-b border-line last:border-0 hover:bg-paper/50',x.item.id===openId&&'bg-paper/70')}>
     <td className="px-4 py-2"><button type="button" onClick={()=>set({id:x.item.id,edit:null})} className="text-left"><span className="block text-[14px] font-semibold leading-tight underline-offset-4 hover:underline">{x.item.data.name}</span><span className="font-mono text-[11.5px] text-muted">{x.item.data.sku}</span></button></td>
     <td className="px-3 text-[14px]">{x.item.data.size||'—'}</td>
     <td className="px-3 text-[14px]">{locationLabel(x)}</td>
     <td className="px-3 text-right font-display text-[15px] font-bold num">{x.available}</td>
     <td className={cn('px-3 text-right text-[14px] num',x.inspection?'':'text-muted')}>{x.inspection}</td>
     <td className="px-3"><StatusBadge value={x.status}/></td>
     <td className="px-3"><RowMenu label={labelText(x.item)} onView={()=>set({id:x.item.id,edit:null})} onPrint={()=>print(x.item)} onEdit={inventory?()=>set({edit:x.item.id,id:null}):undefined}/></td>
    </tr>)}</tbody>
   </table>
   <ul className="divide-y divide-line md:hidden">{shown.map(x=><li key={x.item.id}><button type="button" onClick={()=>set({id:x.item.id,edit:null})} className="flex min-h-[64px] w-full items-center gap-3 px-4 py-2.5 text-left active:bg-paper">
    <span className="min-w-0 flex-1"><span className="block truncate text-[14.5px] font-semibold">{x.item.data.name}{x.item.data.size?' · '+x.item.data.size:''}</span><span className="mt-1 flex flex-wrap items-center gap-2"><span className="font-mono text-[11.5px] text-muted">{x.item.data.sku}</span><StatusBadge value={x.status}/>{x.inspection>0&&<span className="text-[12px] text-muted">{x.inspection} in inspection</span>}</span></span>
    <span className="shrink-0 text-right"><span className="block font-display text-[22px] font-extrabold leading-none num">{x.available}</span><span className="text-[11px] text-muted">available</span></span>
   </button></li>)}</ul>
   </>}
   <p className="border-t border-line px-4 py-2.5 text-[12.5px] text-muted">{items.length} SKUs · {items.filter(x=>x.low).length} low · {items.filter(x=>x.available<=0).length} out · {items.reduce((n,x)=>n+x.inspection,0)} units in inspection{shown.length!==items.length?` · showing ${shown.length}`:''}</p>
  </section>
  {open&&<Sheet open onOpenChange={o=>{if(!o)set({id:null})}} label={'Item '+labelText(open.item)} title={open.item.data.name} chip={<><Icon name="tag" className="size-3.5"/>{open.item.data.sku}</>} badge={<StatusBadge value={open.status}/>} subtitle={[open.item.data.size,open.item.data.category,open.item.data.manufacturer].filter(Boolean).join(' · ')}
   header={<div className="mt-3 grid grid-cols-3 gap-2">{[['Available',open.available],['Inspection',open.inspection],['Threshold',Number(open.item.data.threshold)||0]].map(([k,v])=><div key={k} className="rounded-lg bg-paper px-3 py-2"><p className="text-[12px] text-muted">{k}</p><p className="font-display text-[22px] font-extrabold num">{v}</p></div>)}</div>}
   footer={<><button type="button" className={buttonClass('outline')} onClick={()=>print(open.item)}><Icon name="printer"/>Print label</button>{inventory&&<button type="button" className={buttonClass('primary')} onClick={()=>set({edit:open.item.id,id:null})}><Icon name="edit"/>Edit item</button>}</>}>
   <SheetSection label="By location" aside="Available · inspection">
    {(()=>{const all=itemBalances(open.item.id,stock,rows);return all.length===0?<p className="text-[14px] text-muted">No stock recorded at any location.</p>:<ul className="divide-y divide-line">{all.map(b=><li key={b.location} className="flex min-h-10 items-center justify-between gap-3 text-[14px]"><span>{b.name}{b.kind!=='location'&&<span className="ml-2 text-[12px] text-muted">site</span>}</span><span className="num">{b.available} · {b.inspection}</span></li>)}</ul>})()}
    {open.inspection>0&&inventory&&<p className="mt-2 text-[13px] text-muted">Clear or discard inspected returns from <a className="font-bold text-ink underline-offset-4 hover:underline" href={href('movements')}>Movements</a>.</p>}
   </SheetSection>
   <SheetSection label="Details"><KeyValue rows={[['SKU',<span className="font-mono text-[13px]">{open.item.data.sku}</span>],['Request form',open.item.data.requestable?'Available to employees':'Hidden'],['Tracking',open.item.data.serialized?'Individual assets':'Quantity']]}/></SheetSection>
   {open.item.data.serialized&&<SheetSection label="Assets">{rows.filter(r=>r.kind==='asset'&&r.data.item===open.item.id).map(a=><div key={a.id} className="flex min-h-10 items-center justify-between text-[14px]"><span className="font-mono">{a.data.tag}</span><StatusBadge value={a.data.status==='available'?'ok':a.data.status==='inspection'?'inspection':'open'} label={a.data.status||'new'}/></div>)}</SheetSection>}
   {movementAccess&&<SheetSection label="Recent movements">{(()=>{const list=movements.filter(m=>m.item===open.item.id).slice(0,6);return list.length===0?<p className="text-[14px] text-muted">No recent movements.</p>:<ul className="divide-y divide-line">{list.map(m=><li key={m.id} className="flex min-h-10 items-center justify-between gap-3 text-[13.5px]"><span>{movementNames[m.kind]} <span className="num">{m.quantity}</span>{m.employee?<span className="text-muted"> · {rows.find(r=>r.id===m.employee)?.data.name}</span>:null}</span><span className="text-muted" title={formatDate(m.created_at)}>{relativeTime(m.created_at)}</span></li>)}</ul>})()}</SheetSection>}
  </Sheet>}
  {editing&&inventory&&<Sheet open onOpenChange={o=>{if(!o)set({edit:null})}} title={editingItem?'Edit '+editingItem.data.name:'Add item'} chip={<><Icon name="package" className="size-3.5"/>{editingItem?editingItem.data.sku:'New SKU'}</>} label={editingItem?'Edit item':'Add item'}>
   <div className="px-5 py-4"><EditorForm kind="item" staff={staff} api={api} rows={rows} save={save} editing={editingItem} onDone={()=>set({edit:null})}/></div>
  </Sheet>}
  </>}
 </>
}

function RowMenu({label,onView,onPrint,onEdit}:{label:string;onView:()=>void;onPrint:()=>void;onEdit?:()=>void}){
 const item='flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2.5 text-[14px] outline-none data-[highlighted]:bg-paper'
 return <DropdownMenu.Root>
  <DropdownMenu.Trigger className="inline-flex size-9 items-center justify-center rounded-full hover:bg-ink/5" aria-label={'Actions for '+label}><Icon name="more"/></DropdownMenu.Trigger>
  <DropdownMenu.Portal><DropdownMenu.Content align="end" sideOffset={4} className="z-50 min-w-[180px] rounded-xl border border-line bg-white p-1 shadow-lg">
   <DropdownMenu.Item className={item} onSelect={onView}><Icon name="info"/>View details</DropdownMenu.Item>
   <DropdownMenu.Item className={item} onSelect={onPrint}><Icon name="printer"/>Print label (PDF)</DropdownMenu.Item>
   {onEdit&&<DropdownMenu.Item className={item} onSelect={onEdit}><Icon name="edit"/>Edit</DropdownMenu.Item>}
  </DropdownMenu.Content></DropdownMenu.Portal>
 </DropdownMenu.Root>
}

function MatchedLabel({row,rows,stock,onClear,onPrint}:{row:RecordRow;rows:RecordRow[];stock:{item:string;location:string;available:number;inspection:number}[];onClear:()=>void;onPrint:()=>void}){
 const isLocation=row.kind==='location'
 const here=stock.filter(s=>s.location===row.id),item=rows.find(r=>r.id===row.data.item),holder=rows.find(r=>r.id===row.data.employee),place=rows.find(r=>r.id===row.data.location)
 return <div className="m-3 rounded-lg bg-paper p-3 ring-1 ring-line" role="status">
  <p className="eyebrow text-muted">Matched label · {isLocation?'location':'asset'}</p>
  <div className="mt-1 flex flex-wrap items-center justify-between gap-2"><p className="font-display text-[16px] font-bold">{row.data.name||row.data.tag}</p><span className="flex gap-2"><button type="button" className={buttonClass('outline','sm')} onClick={onPrint}><Icon name="printer"/>Label</button><button type="button" className={buttonClass('ghost','sm')} onClick={onClear}>Clear</button></span></div>
  <p className="text-[13.5px] text-muted">{isLocation?`${here.filter(s=>s.available||s.inspection).length} SKUs · ${here.reduce((n,s)=>n+s.available,0)} available · ${here.reduce((n,s)=>n+s.inspection,0)} in inspection. The table shows stock here.`:`${item?.data.name||'Asset'} · ${row.data.status||'not received'}${holder?' · held by '+holder.data.name:place?' · at '+place.data.name:''}`}</p>
 </div>
}
