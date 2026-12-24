import {ApiError} from '../../api'

/** What a list carries while it is locked on the phone: sent, answer not yet known. */
export type Lockable={pending?:true;sentAt?:string}
export type PostOutcome<R>={kind:'posted';result:R}|{kind:'refused';error:ApiError}|{kind:'no-answer'}
/**
 * Posts a saved list once. The locked copy is stored (`lock`, awaited) and shown (`onLocked`) before anything is sent, so a reload or a
 * lost answer never leaves an editable list that was already sent. A refusal below 500 means nothing was written: the caller unlocks it.
 * A 5xx, an unreadable answer or no answer at all may follow a commit, so the list stays locked. `posted` comes back only after `discard`.
 */
export async function postList<D extends Lockable,R>(o:{draft:D;lock:(locked:D)=>Promise<unknown>;onLocked:(locked:D)=>void;send:(draft:D)=>Promise<R>;discard:()=>Promise<unknown>;now?:()=>string}):Promise<PostOutcome<R>>{
 const locked={...o.draft,pending:true as const,sentAt:(o.now??(()=>new Date().toISOString()))()} as D
 await o.lock(locked)
 o.onLocked(locked)
 let result:R
 try{result=await o.send(o.draft)}
 catch(e){return e instanceof ApiError&&e.status<500?{kind:'refused',error:e}:{kind:'no-answer'}}
 await o.discard()
 return {kind:'posted',result}
}
/** The list without its lock. */
export function clearPending<D extends Lockable>(d:D):D{const {pending:_,sentAt:__,...rest}=d;return rest as D}
