import type {RecordRow,Stock} from '../api'
import {normaliseCode} from './scan/codes'

/** Where an asset is: with an employee (named when their row is loaded), or at a location. */
export const assetWhere=(asset:RecordRow,rows:RecordRow[])=>{
 if(asset.data.employee){const holder=rows.find(r=>r.id===asset.data.employee);return holder?'Held by '+holder.data.name:'Held by an employee'}
 return 'At '+(rows.find(r=>r.id===asset.data.location)?.data.name||'an unknown location')
}

/** Text printed beside the QR code: name or asset tag, SKU and size. */
export const labelText=(r:RecordRow)=>[r.data.name||r.data.tag,r.data.sku,r.data.size].filter(Boolean).join(' · ')

/** A row from GET /api/staff/movements (newest first, at most 500). */
export type Movement={id:string;item:string;location:string;destination:string|null;employee:string|null;actor:string;actor_name?:string|null;kind:string;quantity:number;details:Record<string,any>;created_at:string}
/** A row from GET /api/staff/holdings: what an employee holds over the full history. */
export type Holding={employee:string;item:string;quantity:number;since:string|null}
export type StockStatus='out'|'low'|'ok'
export type Balance={location:string;name:string;kind:'location'|'site'|'unknown';available:number;inspection:number}

/** The server returns at most this many movements, so older history may be missing. */
export const MOVEMENT_LIMIT=500

const newestFirst=(a:{created_at:string},b:{created_at:string})=>b.created_at.localeCompare(a.created_at)

/** Every location holding this SKU, largest first. Sites the viewer cannot see are named generically. */
export function itemBalances(itemId:string,stock:Stock[],rows:RecordRow[]):Balance[]{
 return stock.filter(s=>s.item===itemId&&(s.available>0||s.inspection>0)).map(s=>{
  const place=rows.find(r=>r.id===s.location&&(r.kind==='location'||r.kind==='site'))
  return {location:s.location,name:place?.data.name||'Site stock',kind:(place?.kind??'unknown') as Balance['kind'],available:s.available,inspection:s.inspection}
 }).sort((a,b)=>b.available-a.available||a.name.localeCompare(b.name))
}

/** Office stock (rooms, shelves and bins) that can be handed over now. Mirrors the existing low-stock rule. */
export function availableNow(itemId:string,stock:Stock[],rows:RecordRow[]){
 const offices=new Set(rows.filter(r=>r.kind==='location').map(r=>r.id))
 return stock.filter(s=>s.item===itemId&&offices.has(s.location)).reduce((t,s)=>({available:t.available+s.available,inspection:t.inspection+s.inspection}),{available:0,inspection:0})
}

export function stockStatus(item:RecordRow,available:number):StockStatus{
 if(available<=0)return 'out'
 const threshold=Number(item.data.threshold)||0
 return threshold>0&&available<=threshold?'low':'ok'
}

/** The existing dashboard rule: a positive threshold and office stock at or under it. */
export const isLowStock=(item:RecordRow,available:number)=>(Number(item.data.threshold)||0)>0&&available<=Number(item.data.threshold)

export function requestProgress(request:RecordRow){
 const lines=(request.data.lines||[]).map((l:{item:string;quantity:number})=>{
  const issued=Number(request.data.issued?.[l.item]||0)
  return {item:l.item,requested:l.quantity,issued,outstanding:Math.max(0,l.quantity-issued)}
 }) as {item:string;requested:number;issued:number;outstanding:number}[]
 const sum=(k:'requested'|'issued'|'outstanding')=>lines.reduce((n,l)=>n+l[k],0)
 return {requested:sum('requested'),issued:sum('issued'),outstanding:sum('outstanding'),lines}
}

