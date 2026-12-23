import {ApiError} from '../api'

export type PrintEntry={id:string;printed:string;labels:{kind:'item'|'location'|'asset';id:string;value:string}[]}
type Deps={send:(e:PrintEntry)=>Promise<unknown>;load:()=>Promise<PrintEntry[]|undefined>;save:(q:PrintEntry[])=>Promise<void>}
/** Statuses where retrying the same entry can't help. */
const final=[400,403,404,409]
/** Queue for label-print log entries: sent now when there is signal, kept and retried when there isn't. */
export function createPrintLog({send,load,save}:Deps){
 /** 'done' when the entry is sent or can never be; 'retry' for network errors, 401, 429 and 5xx. */
 async function attempt(e:PrintEntry):Promise<'done'|'retry'>{
  try{await send(e);return 'done'}
  catch(err){
   if(err instanceof ApiError&&final.includes(err.status)){console.error('Label print not logged',err.status,err.message);return 'done'}
   return 'retry'
  }
 }
 let running:Promise<void>|null=null
 async function run(){
  const queue=(await load())??[]
  let i=0
  while(i<queue.length&&await attempt(queue[i])==='done')i++
  if(i>0||queue.length===0)await save(queue.slice(i))
 }
 function flush(){
  if(!running)running=run().finally(()=>{running=null})
  return running
 }
 async function record(e:PrintEntry):Promise<'sent'|'queued'>{
  if(await attempt(e)==='done')return 'sent'
  await running// a flush in progress would overwrite this append when it saves
  await save([...((await load())??[]),e])
  return 'queued'
 }
 return {record,flush}
}
