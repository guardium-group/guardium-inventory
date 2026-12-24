import {beforeEach,describe,expect,test,vi} from 'vitest'
const h=vi.hoisted(()=>({store:new Map<string,unknown>(),failRead:false,failWrite:false,delays:[] as number[]}))
vi.mock('../src/offline',()=>({
 local:async(key:string,value?:unknown)=>{
  const wait=h.delays.shift()??0
  if(wait)await new Promise(r=>setTimeout(r,wait))
  if(value===undefined){if(h.failRead)throw new Error('read');return h.store.get(key)}
  if(h.failWrite)throw new Error('write')
  h.store.set(key,value);return value
 },
 remove:async(key:string)=>{h.store.delete(key)},
}))
import {discardList,listKey,readList,saveList,savedAt} from '../src/lib/scan/list-store'
import {formatDate,formatTime} from '../src/lib/inventory'

beforeEach(()=>{h.store.clear();h.failRead=false;h.failWrite=false;h.delays=[]})
describe('lists saved on the phone',()=>{
 test('the count key is the one Release 2 used, so counts in progress survive the update',()=>{
  expect(listKey.count('s1')).toBe('scan-draft:s1')
  expect(listKey.receive('s1')).toBe('receive-draft:s1')
 })
 test('saves run one after another, so the last save wins even when an earlier one is slow',async()=>{
  h.delays=[30,0]
  const a=saveList('k',{n:1}),b=saveList('k',{n:2})
  expect(await Promise.all([a,b])).toEqual([true,true])
  expect(h.store.get('k')).toEqual({n:2})
 })
 test('a read tells "no list" apart from a failed read',async()=>{
  expect(await readList('k')).toEqual({ok:true,value:undefined})
  await saveList('k',{n:1})
  expect(await readList('k')).toEqual({ok:true,value:{n:1}})
  h.failRead=true
  expect(await readList('k')).toEqual({ok:false})
 })
 test('a refused save resolves false, never rejects, and the queue carries on',async()=>{
  h.failWrite=true
  expect(await saveList('k',{n:1})).toBe(false)
  h.failWrite=false
  expect(await saveList('k',{n:2})).toBe(true)
  expect(h.store.get('k')).toEqual({n:2})
 })
 test('discard removes the list',async()=>{
  await saveList('k',{n:1})
  await discardList('k')
  expect(await readList('k')).toEqual({ok:true,value:undefined})
 })
 test('savedAt gives a time for today and a date and time for older lists',()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-12-23T20:00:00Z'))
  try{
   expect(savedAt('2026-12-23T17:00:00Z')).toBe(formatTime('2026-12-23T17:00:00Z'))
   expect(savedAt('2026-12-22T17:00:00Z')).toBe(formatDate('2026-12-22T17:00:00Z')+', '+formatTime('2026-12-22T17:00:00Z'))
  }finally{vi.useRealTimers()}
 })
})
