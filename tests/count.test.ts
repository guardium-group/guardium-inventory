import {describe,expect,test} from 'vitest'
import {addScan,applyConflicts,recount,summarise,toBatch,totals,canPost,changeOf,confirmZero,isOtherLocation,notScanned,setCount,startCount} from '../src/lib/scan/count'
import type {StockRow} from '../src/lib/scan/count'

const stock:StockRow[]=[
 {item:'A',location:'L',available:10,inspection:2},
 {item:'B',location:'L',available:3,inspection:0},
 {item:'C',location:'L',available:0,inspection:1},
 {item:'S',location:'L',available:2,inspection:1},
 {item:'D',location:'M',available:5,inspection:0},
]
const labelOf=(i:string)=>`Item ${i}`
const countable=(i:string)=>i!=='S'
const mk=()=>startCount({id:'d1',location:'L',locationLabel:'Bin L',startedAt:'2026-12-23T10:00:00Z',stock,labelOf,countable})

describe('startCount',()=>{
 test('keeps L countable rows only',()=>{
  const d=mk()
  expect(Object.keys(d.expected).sort()).toEqual(['A','B','C'])
  expect(d.expected.A).toEqual({available:10,label:'Item A'})
  expect(d.inspection).toBe(3)
  expect(d.inspectionBy).toEqual({A:2,C:1})
  expect(d.lines).toEqual([])
  expect(d.version).toBe(1)
 })
})

const ids=()=>{let n=0;return ()=>`m${++n}`}

describe('addScan',()=>{
 test('three scans of A: counted 3, expected 10, change -7, one stable line',()=>{
  const nid=ids()
  let d=mk()
  for(let i=0;i<3;i++)d=addScan(d,'A','Item A',nid)
  expect(d.lines).toHaveLength(1)
  expect(d.lines[0]).toMatchObject({id:'m1',item:'A',counted:3,expected:10})
  expect(changeOf(d.lines[0])).toBe(-7)
 })
})

describe('setCount',()=>{
 test('a typed quantity overrides the scans, later scans add to it',()=>{
  const nid=ids()
  let d=addScan(mk(),'A','Item A',nid)
  d=setCount(d,'A',30)
  expect(d.lines[0].counted).toBe(30)
  d=addScan(d,'A','Item A',nid)
  expect(d.lines[0].counted).toBe(31)
 })
 test('refuses non-integers and out-of-range values',()=>{
  const d=addScan(mk(),'A','Item A',ids())
  expect(()=>setCount(d,'A',-1)).toThrow(RangeError)
  expect(()=>setCount(d,'A',1.5)).toThrow(RangeError)
  expect(()=>setCount(d,'A',1_000_001)).toThrow(RangeError)
  expect(setCount(d,'A',1_000_000).lines[0].counted).toBe(1_000_000)
 })
 test('no line for the item returns the draft unchanged',()=>{
  const d=addScan(mk(),'A','Item A',ids())
  expect(setCount(d,'B',4)).toBe(d)
 })
})

describe('not scanned',()=>{
 test('lists unscanned items with stock, never C or S; confirmZero unblocks posting',()=>{
  const nid=ids()
  let d=addScan(mk(),'A','Item A',nid)
  expect(notScanned(d)).toEqual([{item:'B',label:'Item B',available:3}])
  expect(canPost(d)).toBe(false)
  d=confirmZero(d,'B',nid)
  expect(notScanned(d)).toEqual([])
  expect(canPost(d)).toBe(true)
  const b=d.lines.find(l=>l.item==='B')!
  expect(b).toMatchObject({counted:0,confirmed:true,expected:3})
  expect(changeOf(b)).toBe(-3)
  d=addScan(d,'B','Item B',nid)
  const b2=d.lines.find(l=>l.item==='B')!
  expect(b2.counted).toBe(1)
  expect(b2.confirmed).toBeUndefined()
  expect(b2.id).toBe(b.id)
 })
 test('nothing counted yet cannot post; confirmZero on an existing line zeroes it',()=>{
  const nid=ids()
  expect(canPost(mk())).toBe(false)
  let d=addScan(mk(),'A','Item A',nid)
  d=confirmZero(d,'A',nid)
  expect(d.lines[0]).toMatchObject({counted:0,confirmed:true})
  expect(d.lines).toHaveLength(1)
 })
})

describe('expected figures',()=>{
 test('inspection units are excluded from expected',()=>{
  const d=addScan(mk(),'A','Item A',ids())
  expect(d.lines[0].expected).toBe(10)
 })
 test('an item new to the location expects 0',()=>{
  const d=addScan(mk(),'E','Item E',ids())
  expect(d.lines[0]).toMatchObject({expected:0,counted:1})
  expect(changeOf(d.lines[0])).toBe(1)
 })
})

describe('isOtherLocation',()=>{
 test('true for a different location, false for the same',()=>{
  expect(isOtherLocation(mk(),'M')).toBe(true)
  expect(isOtherLocation(mk(),'L')).toBe(false)
 })
})

