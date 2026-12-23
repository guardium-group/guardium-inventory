import {jsPDF} from 'jspdf'
import boldUrl from '../assets/fonts/Archivo-Bold.ttf?url'
import extraBoldUrl from '../assets/fonts/Archivo-ExtraBold.ttf?url'
import monoUrl from '../assets/fonts/IBMPlexMono-Medium.ttf?url'
import {CHAR_SPACE,LABEL,fitLabelText,labelRects,sheetLayout,type LabelContent} from './labels'
// Only ever imported dynamically: jsPDF and the fonts stay out of the main bundle.
export type LabelFonts={bold:ArrayBuffer;extraBold:ArrayBuffer;mono:ArrayBuffer}
/** Fetches the three font files (cached by the service worker after first use); null if any fails, so labels still print in built-in fonts. */
export async function loadLabelFonts():Promise<LabelFonts|null>{
 try{
  const [bold,extraBold,mono]=await Promise.all([boldUrl,extraBoldUrl,monoUrl].map(async u=>{
   const r=await fetch(u);if(!r.ok)throw new Error(`Font ${u} failed`)
   return r.arrayBuffer()
  }))
  return {bold,extraBold,mono}
 }catch{return null}
}
const base64=(b:ArrayBuffer)=>{
 const a=new Uint8Array(b);let s=''
 for(let i=0;i<a.length;i+=0x8000)s+=String.fromCharCode(...a.subarray(i,i+0x8000))
 return btoa(s)
}
const PT=72
export async function labelsPdf(labels:LabelContent[],{start,fonts}:{start:number;fonts:LabelFonts|null}){
 const pdf=new jsPDF({unit:'in',format:'letter'})
 const face=fonts?{small:['Archivo','bold'],big:['Archivo','extrabold'],value:['IBMPlexMono','medium']}:{small:['helvetica','bold'],big:['helvetica','bold'],value:['courier','normal']}
 if(fonts){
  for(const [file,family,style,data] of [['Archivo-Bold.ttf','Archivo','bold',fonts.bold],['Archivo-ExtraBold.ttf','Archivo','extrabold',fonts.extraBold],['IBMPlexMono-Medium.ttf','IBMPlexMono','medium',fonts.mono]] as const){
   pdf.addFileToVFS(file,base64(data));pdf.addFont(file,family,style)
  }
 }
 const use=(f:'small'|'big'|'value',pt:number)=>{pdf.setFont(face[f][0],face[f][1]);pdf.setFontSize(pt)}
 const measure=(t:string,f:'small'|'big'|'value',pt:number)=>{use(f,pt);return pdf.getTextWidth(t)}
 pdf.setFillColor('#000');pdf.setTextColor('#000')
 const slots=sheetLayout(start,labels.length)
 labels.forEach((c,i)=>{
  const s=slots[i]
  if(i>0&&s.page!==slots[i-1].page)pdf.addPage()
  const r=labelRects(c.value,s)
  for(const q of [...r.qr,...r.bars,r.rule])pdf.rect(q.x,q.y,q.w,q.h,'F')
  const t=fitLabelText(c,measure),x=s.x+LABEL.textX
  let y=s.y+LABEL.textY
  use('small',t.small.size)
  for(const l of t.small.lines){y+=t.small.size*1.2/PT;pdf.text(l,x,y,{baseline:'alphabetic'})}
  y+=4/PT
  use('big',t.big.size)
  for(const l of t.big.lines){y+=t.big.size/PT;pdf.text(l,x,y,{baseline:'alphabetic'})}
  use('value',t.value.size)
  // jsPDF's own centring mis-counts charSpace, so centre by hand and draw left-aligned
  const vx=s.x+LABEL.w/2-(pdf.getTextWidth(t.value.text)+(t.value.text.length-1)*CHAR_SPACE)/2
  pdf.text(t.value.text,vx,s.y+1.88,{baseline:'alphabetic',charSpace:CHAR_SPACE})
 })
 return pdf
}
export async function downloadLabels(labels:LabelContent[],start:number){
 const pdf=await labelsPdf(labels,{start,fonts:await loadLabelFonts()})
 pdf.save('labels.pdf')
}
