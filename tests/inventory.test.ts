import {describe,expect,test} from 'vitest'
import type {RecordRow,Stock} from '../src/api'
import {normaliseCode} from '../src/lib/scan/codes'
import {assetWhere,availableNow,employeeLedger,employeeMatches,itemBalances,requestProgress,resolveCode,stockStatus,type Movement} from '../src/lib/inventory'

const at='2026-11-20T12:00:00Z'
const rec=(id:string,kind:string,data:Record<string,any>,extra:Partial<RecordRow>={}):RecordRow=>({id,kind,data,created_at:at,updated_at:at,closed_at:null,...extra})
const mv=(id:string,kind:string,item:string,quantity:number,extra:Partial<Movement>={}):Movement=>({id,kind,item,quantity,location:'loc-main',destination:null,employee:'emp-1',actor:'staff',details:{},created_at:at,...extra})

const shirt=rec('item-shirt','item',{name:'Black long-sleeve shirt',sku:'UNI-LSS-M',size:'M',threshold:4})
const jacket=rec('item-jacket','item',{name:'Stormtech 3-in-1 jacket',sku:'UNI-JKT-XL',size:'XL',threshold:3})
const noThreshold=rec('item-tie','item',{name:'Tie',sku:'UNI-TIE-OS',size:'One size',threshold:0})
const main=rec('loc-main','location',{name:'Main room',type:'room'})
const shelf=rec('loc-shelf','location',{name:'Shelf B',type:'shelf'})
const site=rec('site-north','site',{name:'North Gate',checklist:['Radio']})
const rows=[shirt,jacket,noThreshold,main,shelf,site]
const stock:Stock[]=[
 {item:'item-shirt',location:'loc-main',available:14,inspection:0},
 {item:'item-jacket',location:'loc-main',available:1,inspection:0},
 {item:'item-jacket',location:'loc-shelf',available:1,inspection:1},
 {item:'item-jacket',location:'site-north',available:6,inspection:0},
 {item:'item-jacket',location:'unknown-site',available:2,inspection:0},
]

describe('stock',()=>{
 test('balances list each location with stock, largest first, and name hidden sites generically',()=>{
  const b=itemBalances('item-jacket',stock,rows)
  expect(b.map(x=>[x.name,x.kind,x.available,x.inspection])).toEqual([
   ['North Gate','site',6,0],['Site stock','unknown',2,0],['Main room','location',1,0],['Shelf B','location',1,1],
  ])
 })
 test('available now counts only room, shelf and bin stock, like the existing low-stock rule',()=>{
  expect(availableNow('item-jacket',stock,rows)).toEqual({available:2,inspection:1})
  expect(availableNow('item-missing',stock,rows)).toEqual({available:0,inspection:0})
 })
 test('status is out at zero, low at or under a positive threshold, otherwise ok',()=>{
  expect(stockStatus(jacket,2)).toBe('low')
  expect(stockStatus(jacket,3)).toBe('low')
  expect(stockStatus(jacket,4)).toBe('ok')
  expect(stockStatus(jacket,0)).toBe('out')
  expect(stockStatus(noThreshold,0)).toBe('out')
  expect(stockStatus(noThreshold,1)).toBe('ok')
 })
})

describe('requests',()=>{
 test('progress reports requested, issued and outstanding per line and in total',()=>{
  const r=rec('req','request',{status:'partial',lines:[{item:'item-shirt',quantity:2},{item:'item-jacket',quantity:1}],issued:{'item-shirt':2}})
  expect(requestProgress(r)).toEqual({requested:3,issued:2,outstanding:1,lines:[{item:'item-shirt',requested:2,issued:2,outstanding:0},{item:'item-jacket',requested:1,issued:0,outstanding:1}]})
 })
 test('employee matches rank name and phone together above either alone and skip unrelated people',()=>{
  const employees=[
   rec('e-partial','employee',{name:'J. Avery',phone:'780 555 0199',number:'0988',group:'Static guards',ended:null}),
   rec('e-exact','employee',{name:'Jordan Avery',phone:'(780) 555-0142',number:'1042',group:'Mobile guards',ended:null}),
   rec('e-phone','employee',{name:'Someone Else',phone:'780-555-0142',number:'2000',group:'Office',ended:null}),
   rec('e-none','employee',{name:'Lee Park',phone:'780-555-0100',number:'1007',group:'Static guards',ended:null}),
  ]
  const request=rec('req','request',{name:'jordan  avery',phone:'780-555-0142',lines:[]})
  expect(employeeMatches(request,employees).map(m=>[m.employee.id,m.strength])).toEqual([['e-exact','exact'],['e-phone','phone'],['e-partial','partial']])
 })
})

