import {useEffect,useMemo,useState} from 'react'
import type {RecordRow} from '../api'
import {useWorkspace} from '../app/workspace-data'
import {can} from '../app/nav'
import {Sheet,SheetSection} from './ui/sheet'
import {Alert} from './ui/kit'
import {Icon} from './icons'
import {buttonClass,cn,Field,Input} from '../ui'
import {printLogFor} from '../lib/print-queue'
import {printEntries} from '../lib/label-log'
import type {LabelContent} from '../lib/labels'

type Lib=typeof import('../lib/labels')
const pluralLocations=(n:number)=>n===1?'1 location has no code and is left out.':n+' locations have no code and are left out.'

/** Avery 5163 label-sheet dialog for one record, or for a list of records. `choose` is the list offered by "Choose…". */
export function PrintLabels({rows,choose,onClose}:{rows:RecordRow[];choose?:RecordRow[];onClose:()=>void}){
 const {staff,api,rows:live,notify,refresh,save}=useWorkspace(),inventory=can(staff,'inventory')
 const [lib,setLib]=useState<Lib|null>(null),[failed,setFailed]=useState(false)
 const [which,setWhich]=useState<'all'|'choose'>('all'),[picked,setPicked]=useState<string[]>([]),[start,setStart]=useState(1),[busy,setBusy]=useState(false),[code,setCode]=useState('')
 useEffect(()=>{
  import('../lib/labels').then(setLib,()=>setFailed(true))
  void import('../lib/labels-pdf').then(m=>m.loadLabelFonts()).catch(()=>{})// warm the chunk and the three fonts so a download still prints in them if signal drops
 },[])
 // Records are re-read from the workspace so a location code saved here shows up at once.
 const all=useMemo(()=>rows.map(r=>live.find(x=>x.id===r.id)??r),[rows,live]),options=useMemo(()=>choose?choose.map(r=>live.find(x=>x.id===r.id)??r):[],[choose,live])
 const single=all.length===1&&!choose,isLocation=all[0]?.kind==='location'
 const base=useMemo(()=>choose&&which==='choose'?options.filter(r=>picked.includes(r.id)):all,[choose,which,options,picked,all])
 const printable=useMemo(()=>base.filter(r=>r.kind!=='location'||r.data.code),[base]),left=base.length-printable.length
 // Recomputed only when the records or the library change, not on every tap of a start slot or checkbox.
 const {contents,problems}=useMemo(()=>{
  const cs:LabelContent[]=lib?printable.map(r=>lib.labelContent(r,live)):[]
  return {contents:cs,problems:lib?cs.map(c=>lib.barsProblem(c.value)):[]}
 },[lib,printable,live])
 const pages=lib&&contents.length?lib.sheetLayout(start,contents.length)[contents.length-1].page+1:0
 const n=single?1:printable.length,sheets=single?1:pages
 const noBars=problems.filter(Boolean).length,badChars=noBars>0&&problems.every(p=>p!=='long')
 const noCode=single&&isLocation&&!all[0].data.code
 const kindWord=all[0]?.kind==='location'?'locations':'items'
 async function saveCode(){
  const r=all[0],value=code.trim().toUpperCase()
  if(await save(()=>api('records/location',{id:r.id,data:{...r.data,code:value}}),'Saved location code '+value+'.'))setCode('')
 }
 async function download(){
  if(!lib||!contents.length)return
  setBusy(true)
  try{
   const {downloadLabels}=await import('../lib/labels-pdf')
   await downloadLabels(contents,start)
  }catch(e){setBusy(false);return notify('error',(e as Error).message||'The PDF could not be made. Try again.')}
  try{
   const log=printLogFor(staff.id,api),results:string[]=[]
   for(const e of printEntries(contents,new Date().toISOString(),()=>crypto.randomUUID()))results.push(await log.record(e))
   if(results.includes('queued'))notify('success',"Labels downloaded. The print will be recorded when you're back online.")
  }catch{notify('error','Labels downloaded, but this print could not be logged.')}
  setBusy(false);onClose()
 }
 return <Sheet open onOpenChange={o=>{if(!o)onClose()}} label={single?'Print label':'Print labels'} title={single?'Print label':'Print labels'} chip={<><Icon name="printer" className="size-3.5"/>Avery 5163 · 4 × 2 in</>}
  subtitle={n+(n===1?' label':' labels')+' · '+sheets+(sheets===1?' sheet':' sheets')}
  footer={<div className="w-full"><button type="button" className={buttonClass('primary','md','w-full')} disabled={busy||!lib||contents.length===0} onClick={()=>void download()}><Icon name="file"/>{busy?'Making PDF…':'Download PDF'}</button><p className="mt-2 text-center text-[12.5px] text-muted">Print at 100% (Actual size) so the labels line up.</p></div>}>
  {failed&&<div className="px-5 pt-4"><Alert tone="error">The label tools couldn’t load. Check your signal and try again.</Alert></div>}
  {(choose||all.length>1)&&<SheetSection label="Which labels">
   {choose?<div className="flex flex-col gap-1">
    <label className="flex min-h-11 items-center gap-2.5 text-[14px] font-semibold"><input type="radio" name="which" checked={which==='all'} onChange={()=>setWhich('all')}/>All locations ({all.length})</label>
    <label className="flex min-h-11 items-center gap-2.5 text-[14px] font-semibold"><input type="radio" name="which" checked={which==='choose'} onChange={()=>setWhich('choose')}/>Choose…</label>
    {which==='choose'&&<ul className="ml-6 divide-y divide-line" aria-label="Locations to print">{options.map(r=><li key={r.id}><label className="flex min-h-11 items-center gap-2.5 text-[14px]"><input type="checkbox" checked={picked.includes(r.id)} onChange={e=>setPicked(e.target.checked?[...picked,r.id]:picked.filter(i=>i!==r.id))}/>{r.data.name}<span className="font-mono text-[12px] text-muted">{r.data.code||'no code'}</span></label></li>)}</ul>}
   </div>:<label className="flex min-h-11 items-center gap-2.5 text-[14px] font-semibold"><input type="radio" name="which" checked readOnly/>Items shown ({all.length})</label>}
   {left>0&&<p className="mt-2 text-[13px] text-muted">{pluralLocations(left)} Add codes in Catalogue → Locations.</p>}
   {noBars>0&&<p className="mt-2 text-[13px] text-muted">{noBars} {kindWord==='items'?'items':'labels'} {badChars?'with a value a barcode can’t print':'too long for a barcode'} will show the QR code and text only.</p>}
  </SheetSection>}
  {noCode&&<SheetSection label="Location code">
   <p className="text-[14px]">This location has no code yet.</p>
   {inventory?<form className="mt-3" onSubmit={e=>{e.preventDefault();void saveCode()}}>
    <Field label="Location code"><Input value={code} onChange={e=>setCode(e.target.value.toUpperCase())} pattern="[A-Za-z0-9\-]{1,20}" maxLength={20} autoCapitalize="characters" autoComplete="off" className="font-mono"/></Field>
    <button type="submit" className={buttonClass('outline','md','mt-3')} disabled={!/^[A-Za-z0-9-]{1,20}$/.test(code.trim())}>Save code</button>
   </form>:<p className="mt-1 text-[14px] text-muted">Ask an inventory manager to add a location code.</p>}
  </SheetSection>}
  {single&&noBars>0&&<div className="px-5 pt-4"><Alert tone="info">{problems[0]==='characters'?'This value has characters a barcode can’t print, so':'This value is too long for a barcode, so'} the label shows the QR code and text only.</Alert></div>}
  <SheetSection label="Start at position" aside="Label 1 is top left">
   <div className="grid grid-cols-2 gap-2">{Array.from({length:10},(_,i)=>i+1).map(p=><button key={p} type="button" aria-pressed={start===p} onClick={()=>setStart(p)} className={cn('min-h-11 rounded-lg border px-3 font-mono text-[14px] font-semibold',start===p?'border-ink bg-ink text-white':'border-line bg-white hover:bg-paper')}>{p}</button>)}</div>
   <p className="mt-2 text-[13px] text-muted">Tap the first empty label on a part-used sheet.</p>
  </SheetSection>
 </Sheet>
}