export type MatchStrength='exact'|'phone'|'name'|'partial'
const rank:Record<MatchStrength,number>={exact:0,phone:1,name:2,partial:3}
export const matchLabel:Record<MatchStrength,string>={exact:'Exact match',phone:'Phone match',name:'Name match',partial:'Similar name'}
const digits=(v:unknown)=>String(v||'').replace(/[^0-9]/g,'')
const words=(v:unknown)=>String(v||'').toLowerCase().replace(/[^a-z\s'-]/g,' ').split(/\s+/).filter(Boolean)

/** Suggests employee records for an account-free request, strongest first. Uses the import duplicate check's normalisation. */
export function employeeMatches(request:RecordRow,employees:RecordRow[]){
 const name=words(request.data.name),phone=digits(request.data.phone)
 const out:{employee:RecordRow;strength:MatchStrength}[]=[]
 for(const employee of employees){
  const candidate=words(employee.data.name),samePhone=phone.length>=7&&digits(employee.data.phone)===phone
  const sameName=name.length>0&&name.join(' ')===candidate.join(' ')
  const similar=!sameName&&name.length>0&&candidate.length>0&&name.at(-1)===candidate.at(-1)&&name[0][0]===candidate[0][0]
  const strength:MatchStrength|null=sameName&&samePhone?'exact':samePhone?'phone':sameName?'name':similar?'partial':null
  if(strength)out.push({employee,strength})
 }
 return out.sort((a,b)=>rank[a.strength]-rank[b.strength]||Number(!!a.employee.data.ended)-Number(!!b.employee.data.ended)).slice(0,5)
}

/**
 * What one employee holds, still awaits, requested, returned and lost, from the movements and requests the viewer can see.
 * Pass the server's full-history holdings when available; otherwise holdings are estimated from the latest movements.
 */
export function employeeLedger(employeeId:string,movements:Movement[],requests:RecordRow[],exact?:Holding[]|null){
 const own=movements.filter(m=>m.employee===employeeId)
 const totals=new Map<string,{quantity:number;since:string}>()
 for(const m of own){
  if(!['issue','return','lost','damaged'].includes(m.kind))continue
  const t=totals.get(m.item)||{quantity:0,since:''}
  t.quantity+=m.kind==='issue'?m.quantity:-m.quantity
  if(m.kind==='issue'&&(!t.since||m.created_at<t.since))t.since=m.created_at
  totals.set(m.item,t)
 }
 const holds=exact?exact.filter(h=>h.employee===employeeId&&h.quantity>0).map(h=>({item:h.item,quantity:h.quantity,since:h.since||''}))
  :[...totals].filter(([,t])=>t.quantity>0).map(([item,t])=>({item,quantity:t.quantity,since:t.since}))
 const linked=requests.filter(r=>r.kind==='request'&&r.data.employee===employeeId)
 const awaiting=linked.filter(r=>['approved','partial'].includes(r.data.status)).flatMap(r=>requestProgress(r).lines.filter(l=>l.outstanding>0).map(l=>({request:r.id,item:l.item,quantity:l.outstanding})))
 const sorted=[...own].sort(newestFirst)
 return {
  holds,awaiting,
  requests:[...linked].sort(newestFirst),
  returns:sorted.filter(m=>m.kind==='return'),
  lostDamaged:sorted.filter(m=>m.kind==='lost'||m.kind==='damaged'),
  siteAssignments:sorted.filter(m=>m.kind==='transfer'),
  lastActivity:sorted[0]?.created_at??null,
  truncated:movements.length>=MOVEMENT_LIMIT,
 }
}

export type Resolved={kind:'item'|'location'|'asset';row:RecordRow;via:'sku'|'code'|'tag'|'barcode'|'id'|'name'}|{kind:'unknown';code:string}
/** Resolves a normalised scanned or typed code, in order: SKU, location code, asset tag, item barcode, record id (old QR labels), location name. */
export function resolveCode(code:string,rows:RecordRow[]):Resolved{
 const n=(v:unknown)=>normaliseCode(String(v??''))
 const id=code.trim().toLowerCase(),name=(r:RecordRow)=>String(r.data.name||'').trim().toLowerCase()
 const steps:['sku'|'code'|'tag'|'barcode'|'id'|'name',(r:RecordRow)=>boolean][]=[
  ['sku',r=>r.kind==='item'&&n(r.data.sku)===code],
  ['code',r=>r.kind==='location'&&n(r.data.code)===code],
  ['tag',r=>r.kind==='asset'&&n(r.data.tag)===code],
  ['barcode',r=>r.kind==='item'&&Array.isArray(r.data.barcodes)&&r.data.barcodes.some((b:unknown)=>n(b)===code)],
  ['id',r=>['item','location','asset'].includes(r.kind)&&r.id.toLowerCase()===id],
  ['name',r=>r.kind==='location'&&name(r)===id],
 ]
 if(code)for(const [via,test] of steps){const row=rows.find(test);if(row)return {kind:row.kind as 'item'|'location'|'asset',row,via}}
 return {kind:'unknown',code}
}

const zone='America/Edmonton'
export const formatDate=(iso:string)=>new Date(iso).toLocaleDateString('en-CA',{timeZone:zone,day:'numeric',month:'short'})
export const formatDateTime=(iso:string)=>new Date(iso).toLocaleString('en-CA',{timeZone:zone,day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'})
export const formatTime=(iso:string|number)=>new Date(iso).toLocaleTimeString('en-CA',{timeZone:zone,hour:'numeric',minute:'2-digit'})
export function relativeTime(iso:string,now=Date.now()){
 const s=Math.max(0,(now-Date.parse(iso))/1000)
 if(s<60)return 'just now'
 if(s<3600)return Math.floor(s/60)+' min'
 if(s<86400)return Math.floor(s/3600)+' h'
 if(s<86400*30)return Math.floor(s/86400)+' d'
 if(s<86400*365)return Math.floor(s/86400/30)+' mo'
 return Math.floor(s/86400/365)+' y'
}
export const daysSince=(iso:string,now=Date.now())=>Math.floor(Math.max(0,now-Date.parse(iso))/86400000)
/** Short human id for a record, e.g. R-7F3A. */
export const shortId=(prefix:string,id:string)=>prefix+'-'+id.replace(/-/g,'').slice(-4).toUpperCase()