describe('conflicts',()=>{
 const last={kind:'issue',quantity:1,at:'2026-12-23T10:05:00Z'}
 test('a conflict makes the line stale with the fresh figure; recount removes the line',()=>{
  const nid=ids()
  let d=confirmZero(addScan(mk(),'A','Item A',nid),'B',nid)
  expect(canPost(d)).toBe(true)
  d=applyConflicts(d,[{line:'m1',item:'A',expected:10,now:9,last}])
  const a=d.lines.find(l=>l.item==='A')!
  expect(a.expected).toBe(9)
  expect(a.stale).toEqual({was:10,last})
  expect(d.expected.A).toEqual({available:9,label:'Item A'})
  expect(canPost(d)).toBe(false)
  d=recount(d,'A')
  expect(d.lines.find(l=>l.item==='A')).toBeUndefined()
  expect(notScanned(d)).toEqual([{item:'A',label:'Item A',available:9}])
  expect(canPost(d)).toBe(false)
  d=addScan(d,'A','Item A',nid)
  expect(d.lines.find(l=>l.item==='A')).toMatchObject({expected:9,counted:1})
  expect(canPost(d)).toBe(true)
 })
 test('a typed figure on a stale line recounts it against the fresh figure',()=>{
  const nid=ids()
  let d=confirmZero(addScan(mk(),'A','Item A',nid),'B',nid)
  d=applyConflicts(d,[{line:'m1',item:'A',expected:10,now:9,last}])
  expect(canPost(d)).toBe(false)
  d=setCount(d,'A',9)
  const a=d.lines.find(l=>l.item==='A')!
  expect(a.stale).toBeUndefined()
  expect(a.expected).toBe(9)
  expect(canPost(d)).toBe(true)
 })
 test('recount of an item now at 0 may be left out',()=>{
  const nid=ids()
  let d=confirmZero(addScan(mk(),'A','Item A',nid),'B',nid)
  d=applyConflicts(d,[{line:'m1',item:'A',expected:10,now:0}])
  d=recount(d,'A')
  expect(notScanned(d)).toEqual([])
  expect(canPost(d)).toBe(true)
 })
 test('an item new to the location: conflict then recount lists it',()=>{
  const nid=ids()
  let d=addScan(mk(),'E','Item E',nid)
  d=applyConflicts(d,[{line:'m1',item:'E',expected:0,now:2}])
  expect(d.lines[0]).toMatchObject({expected:2,stale:{was:0}})
  d=recount(d,'E')
  expect(notScanned(d)).toContainEqual({item:'E',label:'Item E',available:2})
 })
})

describe('toBatch, totals, summarise',()=>{
 test('toBatch sends every line with its id and current expected',()=>{
  const nid=ids()
  let d=addScan(mk(),'A','Item A',nid)
  for(let i=0;i<9;i++)d=addScan(d,'A','Item A',nid)
  d=confirmZero(d,'B',nid)
  d=applyConflicts(d,[{line:'m2',item:'B',expected:3,now:2}])
  expect(toBatch(d)).toEqual({id:'d1',kind:'count',location:'L',startedAt:'2026-12-23T10:00:00Z',lines:[
   {id:'m1',item:'A',counted:10,expected:10},
   {id:'m2',item:'B',counted:0,expected:2},
  ]})
 })
 test('totals counts lines with units and sums units',()=>{
  const nid=ids()
  let d=addScan(mk(),'A','Item A',nid)
  d=setCount(d,'A',4)
  d=confirmZero(d,'B',nid)
  d=addScan(d,'E','Item E',nid)
  expect(totals(d)).toEqual({items:2,units:5})
 })
 test('summarise adds up increases and decreases',()=>{
  const p=(item:string,kind:'increase'|'decrease',quantity:number)=>({id:item,item,kind,quantity,reason:'Stock count' as const,before:0,counted:0})
  expect(summarise([p('A','decrease',7),p('B','decrease',3),p('E','increase',2)],4)).toEqual({
   increases:{lines:1,units:2},decreases:{lines:2,units:10},unchanged:4})
  expect(summarise([],0)).toEqual({increases:{lines:0,units:0},decreases:{lines:0,units:0},unchanged:0})
 })
})

describe('purity',()=>{
 const freeze=<T>(x:T):T=>{if(x&&typeof x==='object'){Object.values(x).forEach(freeze);Object.freeze(x)}return x}
 test('no function mutates a frozen draft, and pending is carried through',()=>{
  const nid=ids()
  const base=addScan(addScan(mk(),'A','Item A',nid),'E','Item E',nid)
  const d=freeze({...structuredClone(base),pending:true as const})
  const last={kind:'issue',quantity:1,at:'2026-12-23T10:05:00Z'}
  const outs=[
   addScan(d,'A','Item A',nid),addScan(d,'B','Item B',nid),setCount(d,'A',5),setCount(d,'B',5),
   confirmZero(d,'A',nid),confirmZero(d,'B',nid),
   applyConflicts(d,[{line:'m1',item:'A',expected:10,now:9,last}]),recount(d,'A'),
  ]
  for(const o of outs)expect(o.pending).toBe(true)
  expect(()=>{notScanned(d);totals(d);canPost(d);toBatch(d);isOtherLocation(d,'M')}).not.toThrow()
  expect(d.lines).toHaveLength(2)
  expect(d.lines[0].counted).toBe(1)
 })
})
