import {describe,expect,it,vi,afterEach} from 'vitest'
const {rects,texts}=vi.hoisted(()=>({rects:[] as any[][],texts:[] as any[][]}))
// rect is bound per instance, so record calls through a thin subclass
vi.mock('jspdf',async(orig)=>{const m:any=await orig();return {...m,jsPDF:class extends m.jsPDF{constructor(...a:any[]){super(...a);const r=this.rect.bind(this);this.rect=(...x:any[])=>{rects.push(x);return r(...x)};const t=this.text.bind(this);this.text=(...x:any[])=>{texts.push(x);return t(...x)}}}}})
import {readFileSync} from 'node:fs'
import {jsPDF} from 'jspdf'
import {labelsPdf,type LabelFonts} from '../src/lib/labels-pdf'
import {fitLabelText,labelRects,sheetLayout,LABEL,CHAR_SPACE,type LabelContent,type Measure} from '../src/lib/labels'
const buf=(f:string)=>{const b=readFileSync(new URL(`../src/assets/fonts/${f}`,import.meta.url));return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength) as ArrayBuffer}
const fonts:LabelFonts={bold:buf('Archivo-Bold.ttf'),extraBold:buf('Archivo-ExtraBold.ttf'),mono:buf('IBMPlexMono-Medium.ttf')}
const c=(big:string,small='Small line',value='SKU-0001'):LabelContent=>({kind:'item',id:'1',small,big,value})
afterEach(()=>{rects.length=0;texts.length=0})
describe('labels pdf',()=>{
 it('embeds Archivo and IBM Plex Mono when fonts are given',async()=>{
  const pdf=await labelsPdf([c('XL')],{start:1,fonts})
  const fam=Object.keys(pdf.getFontList())
  expect(fam).toContain('Archivo');expect(fam).toContain('IBMPlexMono')
  expect(pdf.output()).toContain('FontFile2')
 })
 it('falls back to built-in fonts',async()=>{
  const out=(await labelsPdf([c('XL')],{start:1,fonts:null})).output()
  expect(out).toContain('Helvetica-Bold');expect(out).toContain('Courier');expect(out).not.toContain('FontFile2')
 })
 it('fits the storyboard big lines at 21 pt or more inside the text column',()=>{
  const pdf=new jsPDF({unit:'in',format:'letter'})
  pdf.addFileToVFS('x.ttf',Buffer.from(fonts.extraBold).toString('base64'));pdf.addFont('x.ttf','Archivo','extrabold')
  const measure=(t:string,s:number)=>{pdf.setFont('Archivo','extrabold');pdf.setFontSize(s);return pdf.getTextWidth(t)}
  const sizes:Record<string,number>={}
  for(const big of ['XL','M','One size','Handcuffs','A-03','RAD-0042','Stormtech 3-in-1 winter jacket']){
   const f=fitLabelText(c(big),(t,_f,s)=>measure(t,s)),w=Math.max(...f.big.lines.map(l=>measure(l,f.big.size)))
   sizes[big]=f.big.size
   expect(f.big.size).toBeGreaterThanOrEqual(21);expect(w).toBeLessThanOrEqual(LABEL.textW);expect(LABEL.textX+w).toBeLessThan(2.896)
  }
 })
 it('builds a sheet whose value has characters Code 128 cannot carry',async()=>{
  const pdf=await labelsPdf([c('M',undefined,'SHIRT–M')],{start:1,fonts:null})
  expect(pdf.getNumberOfPages()).toBe(1)
 })
 it('centres the value line on the label, allowing for its letter spacing',async()=>{
  const value='UNI-LSS-M',slot=sheetLayout(1,1)[0]
  await labelsPdf([c('M',undefined,value)],{start:1,fonts:null})
  const call=texts.find(a=>a[0]===value)!,ref=new jsPDF({unit:'in',format:'letter'})
  ref.setFont('courier','normal');ref.setFontSize(9.4)
  const want=slot.x+LABEL.w/2-(ref.getTextWidth(value)+(value.length-1)*CHAR_SPACE)/2
  expect(call[3].align).toBeUndefined()
  expect(call[3].charSpace).toBe(CHAR_SPACE)
  expect(call[1]).toBeCloseTo(want,6)
 })
 it('draws exactly labelRects at each slot',async()=>{
  const labels=[c('A-03',undefined,'A-03'),c('M',undefined,'RAD-0042')]
  await labelsPdf(labels,{start:1,fonts:null})
  const got=rects.map(a=>[a[0],a[1],a[2],a[3]].map(n=>+(n as number).toFixed(6)).join())
  const want=sheetLayout(1,2).flatMap((p,i)=>{const r=labelRects(labels[i].value,p);return [...r.qr,...r.bars,r.rule]}).map(r=>[r.x,r.y,r.w,r.h].map(n=>+n.toFixed(6)).join())
  expect(got).toEqual(want)
  expect(rects.every(a=>a[4]==='F')).toBe(true)
 })
})
