import {describe,expect,test,vi} from 'vitest'
import {ApiError} from '../src/api'
import {createPrintLog,printEntries,type PrintEntry} from '../src/lib/label-log'

const entry=(n:number):PrintEntry=>({id:'00000000-0000-4000-8000-00000000000'+n,printed:'2026-12-22T10:00:00.000Z',labels:[{kind:'item',id:'10000000-0000-4000-8000-00000000000'+n,value:'SKU-'+n}]})
function setup(send:(e:PrintEntry)=>Promise<unknown>,start?:PrintEntry[]){
 let stored=start
 const sent:string[]=[],log=createPrintLog({send:async e=>{sent.push(e.id);return send(e)},load:async()=>stored,save:async q=>{stored=q}})
 return {log,sent,stored:()=>stored}
}
const down=()=>Promise.reject(new TypeError('Failed to fetch'))

describe('label print queue',()=>{
 test('a successful send is sent and nothing is queued',async()=>{
  const t=setup(async()=>({ok:true}))
  expect(await t.log.record(entry(1))).toBe('sent')
  expect(t.stored()??[]).toEqual([])
 })
 test('a network failure queues the entry',async()=>{
  const t=setup(down)
  expect(await t.log.record(entry(1))).toBe('queued')
  expect(t.stored()).toEqual([entry(1)])
 })
 test.each([503,401,429])('an ApiError %i queues the entry',async status=>{
  const t=setup(()=>Promise.reject(new ApiError('nope',status)))
  expect(await t.log.record(entry(1))).toBe('queued')
  expect(t.stored()).toEqual([entry(1)])
 })
 test.each([400,403,404,409])('an ApiError %i is given up on, and logged to the console',async status=>{
  const spy=vi.spyOn(console,'error').mockImplementation(()=>{})
  try{
   const t=setup(()=>Promise.reject(new ApiError('nope',status)))
   expect(await t.log.record(entry(1))).toBe('sent')
   expect(t.stored()??[]).toEqual([])
   expect(spy).toHaveBeenCalled()
  }finally{spy.mockRestore()}
 })
 test('flush sends queued entries in order and empties the queue',async()=>{
  const t=setup(async()=>({ok:true}),[entry(1),entry(2),entry(3)])
  await t.log.flush()
  expect(t.sent).toEqual([entry(1).id,entry(2).id,entry(3).id])
  expect(t.stored()).toEqual([])
 })
 test('flush stops at the first network failure and keeps the rest in order',async()=>{
  const t=setup(e=>e.id===entry(2).id?down():Promise.resolve({}),[entry(1),entry(2),entry(3)])
  await t.log.flush()
  expect(t.sent).toEqual([entry(1).id,entry(2).id])
  expect(t.stored()).toEqual([entry(2),entry(3)])
 })
 test('flush drops an entry the server will never accept and carries on',async()=>{
  const spy=vi.spyOn(console,'error').mockImplementation(()=>{})
  try{
   const t=setup(e=>e.id===entry(1).id?Promise.reject(new ApiError('no',403)):Promise.resolve({}),[entry(1),entry(2)])
   await t.log.flush()
   expect(t.sent).toEqual([entry(1).id,entry(2).id])
   expect(t.stored()).toEqual([])
  }finally{spy.mockRestore()}
 })
 test('record appends behind entries already queued',async()=>{
  const t=setup(down,[entry(1)])
  expect(await t.log.record(entry(2))).toBe('queued')
  expect(t.stored()).toEqual([entry(1),entry(2)])
 })
 test('two concurrent flush calls send each entry once',async()=>{
  const t=setup(async()=>({ok:true}),[entry(1),entry(2)])
  await Promise.all([t.log.flush(),t.log.flush()])
  expect(t.sent).toEqual([entry(1).id,entry(2).id])
 })
})

describe('splitting a print into entries',()=>{
 const labels=(n:number)=>Array.from({length:n},(_,i)=>({kind:'item' as const,id:'i'+i,small:'',big:'',value:'V'+i}))
 test('keeps a print of 500 labels as one entry',()=>{
  let n=0
  const e=printEntries(labels(500),'2026-12-22T10:00:00.000Z',()=>'u'+n++)
  expect(e).toHaveLength(1);expect(e[0].labels).toHaveLength(500);expect(e[0]).toMatchObject({id:'u0',printed:'2026-12-22T10:00:00.000Z'})
 })
 test('splits 1201 labels into 500, 500 and 201, in order, each with its own id',()=>{
  let n=0
  const e=printEntries(labels(1201),'2026-12-22T10:00:00.000Z',()=>'u'+n++)
  expect(e.map(x=>x.labels.length)).toEqual([500,500,201])
  expect(e.map(x=>x.id)).toEqual(['u0','u1','u2'])
  expect(e.flatMap(x=>x.labels.map(l=>l.id))).toEqual(labels(1201).map(l=>l.id))
  expect(e[0].labels[0]).toEqual({kind:'item',id:'i0',value:'V0'})
 })
})
describe('record racing a flush',()=>{
 test('an entry recorded while a flush starts is kept or sent, never lost',async()=>{
  let stored:PrintEntry[]=[entry(1)]
  const gates:(()=>void)[]=[],ok=new Set<string>(),calls:Record<string,number>={}
  const log=createPrintLog({
   send:async e=>{calls[e.id]=(calls[e.id]||0)+1;if(e.id===entry(2).id&&calls[e.id]===1)throw new TypeError('Failed to fetch');ok.add(e.id)},
   load:()=>{const snap=[...stored];return new Promise<PrintEntry[]>(r=>gates.push(()=>r(snap)))},
   save:async q=>{stored=q}})
  const rec=log.record(entry(2))
  while(gates.length<1)await new Promise(r=>setTimeout(r,0))// record has failed to send and is about to read the queue
  const fl=log.flush()
  let done=false;Promise.all([rec,fl]).then(()=>{done=true})
  for(let i=0;i<100&&!done;i++){await new Promise(r=>setTimeout(r,0));gates.shift()?.()}
  expect(done).toBe(true)
  expect(ok.has(entry(2).id)||stored.some(e=>e.id===entry(2).id)).toBe(true)
 })
})