describe('employee ledger',()=>{
 test('holdings mirror the server outstanding rule: issued minus returned, lost and damaged',()=>{
  const movements=[
   mv('m1','issue','item-shirt',3,{created_at:'2026-11-01T10:00:00Z'}),
   mv('m2','return','item-shirt',1,{details:{condition:'Worn',reason:'Replacement needed'},created_at:'2026-11-10T10:00:00Z'}),
   mv('m3','lost','item-shirt',1,{details:{condition:'Lost on shift'},created_at:'2026-11-11T10:00:00Z'}),
   mv('m4','issue','item-jacket',1,{created_at:'2026-11-12T10:00:00Z'}),
   mv('m5','damaged','item-jacket',1,{details:{condition:'Torn'},created_at:'2026-11-13T10:00:00Z'}),
   mv('m6','issue','item-shirt',5,{employee:'emp-other'}),
   mv('m7','transfer','item-jacket',2,{destination:'site-north',created_at:'2026-11-14T10:00:00Z'}),
  ]
  const requests=[
   rec('r-approved','request',{status:'approved',employee:'emp-1',lines:[{item:'item-jacket',quantity:2}],issued:{}}),
   rec('r-partial','request',{status:'partial',employee:'emp-1',lines:[{item:'item-shirt',quantity:2},{item:'item-tie',quantity:1}],issued:{'item-shirt':2}}),
   rec('r-pending','request',{status:'pending',lines:[{item:'item-shirt',quantity:1}]}),
   rec('r-other','request',{status:'approved',employee:'emp-other',lines:[{item:'item-shirt',quantity:1}],issued:{}}),
  ]
  const l=employeeLedger('emp-1',movements,requests)
  expect(l.holds).toEqual([{item:'item-shirt',quantity:1,since:'2026-11-01T10:00:00Z'}])
  expect(l.awaiting).toEqual([{request:'r-approved',item:'item-jacket',quantity:2},{request:'r-partial',item:'item-tie',quantity:1}])
  expect(l.requests.map(r=>r.id).sort()).toEqual(['r-approved','r-partial'])
  expect(l.returns.map(m=>m.id)).toEqual(['m2'])
  expect(l.lostDamaged.map(m=>m.id)).toEqual(['m5','m3'])
  expect(l.siteAssignments.map(m=>m.id)).toEqual(['m7'])
  expect(l.lastActivity).toBe('2026-11-14T10:00:00Z')
  expect(l.truncated).toBe(false)
 })
 test('server holdings (full history) take precedence over the 500-movement estimate',()=>{
  const recent=[mv('m1','issue','item-shirt',1,{created_at:'2026-11-20T10:00:00Z'})]
  const server=[{employee:'emp-1',item:'item-shirt',quantity:3,since:'2025-01-05T10:00:00Z'},{employee:'emp-2',item:'item-shirt',quantity:9,since:null}]
  expect(employeeLedger('emp-1',recent,[],server).holds).toEqual([{item:'item-shirt',quantity:3,since:'2025-01-05T10:00:00Z'}])
  expect(employeeLedger('emp-1',recent,[]).holds).toEqual([{item:'item-shirt',quantity:1,since:'2026-11-20T10:00:00Z'}])
 })
 test('flags history that may be cut off at the 500-movement limit',()=>{
  const many=Array.from({length:500},(_,i)=>mv('m'+i,'receive','item-shirt',1,{employee:null}))
  expect(employeeLedger('emp-1',many,[]).truncated).toBe(true)
 })
})

