import {describe,expect,test} from 'vitest'
import {ApiError} from '../src/api'
import {clearPending,postList} from '../src/lib/scan/post-list'

type D={id:string;lines:number[];pending?:true;sentAt?:string}
const draft:D={id:'l1',lines:[1]}
const AT='2026-12-23T17:00:00.000Z'
function deferred(){let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r});return {promise,resolve}}
function harness(send:()=>Promise<unknown>,o:{lock?:Promise<void>;discard?:Promise<void>}={}){
 const log:string[]=[]
 const run=postList({draft,now:()=>AT,
  lock:async l=>{log.push('lock '+JSON.stringify(l));await o.lock;log.push('locked');return true},
  onLocked:l=>log.push('shown '+(l.pending&&l.sentAt===AT?'locked':'open')),
  send:async d=>{log.push('send '+JSON.stringify(d));return send()},
  discard:async()=>{log.push('discard');await o.discard;log.push('discarded')}})
 return {run,log}
}

describe('posting a saved list',()=>{
 test('locks and saves the list, shows it locked, sends the unlocked list, then removes it',async()=>{
  const t=harness(async()=>({posted:[1]}))
  expect(await t.run).toEqual({kind:'posted',result:{posted:[1]}})
  expect(t.log).toEqual(['lock '+JSON.stringify({...draft,pending:true,sentAt:AT}),'locked','shown locked','send '+JSON.stringify(draft),'discard','discarded'])
 })
 test('nothing is shown or sent until the locked copy is saved',async()=>{
  const gate=deferred(),t=harness(async()=>({}),{lock:gate.promise})
  await new Promise(r=>setTimeout(r,10))
  expect(t.log).toEqual(['lock '+JSON.stringify({...draft,pending:true,sentAt:AT})])
  gate.resolve()
  await t.run
  expect(t.log.slice(1,3)).toEqual(['locked','shown locked'])
 })
 test('posted comes back only after the list is removed from the phone',async()=>{
  const gate=deferred(),t=harness(async()=>({}),{discard:gate.promise})
  let settled=false;void t.run.then(()=>{settled=true})
  await new Promise(r=>setTimeout(r,10))
  expect(settled).toBe(false)
  gate.resolve();await t.run
  expect(settled).toBe(true)
 })
 test.each([400,403,409,499])('a refusal with status %i: nothing was written, so the caller unlocks it',async status=>{
  const error=new ApiError('No',status),t=harness(()=>Promise.reject(error))
  expect(await t.run).toEqual({kind:'refused',error})
  expect(t.log).not.toContain('discard')
 })
 test.each([500,502,503])('status %i may follow a commit, so the list stays locked',async status=>{
  const t=harness(()=>Promise.reject(new ApiError('Down',status)))
  expect(await t.run).toEqual({kind:'no-answer'})
  expect(t.log).not.toContain('discard')
 })
 test('no answer at all, or an answer that is not JSON, keeps it locked',async()=>{
  expect(await harness(()=>Promise.reject(new TypeError('Failed to fetch'))).run).toEqual({kind:'no-answer'})
  expect(await harness(()=>Promise.reject(new SyntaxError('Unexpected token <'))).run).toEqual({kind:'no-answer'})
 })
 test('clearPending removes the lock and the sent time',()=>{
  expect(clearPending({...draft,pending:true,sentAt:AT})).toEqual(draft)
 })
})
