import QR from 'qrcode'
import JsBarcode from 'jsbarcode'
import type {RecordRow} from '../api'

export const LABEL={w:4,h:2,textX:0.167,textY:0.167,textW:2.56,textH:0.98,qrBox:0.958,qrRight:0.146,qrTop:0.146,ruleY:1.208,rulePt:0.75,ruleInset:0.167,barsTop:1.292,barsH:0.4375}
export const MIN_MODULE_MM=0.33,MAX_MODULE_MM=0.5
export const AVERY_5163={pageW:8.5,pageH:11,top:0.5,left:0.15625,colPitch:4.1875,rowPitch:2,cols:2,rows:5,w:4,h:2}
export type LabelKind='item'|'location'|'asset'
export type LabelContent={kind:LabelKind;id:string;small:string;big:string;value:string}
const CATEGORY_NAME:Record<string,string>={uniform:'Uniform',site:'Site item',office:'Office item',it:'IT item'}

/** What a label says: small line, big line and the value that the QR code and bars carry. */
export function labelContent(row:RecordRow,rows:RecordRow[]):LabelContent{
 const d=row.data,kind=row.kind as LabelKind,id=row.id
 if(kind==='location'){
  if(!d.code)throw new Error('Add a location code before printing this label')
  return {kind,id,small:d.name,big:d.code,value:d.code}
 }
 if(kind==='asset'){
  const item=rows.find(r=>r.id===d.item)?.data.name||''
  return {kind,id,small:d.serial?`${item} · Serial ${d.serial}`:item,big:d.tag,value:d.tag}
 }
 return d.size?{kind,id,small:d.name,big:d.size,value:d.sku}:{kind,id,small:CATEGORY_NAME[d.category]||'',big:d.name,value:d.sku}
}

/** Label positions on the sheet: slots run across then down; the first page starts at `start`, later pages at slot 1. */
export function sheetLayout(start:number,count:number){
 if(!Number.isInteger(start)||start<1||start>AVERY_5163.cols*AVERY_5163.rows)throw new Error('Start slot must be 1 to 10')
 const per=AVERY_5163.cols*AVERY_5163.rows,out:{page:number;slot:number;x:number;y:number}[]=[]
 for(let i=0;i<count;i++){
  const n=start-1+i,slot=n%per+1,col=(slot-1)%AVERY_5163.cols,rw=Math.floor((slot-1)/AVERY_5163.cols)
  out.push({page:Math.floor(n/per),slot,x:AVERY_5163.left+col*AVERY_5163.colPitch,y:AVERY_5163.top+rw*AVERY_5163.rowPitch})
 }
 return out
}

/** The QR code (error correction M) as dark/light modules, and the Code 128 bars as a string of 1s and 0s. */
export function labelPatterns(value:string):{qr:boolean[][];bars:string}{
 const {size,data}=QR.create(value,{errorCorrectionLevel:'M'}).modules,qr:boolean[][]=[]
 for(let y=0;y<size;y++)qr.push(Array.from({length:size},(_,x)=>!!data[y*size+x]))
 return {qr,bars:code128(value)}
}
/** Code 128 bars for printable ASCII only; '' for anything else, or anything JsBarcode will not encode (it throws, and mis-encodes characters like É). */
function code128(value:string){
 if(!/^[\x20-\x7E]+$/.test(value))return ''
 try{const o:any={};JsBarcode(o,value,{format:'CODE128'});return o.encodings.map((e:any)=>e.data).join('') as string}catch{return ''}
}
export const CHAR_SPACE=0.02
const MM=25.4,LABEL_MM=LABEL.w*MM,CLEAR_MM=1.5
/** Bar module width in mm: up to 0.5, narrowed so 10 modules plus 1.5 mm stay clear each side; null when under MIN_MODULE_MM. */
export function barModuleMm(value:string):number|null{
 const n=code128(value).length
 if(!n)return null
 const m=Math.min(MAX_MODULE_MM,(LABEL_MM-2*CLEAR_MM)/(n+20))
 return m<MIN_MODULE_MM?null:m
}
export const barsFit=(value:string)=>barModuleMm(value)!==null
/** Why a value gets no bars: 'characters' Code 128 can't carry, 'long' for too wide, or null when bars fit. */
export function barsProblem(value:string):'long'|'characters'|null{
 if(!value||barsFit(value))return null
 return code128(value)?'long':'characters'
}
export type Rect={x:number;y:number;w:number;h:number}
/** Everything a label draws as rectangles, in inches on the page, for a label whose top-left is `origin`. */
export function labelRects(value:string,origin:{x:number;y:number}):{qr:Rect[];bars:Rect[];rule:Rect}{
 const {qr:grid,bars:pattern}=labelPatterns(value),qr:Rect[]=[],bars:Rect[]=[]
 const mod=LABEL.qrBox/(grid.length+4),qx=origin.x+LABEL.w-LABEL.qrRight-LABEL.qrBox+2*mod,qy=origin.y+LABEL.qrTop+2*mod
 grid.forEach((line,y)=>{for(let x=0;x<line.length;x++)if(line[x]){
  const last=qr[qr.length-1],ry=qy+y*mod
  if(last&&last.y===ry&&Math.abs(last.x+last.w-(qx+x*mod))<1e-12)last.w+=mod;else qr.push({x:qx+x*mod,y:ry,w:mod,h:mod})
 }})
 const mm=barModuleMm(value)
 if(mm!==null){
  const m=mm/MM,x0=origin.x+(LABEL.w-pattern.length*m)/2
  for(let i=0;i<pattern.length;i++)if(pattern[i]==='1'){
   const last=bars[bars.length-1],x=x0+i*m
   if(last&&pattern[i-1]==='1')last.w+=m;else bars.push({x,y:origin.y+LABEL.barsTop,w:m,h:LABEL.barsH})
  }
 }
 return {qr,bars,rule:{x:origin.x+LABEL.ruleInset,y:origin.y+LABEL.ruleY,w:LABEL.w-2*LABEL.ruleInset,h:LABEL.rulePt/72}}
}

