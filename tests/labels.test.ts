import {describe,expect,it} from 'vitest'
import {barModuleMm,barsFit,barsProblem,labelPatterns,labelRects,labelContent,sheetLayout,fitLabelText,CHAR_SPACE,LABEL,MIN_MODULE_MM} from '../src/lib/labels'
import {rasterise,readCodes} from './helpers/raster'
import type {RecordRow} from '../src/api'
const row=(id:string,kind:string,data:any):RecordRow=>({id,kind,data,created_at:'',updated_at:'',closed_at:null} as any)
describe('sheet layout',()=>{
 it('places the 10 slots at Avery 5163 positions',()=>{
  const l=sheetLayout(1,10)
  expect(l[0]).toEqual({page:0,slot:1,x:0.15625,y:0.5})
  expect(l[1]).toEqual({page:0,slot:2,x:4.34375,y:0.5})
  expect(l[9]).toEqual({page:0,slot:10,x:4.34375,y:8.5})
 })
 it('continues on a new page from slot 1',()=>{
  const l=sheetLayout(4,9)
  expect(l.map(s=>[s.page,s.slot])).toEqual([[0,4],[0,5],[0,6],[0,7],[0,8],[0,9],[0,10],[1,1],[1,2]])
 })
 it('rejects a start slot outside 1-10',()=>{
  expect(()=>sheetLayout(0,1)).toThrow()
  expect(()=>sheetLayout(11,1)).toThrow()
  expect(()=>sheetLayout(1.5,1)).toThrow()
 })
})
describe('label content',()=>{
 it('throws for a location without a code',()=>{
  expect(()=>labelContent(row('l1','location',{name:'Shelf'}),[])).toThrow('Add a location code before printing this label')
 })
 it('item with a size: name small, size big, SKU value',()=>{
  expect(labelContent(row('i1','item',{name:'Shirt',sku:'SHIRT-XL',size:'XL',category:'uniform'}),[])).toEqual({kind:'item',id:'i1',small:'Shirt',big:'XL',value:'SHIRT-XL'})
 })
 it('item without a size: category small, name big',()=>{
  expect(labelContent(row('i2','item',{name:'Handcuffs',sku:'HC-1',category:'site'}),[])).toMatchObject({small:'Site item',big:'Handcuffs',value:'HC-1'})
 })
 it('One size counts as a size',()=>{
  expect(labelContent(row('i3','item',{name:'Toque',sku:'TQ',size:'One size',category:'uniform'}),[])).toMatchObject({small:'Toque',big:'One size'})
 })
 it('location: name small, code big and value',()=>{
  expect(labelContent(row('l2','location',{name:'Inventory room · Shelf A · Bin 3',code:'A-03'}),[])).toEqual({kind:'location',id:'l2',small:'Inventory room · Shelf A · Bin 3',big:'A-03',value:'A-03'})
 })
 it('asset: item name and serial small, tag big and value',()=>{
  const rows=[row('i9','item',{name:'Radio'})]
  expect(labelContent(row('a1','asset',{tag:'RAD-0042',item:'i9',serial:'7H2-55190'}),rows)).toEqual({kind:'asset',id:'a1',small:'Radio · Serial 7H2-55190',big:'RAD-0042',value:'RAD-0042'})
  expect(labelContent(row('a2','asset',{tag:'RAD-0043',item:'i9'}),rows).small).toBe('Radio')
 })
})

const VALUES=['SHIRT-XL','SWEATER-2XL','JACKET-M','A-03','RAD-0042','RM-1','0036000291452','ABCDEFGHIJ-123456789']
const IN=25.4
describe('patterns that read back',()=>{
 for(const v of VALUES)it(`round-trips ${v}`,async()=>{
  const r=labelRects(v,{x:0,y:0}),qb={x:4-0.146-0.958-0.1,y:0.146-0.1,w:1.158,h:1.158}
  expect(await readCodes(rasterise(r.qr,qb),['QRCode'])).toEqual([v])
  const bb={x:0,y:1.292-0.1,w:4,h:0.4375+0.2}
  expect(r.bars.length).toBeGreaterThan(0)
  expect(await readCodes(rasterise(r.bars,bb),['Code128'])).toEqual([v])
 },20000)
 it('a 40-character value has no bars but its QR reads back',async()=>{
  const v='ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCD'
  expect(barsFit(v)).toBe(false)
  expect(barModuleMm(v)).toBeNull()
  const r=labelRects(v,{x:0,y:0})
  expect(r.bars).toEqual([])
  expect(await readCodes(rasterise(r.qr,{x:4-0.146-0.958-0.1,y:0.046,w:1.158,h:1.158}),['QRCode'])).toEqual([v])
 },20000)
 it('minimum module is 0.33 mm',()=>expect(MIN_MODULE_MM).toBe(0.33))
})
describe('values Code 128 cannot carry',()=>{
 for(const v of ['SHIRT–M','SHIRT’S','2×4','½ IN','CAFÉ-1','A'.repeat(250)])it(`gives ${v.length>20?'a 250-character value':v} no bars, but its QR reads back`,async()=>{
  if(!/^[\x20-\x7E]+$/.test(v))expect(labelPatterns(v).bars).toBe('')
  expect(barModuleMm(v)).toBeNull()
  expect(barsFit(v)).toBe(false)
  const r=labelRects(v,{x:0,y:0})
  expect(r.bars).toEqual([])
  expect(await readCodes(rasterise(r.qr,{x:4-0.146-0.958-0.1,y:0.046,w:1.158,h:1.158}),['QRCode'])).toEqual([v])
 },20000)
 it('names the problem: characters, long, or none',()=>{
  expect(barsProblem('SHIRT–M')).toBe('characters')
  expect(barsProblem('CAFÉ-1')).toBe('characters')
  expect(barsProblem('A'.repeat(250))).toBe('long')
  expect(barsProblem('SHIRT-XL')).toBeNull()
 })
})
describe('clear space',()=>{
 for(const v of VALUES)it(`keeps ${v} clear`,()=>{
  const r=labelRects(v,{x:0,y:0}),size=labelPatterns(v).qr.length,m=0.958/(size+4),mm=1.5/IN,eps=1e-9
  const x0=Math.min(...r.qr.map(q=>q.x)),x1=Math.max(...r.qr.map(q=>q.x+q.w)),y0=Math.min(...r.qr.map(q=>q.y)),y1=Math.max(...r.qr.map(q=>q.y+q.h))
  expect(x0-(0.167+2.56)).toBeGreaterThanOrEqual(4*m-eps)
  expect(r.rule.y-y1).toBeGreaterThanOrEqual(4*m-eps)
  expect(x0).toBeGreaterThanOrEqual(4*m+mm-eps)
  expect(y0).toBeGreaterThanOrEqual(4*m+mm-eps)
  expect(4-x1).toBeGreaterThanOrEqual(4*m+mm-eps)
  expect(2-y1).toBeGreaterThanOrEqual(4*m+mm-eps)
  const bm=barModuleMm(v)!/IN,b0=Math.min(...r.bars.map(b=>b.x)),b1=Math.max(...r.bars.map(b=>b.x+b.w))
  expect(b0).toBeGreaterThanOrEqual(10*bm+mm-eps)
  expect(4-b1).toBeGreaterThanOrEqual(10*bm+mm-eps)
  expect(r.rule).toMatchObject({y:1.208,x:0.167,w:4-0.334})
  expect(r.rule.h).toBeCloseTo(0.75/72,9)
 })
})