describe('resolveCode',()=>{
 const asset=rec('asset-1','asset',{tag:'RAD-007',item:'item-radio',status:'assigned'})
 const all=[...rows,asset]
 const via=(c:string,rs=all)=>{const r=resolveCode(c,rs);return r.kind==='unknown'?r:{kind:r.kind,id:r.row.id,via:r.via}}
 test('finds a SKU typed in lower case',()=>{
  expect(via(normaliseCode(' uni-lss-m ')!)).toEqual({kind:'item',id:'item-shirt',via:'sku'})
 })
 test('finds a location by code',()=>{
  expect(via('A-03',[rec('l1','location',{name:'Aisle',code:'a-03'})])).toEqual({kind:'location',id:'l1',via:'code'})
 })
 test('finds an asset by tag',()=>{
  expect(via('RAD-007')).toEqual({kind:'asset',id:'asset-1',via:'tag'})
 })
 test('finds an item by a stored UPC-A barcode using its GTIN-13 form',()=>{
  const it=rec('i1','item',{name:'Tape',barcodes:['036000291452']})
  expect(via(normaliseCode('036000291452')!,[it])).toEqual({kind:'item',id:'i1',via:'barcode'})
  expect(via('0036000291452',[it])).toEqual({kind:'item',id:'i1',via:'barcode'})
 })
 test('finds an old label id as given and after normaliseCode uppercases it',()=>{
  const id='3f2b8c1e-0a4d-4e6b-9c7a-1d2e3f4a5b6c',l=rec(id,'location',{name:'Dock'})
  expect(via(id,[l])).toEqual({kind:'location',id,via:'id'})
  expect(via(normaliseCode(id)!,[l])).toEqual({kind:'location',id,via:'id'})
 })
 test('finds a location by its name, ignoring case',()=>{
  expect(via('MAIN ROOM',[rec('l1','location',{name:' Main room '})])).toEqual({kind:'location',id:'l1',via:'name'})
  expect(via('SHELF B')).toEqual({kind:'location',id:'loc-shelf',via:'name'})
 })
 test('exact codes beat names, and SKUs beat barcodes',()=>{
  const named=rec('l-name','location',{name:'A-03'}),coded=rec('l-code','location',{name:'Aisle',code:'A-03'})
  expect(via('A-03',[named,coded])).toEqual({kind:'location',id:'l-code',via:'code'})
  const bar=rec('i-bar','item',{name:'B',barcodes:['ABC']}),sku=rec('i-sku','item',{name:'S',sku:'abc'})
  expect(via('ABC',[bar,sku])).toEqual({kind:'item',id:'i-sku',via:'sku'})
 })
 test('returns unknown with the code when nothing matches',()=>{
  expect(resolveCode('NOPE',all)).toEqual({kind:'unknown',code:'NOPE'})
  expect(resolveCode('',all)).toEqual({kind:'unknown',code:''})
 })
})

describe('assetWhere',()=>{
 const place=rec('loc-main','location',{name:'Main room'}),jo=rec('emp-1','employee',{name:'J. Ortiz'})
 test('at a location, or an unknown one',()=>{
  expect(assetWhere(rec('a1','asset',{location:'loc-main'}),[place])).toBe('At Main room')
  expect(assetWhere(rec('a1','asset',{location:'gone'}),[place])).toBe('At an unknown location')
 })
 test('held by an employee, named when loaded and not when the viewer cannot see people',()=>{
  expect(assetWhere(rec('a1','asset',{employee:'emp-1'}),[place,jo])).toBe('Held by J. Ortiz')
  expect(assetWhere(rec('a1','asset',{employee:'emp-1'}),[place])).toBe('Held by an employee')
 })
})