export type Measure=(text:string,font:'small'|'big'|'value',sizePt:number)=>number
/** Greedy word wrap into lines no wider than `width`; a word wider than a line breaks between characters. */
function wrap(text:string,font:'small'|'big',size:number,width:number,measure:Measure){
 const fits=(t:string)=>measure(t,font,size)<=width,lines:string[]=[]
 let cur=''
 for(const word of text.split(/\s+/).filter(Boolean)){
  if(cur&&fits(`${cur} ${word}`)){cur+=` ${word}`;continue}
  if(cur)lines.push(cur)
  cur=''
  let rest=word
  while(!fits(rest)){
   let n=rest.length-1
   while(n>1&&!fits(rest.slice(0,n)))n--
   lines.push(rest.slice(0,n));rest=rest.slice(n)
  }
  cur=rest
 }
 if(cur)lines.push(cur)
 return lines
}
/** Keeps at most `max` lines; when text is cut the last line ends in an ellipsis that still fits. */
function clamp(lines:string[],max:number,font:'small'|'big',size:number,width:number,measure:Measure){
 if(lines.length<=max)return lines
 let last=lines[max-1]
 while(last.length>1&&measure(`${last}…`,font,size)>width)last=last.slice(0,-1)
 return [...lines.slice(0,max-1),`${last.trimEnd()}…`]
}
/** Fits the label's text into its column: small 11.5 pt (2 lines), big 42 pt shrinking to 21 pt then 2 lines, value 9.4 pt shrinking to 6 pt, then cut with an ellipsis (the QR code still carries all of it). */
export function fitLabelText(c:LabelContent,measure:Measure){
 const W=LABEL.textW,SMALL=11.5,all=wrap(c.small,'small',SMALL,W,measure)
 let big:{lines:string[];size:number}|undefined
 for(let size=42;size>=21&&!big;size-=0.5)if(measure(c.big,'big',size)<=W)big={lines:[c.big],size}
 big??={lines:clamp(wrap(c.big,'big',21,W,measure),2,'big',21,W,measure),size:21}
 let small=clamp(all,2,'small',SMALL,W,measure)
 const height=(n:number)=>n*SMALL*1.2+4+big.lines.length*big.size
 if(small.length===2&&height(2)>LABEL.textH*72)small=clamp(all,1,'small',SMALL,W,measure)
 const room=(LABEL_MM-2*CLEAR_MM)/MM,vw=(t:string,size:number)=>measure(t,'value',size)+(t.length-1)*CHAR_SPACE
 let value={text:c.value,size:9.4}
 while(vw(value.text,value.size)>room&&value.size>6)value={text:c.value,size:Math.max(6,Math.round((value.size-0.2)*10)/10)}
 if(vw(value.text,value.size)>room){let t=c.value;while(t.length>1&&vw(`${t}…`,6)>room)t=t.slice(0,-1);value={text:`${t.trimEnd()}…`,size:6}}
 return {small:{lines:small,size:11.5 as const},big,value}
}
