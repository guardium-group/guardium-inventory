import type {Send} from '../api'
import {local,remove} from '../offline'
import {createPrintLog,type PrintEntry} from './label-log'

type Log={api:Send;log:ReturnType<typeof createPrintLog>}
const logs=new Map<string,Log>()
/** One print log per signed-in person, shared by the Print labels dialog and the flush on load and reconnect, so concurrent flushes share one run. */
export function printLogFor(staffId:string,api:Send){
 let l=logs.get(staffId)
 if(!l){
  const key='label-prints:'+staffId,entry:Log={api,log:createPrintLog({
   send:e=>entry.api('labels/printed',e),
   load:()=>local<PrintEntry[]>(key),
   save:q=>q.length?local(key,q).then(()=>undefined):remove(key),
  })}
  logs.set(staffId,l=entry)
 }
 l.api=api
 return l.log
}
