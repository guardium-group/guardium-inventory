/** A code counts once while in view, and again only after `rearmMs` without being seen. A different code counts at once (spec §4.1). */
export function createRepeatFilter({rearmMs=1000,now=()=>Date.now()}:{rearmMs?:number;now?:()=>number}={}){
 const seen=new Map<string,number>()
 return {accept(code:string){
  const t=now(),last=seen.get(code)
  for(const [k,at] of seen)if(t-at>rearmMs)seen.delete(k)
  seen.set(code,t)
  return last===undefined||t-last>rearmMs
 }}
}
