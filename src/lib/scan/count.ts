export type StockRow={item:string;location:string;available:number;inspection:number}
export type Stale={was:number;last?:{kind:string;quantity:number;at:string}}
export type CountLine={id:string;item:string;label:string;counted:number;expected:number;confirmed?:true;stale?:Stale}
export type CountDraft={version:1;id:string;location:string;locationLabel:string;startedAt:string
 pending?:true
 /** When the list was sent and no answer came back; set together with `pending`. */
 sentAt?:string
 expected:Record<string,{available:number;label:string}>
 inspection:number
 /** Item to units awaiting inspection here when the count started (countable items with some). Missing in older drafts. */
 inspectionBy?:Record<string,number>
 lines:CountLine[]}
export type Conflict={line:string;item:string;expected:number;now:number;last?:{kind:string;quantity:number;at:string}}
export type Posted={id:string;item:string;kind:'increase'|'decrease';quantity:number;reason:'Opening count'|'Stock count';before:number;counted:number}

/** Begins a count of one location from fresh stock rows; asset-tracked items are left out (spec §5.1). */
export function startCount(o:{id:string;location:string;locationLabel:string;startedAt:string;stock:StockRow[];labelOf:(item:string)=>string;countable:(item:string)=>boolean}):CountDraft{
 const rows=o.stock.filter(r=>r.location===o.location&&o.countable(r.item))
 return {version:1,id:o.id,location:o.location,locationLabel:o.locationLabel,startedAt:o.startedAt,
  expected:Object.fromEntries(rows.map(r=>[r.item,{available:r.available,label:o.labelOf(r.item)}])),
  inspection:rows.reduce((s,r)=>s+r.inspection,0),inspectionBy:Object.fromEntries(rows.filter(r=>r.inspection>0).map(r=>[r.item,r.inspection])),lines:[]}
}

/** One more unit of `item`; the first scan adds the line and fixes its movement id. A scan clears a confirmed 0. */
export function addScan(d:CountDraft,item:string,label:string,newId:()=>string):CountDraft{
 if(d.lines.some(l=>l.item===item))return {...d,lines:d.lines.map(l=>{
  if(l.item!==item)return l
  const {confirmed:_,...rest}=l
  return {...rest,counted:l.counted+1}
 })}
 return {...d,lines:[...d.lines,{id:newId(),item,label,counted:1,expected:d.expected[item]?.available??0}]}
}

/** Counted minus expected: what the post would change. */
export function changeOf(l:CountLine):number{return l.counted-l.expected}

/** Sets an existing line to a typed figure (0 to 1,000,000), replacing the scans. A typed figure is a fresh count against the line's current `expected`, so it clears `stale`. */
export function setCount(d:CountDraft,item:string,n:number):CountDraft{
 if(!Number.isInteger(n)||n<0||n>1_000_000)throw new RangeError('Count must be a whole number from 0 to 1,000,000')
 if(!d.lines.some(l=>l.item===item))return d
 return {...d,lines:d.lines.map(l=>{
  if(l.item!==item)return l
  const {confirmed:_,stale:__,...rest}=l
  return {...rest,counted:n}
 })}
}

/** Records "none here" for an item: a line of 0, marked confirmed. */
export function confirmZero(d:CountDraft,item:string,newId:()=>string):CountDraft{
 if(d.lines.some(l=>l.item===item))return {...d,lines:d.lines.map(l=>l.item===item?{...l,counted:0,confirmed:true}:l)}
 return {...d,lines:[...d.lines,{id:newId(),item,label:d.expected[item]?.label??item,counted:0,expected:d.expected[item]?.available??0,confirmed:true}]}
}

/** Items on record here with stock that have no line yet, by label. */
export function notScanned(d:CountDraft):{item:string;label:string;available:number}[]{
 const seen=new Set(d.lines.map(l=>l.item))
 return Object.entries(d.expected).filter(([i,e])=>e.available>0&&!seen.has(i)).map(([item,e])=>({item,label:e.label,available:e.available})).sort((a,b)=>a.label.localeCompare(b.label))
}

/** Posting needs at least one line, nothing left unscanned and no stale line. */
export function canPost(d:CountDraft):boolean{return d.lines.length>0&&notScanned(d).length===0&&!d.lines.some(l=>l.stale)}

/** True when a scanned location is not the one being counted; the screen says "finish first". */
export function isOtherLocation(d:CountDraft,location:string):boolean{return location!==d.location}

/** Takes each fresh figure as the new starting figure and marks its line stale until it is counted again. */
export function applyConflicts(d:CountDraft,conflicts:Conflict[]):CountDraft{
 const by=new Map(conflicts.map(c=>[c.item,c]))
 const expected={...d.expected}
 for(const c of conflicts)expected[c.item]={available:c.now,label:d.expected[c.item]?.label??d.lines.find(l=>l.item===c.item)?.label??c.item}
 return {...d,expected,lines:d.lines.map(l=>{
  const c=by.get(l.item)
  return c?{...l,expected:c.now,stale:{was:l.expected,last:c.last}}:l
 })}
}

/** Drops an item's line so it counts from scratch; an abandoned recount can't post a false decrease. */
export function recount(d:CountDraft,item:string):CountDraft{return {...d,lines:d.lines.filter(l=>l.item!==item)}}

/** Lines with something counted, and the units across them. */
export function totals(d:CountDraft):{items:number;units:number}{
 return {items:d.lines.filter(l=>l.counted>0).length,units:d.lines.reduce((s,l)=>s+l.counted,0)}
}

/** The post body: every line, unchanged ones too, so the server checks them all. */
export function toBatch(d:CountDraft):{id:string;kind:'count';location:string;startedAt:string;lines:{id:string;item:string;counted:number;expected:number}[]}{
 return {id:d.id,kind:'count',location:d.location,startedAt:d.startedAt,lines:d.lines.map(l=>({id:l.id,item:l.item,counted:l.counted,expected:l.expected}))}
}

/** Lines and units posted as increases and decreases; `unchanged` is passed through. */
export function summarise(posted:Posted[],unchanged:number):{increases:{lines:number;units:number};decreases:{lines:number;units:number};unchanged:number}{
 const sum=(k:Posted['kind'])=>{const p=posted.filter(x=>x.kind===k);return {lines:p.length,units:p.reduce((s,x)=>s+x.quantity,0)}}
 return {increases:sum('increase'),decreases:sum('decrease'),unchanged}
}