describe('value line fit',()=>{
 const measure=(t:string,_f:string,size:number)=>t.length*size*0.6/72
 const room=(LABEL.w*25.4-2*1.5)/25.4,width=(t:string,size:number)=>measure(t,'value',size)+(t.length-1)*CHAR_SPACE
 const val=(v:string)=>fitLabelText({kind:'item' as const,id:'x',small:'s',big:'b',value:v},measure).value
 it('keeps a short value at 9.4 pt',()=>expect(val('UNI-LSS-M')).toEqual({text:'UNI-LSS-M',size:9.4}))
 it('shrinks a 48-character value, keeping every character',()=>{
  const v='A'.repeat(48),f=val(v)
  expect(f.size).toBeLessThan(9.4);expect(f.size).toBeGreaterThanOrEqual(6)
  expect(f.text).toBe(v);expect(width(f.text,f.size)).toBeLessThanOrEqual(room)
 })
 it('shrinks a 60-character value to the 6 pt floor and fits',()=>{
  const f=val('B'.repeat(60))
  expect(f.size).toBe(6);expect(width(f.text,f.size)).toBeLessThanOrEqual(room)
 })
 it('cuts a 250-character value with an ellipsis at 6 pt, and it fits',()=>{
  const f=val('C'.repeat(250))
  expect(f.size).toBe(6);expect(f.text.endsWith('…')).toBe(true);expect(f.text.length).toBeLessThan(250)
  expect(width(f.text,f.size)).toBeLessThanOrEqual(room)
 })
})
describe('text fitting',()=>{
 const measure=(t:string,_f:string,size:number)=>t.length*size*0.6/72
 const c=(small:string,big:string)=>({kind:'item' as const,id:'x',small,big,value:'V'})
 it('keeps a short big line at 42 pt',()=>{
  const f=fitLabelText(c('Shirt','XL'),measure)
  expect(f.big).toEqual({lines:['XL'],size:42})
  expect(f.small).toEqual({lines:['Shirt'],size:11.5})
  expect(f.value).toEqual({text:'V',size:9.4})
 })
 it('shrinks, then wraps a long name to 2 lines at 21 pt',()=>{
  const f=fitLabelText(c('Uniform','Safety vest large'),measure)
  expect(f.big.size).toBe(21)
  expect(f.big.lines).toEqual(['Safety vest','large'])
 })
 it('ends the second line with an ellipsis when a third would be needed',()=>{
  const f=fitLabelText(c('Uniform','Reflective safety vest with pockets and straps'),measure)
  expect(f.big.lines).toHaveLength(2)
  expect(f.big.lines[1].endsWith('…')).toBe(true)
  expect(measure(f.big.lines[1],'big',21)).toBeLessThanOrEqual(2.56)
 })
 it('breaks a 30-character word between characters',()=>{
  const w='A'.repeat(30),f=fitLabelText(c('x',w),measure)
  expect(f.big.size).toBe(21)
  expect(f.big.lines.length).toBe(2)
  expect(f.big.lines.join('').replace('…','').length).toBeGreaterThan(20)
  expect(f.big.lines.every(l=>measure(l,'big',21)<=2.56)).toBe(true)
 })
 it('drops a 2-line small line to 1 line when small and big together overflow',()=>{
  const small='Inventory room · Shelf A · Bin 3 · Back wall left side',big='Reflective safety vest large',
   two=fitLabelText(c(small,'Vest wear'),measure)
  expect(two.small.lines).toHaveLength(2)
  const f=fitLabelText(c(small,big),measure)
  expect(f.big.lines).toHaveLength(2)
  expect(f.small.lines).toHaveLength(1)
  expect(f.small.lines[0].endsWith('…')).toBe(true)
 })
})
