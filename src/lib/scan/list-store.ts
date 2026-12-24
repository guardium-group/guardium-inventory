// Lists saved on the phone while scanning: a count, a delivery. Every read, save and removal runs one after another on one queue.
// Each local() call opens IndexedDB on its own, so without the queue an older list could be written last after fast scans.
import {local,remove} from '../../offline'
import {formatDate,formatTime} from '../inventory'

/** Storage keys. The count key is the one Release 2 used, so counts in progress survive the update. */
export const listKey={
 count:(staffId:string)=>'scan-draft:'+staffId,
 receive:(staffId:string)=>'receive-draft:'+staffId,
}
export type Outcome<T>={ok:true;value:T}|{ok:false}
let chain:Promise<unknown>=Promise.resolve()
function queue<T>(job:()=>Promise<T>):Promise<Outcome<T>>{
 const next=chain.then(job).then((value):Outcome<T>=>({ok:true,value}),():Outcome<T>=>({ok:false}))
 chain=next
 return next
}
/** The saved list (undefined when there is none), or `ok:false` when the phone couldn't be read: not the same as "no list". */
export function readList<T>(key:string){return queue(()=>local<T>(key))}
/** Resolves true once the list is written, false if the phone refused it. Never rejects; callers that don't wait use `void`. */
export function saveList<T>(key:string,value:T){return queue(()=>local(key,value)).then(r=>r.ok)}
/** Resolves once the list is removed, or the removal failed. Never rejects. */
export function discardList(key:string){return queue(()=>remove(key)).then(()=>undefined)}

const edmontonDay=(t:string|number)=>new Date(t).toLocaleDateString('en-CA',{timeZone:'America/Edmonton'})
/** A time of day for today's lists. An older list also says which day, so a phone left overnight isn't misread. */
export const savedAt=(iso:string)=>edmontonDay(iso)===edmontonDay(Date.now())?formatTime(iso):formatDate(iso)+', '+formatTime(iso)
