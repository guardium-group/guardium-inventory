import type {ReactNode} from 'react'
import type {RecordRow} from '../api'
import {useWorkspace} from '../app/workspace-data'
import {can} from '../app/nav'
import {href} from '../app/router'
import {Icon} from './icons'
import {History} from './history'
import {StatusBadge} from './ui/badge'
import {Sheet,SheetSection} from './ui/sheet'
import {KeyValue} from './ui/kit'
import {labelText} from '../lib/labels'
import {availableNow,itemBalances,stockStatus} from '../lib/inventory'

type PanelProps={footer?:ReactNode;onClose:()=>void}
const assetStatus=(s:string)=>s==='available'?'ok':s==='inspection'?'inspection':'open'

export function ItemPanel({item,footer,onClose}:PanelProps&{item:RecordRow}){
 const {staff,rows,stock}=useWorkspace(),inventory=can(staff,'inventory')
 const {available,inspection}=availableNow(item.id,stock,rows),status=stockStatus(item,available)
 const all=itemBalances(item.id,stock,rows),barcodes:string[]=Array.isArray(item.data.barcodes)?item.data.barcodes:[]
 return <Sheet open onOpenChange={o=>{if(!o)onClose()}} label={'Item '+labelText(item)} title={item.data.name} chip={<><Icon name="tag" className="size-3.5"/>{item.data.sku}</>} badge={<StatusBadge value={status}/>} subtitle={[item.data.size,item.data.category,item.data.manufacturer].filter(Boolean).join(' · ')}
  header={<div className="mt-3 grid grid-cols-3 gap-2">{[['Available',available],['Inspection',inspection],['Threshold',Number(item.data.threshold)||0]].map(([k,v])=><div key={k} className="rounded-lg bg-paper px-3 py-2"><p className="text-[12px] text-muted">{k}</p><p className="font-display text-[22px] font-extrabold num">{v}</p></div>)}</div>}
  footer={footer}>
  <SheetSection label="By location" aside="Available · inspection">
   {all.length===0?<p className="text-[14px] text-muted">No stock recorded at any location.</p>:<ul className="divide-y divide-line">{all.map(b=>{const code=rows.find(r=>r.id===b.location&&r.kind==='location')?.data.code;return <li key={b.location} className="flex min-h-10 items-center justify-between gap-3 text-[14px]"><span>{b.name}{code&&<span className="ml-2 font-mono text-[12px] text-muted">{code}</span>}{b.kind!=='location'&&<span className="ml-2 text-[12px] text-muted">site</span>}</span><span className="num">{b.available} · {b.inspection}</span></li>})}</ul>}
   {inspection>0&&inventory&&<p className="mt-2 text-[13px] text-muted">Clear or discard inspected returns from <a className="font-bold text-ink underline-offset-4 hover:underline" href={href('movements')}>Movements</a>.</p>}
  </SheetSection>
  <SheetSection label="Details"><KeyValue rows={[['SKU',<span className="font-mono text-[13px]">{item.data.sku}</span>],['Request form',item.data.requestable?'Available to employees':'Hidden'],['Tracking',item.data.serialized?'Individual assets':'Quantity']]}/></SheetSection>
  <SheetSection label="Codes">
   <KeyValue rows={[['Label value (SKU)',<span className="font-mono text-[13px]">{item.data.sku}</span>],...(barcodes.length?barcodes.map(b=>['Manufacturer barcode',<span className="font-mono text-[13px]">{b}</span>] as [string,ReactNode]):[])]}/>
   {barcodes.length===0&&<p className="text-[14px] text-muted">No manufacturer barcode linked.</p>}
  </SheetSection>
  {item.data.serialized&&<SheetSection label="Assets">{rows.filter(r=>r.kind==='asset'&&r.data.item===item.id).map(a=><div key={a.id} className="flex min-h-10 items-center justify-between text-[14px]"><span className="font-mono">{a.data.tag}</span><StatusBadge value={assetStatus(a.data.status)} label={a.data.status||'new'}/></div>)}</SheetSection>}
  <History recordId={item.id} kind="item"/>
 </Sheet>
}

export function LocationPanel({location,footer,onClose}:PanelProps&{location:RecordRow}){
 const {rows,stock}=useWorkspace()
 const here=stock.filter(s=>s.location===location.id&&(s.available>0||s.inspection>0)).map(s=>({s,item:rows.find(r=>r.id===s.item&&r.kind==='item')})).filter((x):x is {s:typeof x.s;item:RecordRow}=>!!x.item).sort((a,b)=>String(a.item.data.name).localeCompare(b.item.data.name)||String(a.item.data.size||'').localeCompare(String(b.item.data.size||'')))
 const available=here.reduce((n,x)=>n+x.s.available,0),inspection=here.reduce((n,x)=>n+x.s.inspection,0),type=String(location.data.type||'location')
 return <Sheet open onOpenChange={o=>{if(!o)onClose()}} label={'Location '+location.data.name} title={location.data.name} chip={<><Icon name="pin" className="size-3.5"/>{location.data.code?'Location · '+location.data.code:'Location · no code'}</>} subtitle={`${type[0].toUpperCase()+type.slice(1)} · ${here.length} SKUs · ${available} available · ${inspection} in inspection`} footer={footer}>
  <SheetSection label="In this bin" aside="Available">
   {here.length===0?<p className="text-[14px] text-muted">Nothing is stored here.</p>:<ul className="divide-y divide-line">{here.map(({s,item})=><li key={item.id} className="flex min-h-11 items-center justify-between gap-3 text-[14px]"><span className="min-w-0"><span className="block truncate">{item.data.name}{item.data.size?' · '+item.data.size:''}</span><span className="font-mono text-[11.5px] text-muted">{item.data.sku}</span></span><span className="num font-bold">{s.available}</span></li>)}</ul>}
  </SheetSection>
  <History recordId={location.id} kind="location"/>
 </Sheet>
}

export function AssetPanel({asset,footer,onClose}:PanelProps&{asset:RecordRow}){
 const {rows}=useWorkspace()
 const item=rows.find(r=>r.id===asset.data.item),holder=asset.data.employee?rows.find(r=>r.id===asset.data.employee):null,place=rows.find(r=>r.id===asset.data.location)
 return <Sheet open onOpenChange={o=>{if(!o)onClose()}} label={'Asset '+asset.data.tag} title={item?.data.name||'Asset'} chip={<><Icon name="tag" className="size-3.5"/>Asset · {asset.data.tag}</>} badge={<StatusBadge value={assetStatus(asset.data.status)} label={asset.data.status||'new'}/>} subtitle={holder?'Held by '+holder.data.name:'At '+(place?.data.name||'an unknown location')} footer={footer}>
  {asset.data.serial&&<SheetSection label="Details"><KeyValue rows={[['Serial',<span className="font-mono text-[13px]">{asset.data.serial}</span>]]}/></SheetSection>}
  <History recordId={asset.id} kind="asset"/>
 </Sheet>
}
