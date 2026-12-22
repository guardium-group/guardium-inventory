// What changed in a record or staff account, for the activity log. Values only for stock records (spec §3.3).
export type Change={field:string;before?:unknown;after?:unknown;added?:unknown[];removed?:unknown[]}
export type Access={active:boolean;permissions:string[];sites:string[];name:string|null}

const canon=(v:unknown):string|undefined=>JSON.stringify(v,(_,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x)
const plain=(v:unknown)=>Array.isArray(v)&&v.every(x=>x===null||['string','number','boolean'].includes(typeof x))
const diff=(b:unknown[],a:unknown[])=>({added:a.filter(x=>!b.includes(x)),removed:b.filter(x=>!a.includes(x))})

export function describeChange(kind:string,before:Record<string,unknown>|null,after:Record<string,unknown>):Change[]{
 const old=before??{},fields=[...Object.keys(after),...Object.keys(old).filter(k=>!(k in after))]
 const shows=(f:string)=>['item','location','manufacturer','reason','asset'].includes(kind)||(kind==='order'&&(f==='lines'||f==='status'))
 return fields.filter(f=>f!=='gps'&&canon(old[f])!==canon(after[f])).map((field):Change=>{
  if(!shows(field))return {field}
  const b=old[field],a=after[field]
  if((plain(b)||b===undefined)&&(plain(a)||a===undefined)&&(b!==undefined||a!==undefined)&&(Array.isArray(b)||Array.isArray(a)))return {field,...diff((b as unknown[]|undefined)??[],(a as unknown[]|undefined)??[])}
  return {field,...(b!==undefined&&{before:b}),...(a!==undefined&&{after:a})}
 })
}

export function describeAccess(before:Access|null,after:Access):Change[]{
 const out:Change[]=[]
 if(before?.active!==after.active)out.push({field:'active',...(before&&{before:before.active}),after:after.active})
 for(const field of ['permissions','sites'] as const){
  const d=diff(before?.[field]??[],after[field])
  if(d.added.length||d.removed.length)out.push({field,...d})
 }
 if((before?.name??null)!==after.name)out.push({field:'name'})
 return out
}
