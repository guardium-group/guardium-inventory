import {shortId} from './inventory'

export type OrderData={lines:{item:string;quantity:number}[];received?:Record<string,number>}
/** Ordered and received per item, ids lower-cased. An item listed on two lines is one figure: the sum of its lines. */
export function orderFigures(data:OrderData):{ordered:Record<string,number>;received:Record<string,number>}{
 const ordered:Record<string,number>={},received:Record<string,number>={}
 for(const l of data.lines??[]){const k=l.item.toLowerCase();ordered[k]=(ordered[k]??0)+(Number(l.quantity)||0)}
 for(const [k,v] of Object.entries(data.received??{})){const id=k.toLowerCase();received[id]=(received[id]??0)+(Number(v)||0)}
 return {ordered,received}
}
/** True when every item has received at least its ordered total. */
export const orderComplete=(ordered:Record<string,number>,received:Record<string,number>)=>Object.entries(ordered).every(([item,q])=>(received[item]??0)>=q)
const plain=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]/g,'')
/**
 * Whether an order matches a search: its number (PO-7F3A), the number on order PDFs printed before Release 3 (the first 8 characters
 * of its id), or its supplier's name. Numbers ignore case and punctuation. An empty search matches every order.
 */
export function orderMatches(id:string,supplier:string,query:string):boolean{
 const q=query.trim().toLowerCase()
 if(!q)return true
 const n=plain(q)
 return (!!n&&(plain(shortId('PO',id)).includes(n)||plain(id.slice(0,8)).includes(n)))||supplier.toLowerCase().includes(q)
}
