// A delivery received on the phone: lines of (item, bin, quantity), optionally against one purchase order. Pure: no storage, no React.
import {orderFigures,type OrderData} from '../orders'

export type Bin={id:string;name:string;code:string}
/** One item on the order. An item listed on two order lines is one row, its quantities summed. */
export type OrderLine={item:string;label:string;ordered:number;before:number}
export type ReceiveOrder={id:string;number:string;supplier:{name:string;phone:string;email:string};lines:OrderLine[]}
export type ReceiveLine={id:string;item:string;label:string;location:string;quantity:number}
export type ReceiveDraft={version:1;id:string;startedAt:string
 pending?:true
 /** When the list was sent and no answer came back; set together with `pending`. */
 sentAt?:string
 order?:ReceiveOrder
 /** The bin the next scan goes into. */
 bin?:string
 /** Every bin used, by id, for labels. */
 bins:Record<string,Bin>
 lines:ReceiveLine[]
 /** Packing slip or delivery note, as typed; trimmed when posted. */
 reference:string}

export const binLabel=(b:Bin)=>b.name+(b.code?' · '+b.code:'')
export const binShort=(b:Bin)=>b.code||b.name
const text=(v:unknown)=>typeof v==='string'?v:''

/** The order as the phone keeps it: one row per item, with what was received before this delivery. */
export function receiveOrder(order:{id:string;data:Record<string,any>},supplier:Record<string,unknown>|undefined,number:string,labelOf:(item:string)=>string):ReceiveOrder{
 const {ordered,received}=orderFigures(order.data as OrderData)
 return {id:order.id.toLowerCase(),number,supplier:{name:text(supplier?.name),phone:text(supplier?.phone),email:text(supplier?.email)},
  lines:Object.keys(ordered).map(item=>({item,label:labelOf(item),ordered:ordered[item],before:received[item]??0}))}
}
export function startReceive(id:string,startedAt:string,order?:ReceiveOrder):ReceiveDraft{
 return {version:1,id,startedAt,...(order?{order}:{}),bins:{},lines:[],reference:''}
}
export function setBin(d:ReceiveDraft,bin:Bin):ReceiveDraft{return {...d,bin:bin.id,bins:{...d.bins,[bin.id]:bin}}}
/** Units of an item in this delivery, across all bins. */
export const delivered=(d:ReceiveDraft,item:string)=>d.lines.filter(l=>l.item===item).reduce((n,l)=>n+l.quantity,0)
/** The most this delivery may hold of an item: what was still to come when the figures were read. No order, no limit. */
export function fits(d:ReceiveDraft,item:string):number{
 if(!d.order)return Infinity
 const l=d.order.lines.find(x=>x.item===item)
 return l?Math.max(0,l.ordered-l.before):0
}
export type AddResult={ok:true;draft:ReceiveDraft;line:string}|{ok:false;reason:'no-bin'|'off-order'|'over';fits:number}
/** One scan: adds 1 to the item in the current bin. Refused before any bin, for an item not on the order, or past what is still to come. */
export function addScan(d:ReceiveDraft,item:string,label:string,newId:()=>string):AddResult{
 if(!d.bin)return {ok:false,reason:'no-bin',fits:0}
 if(d.order&&!d.order.lines.some(l=>l.item===item))return {ok:false,reason:'off-order',fits:0}
 const max=fits(d,item)
 if(delivered(d,item)+1>max)return {ok:false,reason:'over',fits:max}
 const at=d.lines.find(l=>l.item===item&&l.location===d.bin)
 if(at)return {ok:true,line:at.id,draft:{...d,lines:d.lines.map(l=>l===at?{...l,quantity:l.quantity+1}:l)}}
 const line:ReceiveLine={id:newId(),item,label,location:d.bin,quantity:1}
 return {ok:true,line:line.id,draft:{...d,lines:[...d.lines,line]}}
}
export type SetResult={ok:true;draft:ReceiveDraft}|{ok:false;reason:'over';fits:number}
/** A typed quantity. 0 removes the line. A rise past what is still to come is refused; a cut is always allowed. */
export function setQuantity(d:ReceiveDraft,lineId:string,n:number):SetResult{
 const line=d.lines.find(l=>l.id===lineId)
 if(!line)return {ok:true,draft:d}
 const max=fits(d,line.item)
 if(n>line.quantity&&delivered(d,line.item)-line.quantity+n>max)return {ok:false,reason:'over',fits:max}
 return {ok:true,draft:{...d,lines:n===0?d.lines.filter(l=>l.id!==lineId):d.lines.map(l=>l.id===lineId?{...l,quantity:n}:l)}}
}
/** Items this delivery holds more of than still fits: only after the order's figures changed (applyOrderConflict). */
export function overItems(d:ReceiveDraft):{item:string;label:string;received:number;ordered:number;fits:number}[]{
 if(!d.order)return []
 return d.order.lines.filter(l=>delivered(d,l.item)>Math.max(0,l.ordered-l.before))
  .map(l=>({item:l.item,label:l.label,received:l.before,ordered:l.ordered,fits:Math.max(0,l.ordered-l.before)}))
}
/** The server's received figures (from a 409 over_receipt) replace what the phone read when the list started. */
export function applyOrderConflict(d:ReceiveDraft,received:Record<string,number>):ReceiveDraft{
 if(!d.order)return d
 const now=orderFigures({lines:[],received}).received
 return {...d,order:{...d.order,lines:d.order.lines.map(l=>({...l,before:now[l.item]??0}))}}
}
/** Receive without the order (inventory staff, after it was closed): lines and bins stay. */
export function dropOrder(d:ReceiveDraft):ReceiveDraft{const {order:_,...rest}=d;return rest}
export const canPost=(d:ReceiveDraft)=>d.lines.length>0&&!d.pending&&overItems(d).length===0
/** Lines grouped by bin, in the order the bins were first used. */
export function groups(d:ReceiveDraft):{bin:Bin;lines:ReceiveLine[];units:number}[]{
 const by=new Map<string,ReceiveLine[]>()
 for(const l of d.lines)by.set(l.location,[...(by.get(l.location)??[]),l])
 return [...by].map(([id,lines])=>({bin:d.bins[id]??{id,name:'A location',code:''},lines,units:lines.reduce((n,l)=>n+l.quantity,0)}))
}
export function summary(d:ReceiveDraft){
 const ol=d.order?.lines??[]
 return {
  units:d.lines.reduce((n,l)=>n+l.quantity,0),
  bins:new Set(d.lines.map(l=>l.location)).size,
  lines:d.lines.length,
  onOrder:ol.filter(l=>delivered(d,l.item)>0).length,
  orderLines:ol.length,
  left:ol.map(l=>({item:l.item,label:l.label,quantity:l.ordered-l.before-delivered(d,l.item)})).filter(x=>x.quantity>0),
 }
}
export function toBatch(d:ReceiveDraft){
 const reference=d.reference.trim()
 return {id:d.id,kind:'receive' as const,...(d.order?{order:d.order.id}:{}),...(reference?{reference}:{}),
  lines:d.lines.map(({id,item,location,quantity})=>({id,item,location,quantity}))}
}
/** Order lines still to come after posting, read from the server's figures, so receipts made meanwhile count. */
export function leftAfter(order:ReceiveOrder,received:Record<string,number>):number{
 const now=orderFigures({lines:[],received}).received
 return order.lines.filter(l=>(now[l.item]??0)<l.ordered).length
}

const plural=(n:number,one:string,many:string)=>n+' '+(n===1?one:many)
export type PostedLine={id:string;item:string;location:string;quantity:number}
export type PostedOrder={id:string;status:string;received:Record<string,number>}
/** "Received 38 units into 2 bins. PO-7F3A is now partly received: 2 lines still to come." Totals and the order's status come from the server's answer. */
export function postedText(order:ReceiveOrder|undefined,posted:PostedLine[],answer?:PostedOrder):string{
 const units=posted.reduce((n,p)=>n+p.quantity,0),bins=new Set(posted.map(p=>p.location.toLowerCase())).size
 const head='Received '+plural(units,'unit','units')+' into '+plural(bins,'bin','bins')+'.'
 if(!order||!answer)return head
 if(answer.status==='received')return head+' '+order.number+' is now fully received.'
 if(answer.status==='partial')return head+' '+order.number+' is now partly received: '+plural(leftAfter(order,answer.received),'line','lines')+' still to come.'
 if(answer.status==='cancelled')return head+' '+order.number+' has since been cancelled.'
 return head
}
