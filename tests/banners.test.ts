import {describe,expect,test} from 'vitest'
import {countBanner,receiveBanner} from '../src/lib/scan/banners'
import {addScan as addCount,startCount} from '../src/lib/scan/count'
import type {StockRow} from '../src/lib/scan/count'
import {addScan as addReceive,receiveOrder,setBin,startReceive,type ReceiveDraft} from '../src/lib/scan/receive'

const AT='2026-12-23T17:00:00.000Z'
const bin={id:'b2',name:'Bin 2',code:'B-02'}
let n=0
const newId=()=>'line-'+(++n)
const stock:StockRow[]=[{item:'A',location:'L',available:10,inspection:0},{item:'B',location:'L',available:3,inspection:0}]
const receive=(d:ReceiveDraft,item:string)=>{const r=addReceive(d,item,'Item '+item,newId);if(!r.ok)throw new Error(r.reason);return r.draft}

describe('Scan page banners',()=>{
 test('a count: unfinished, then sent with no answer',()=>{
  const d=['A','B'].reduce((x,i)=>addCount(x,i,'Item '+i,newId),startCount({id:'d1',location:'L',locationLabel:'Bin 2 · B-02',startedAt:AT,stock,labelOf:i=>'Item '+i,countable:()=>true}))
  expect(countBanner(d)).toMatchObject({title:"Counting Bin 2 · B-02 isn't finished",discardTitle:'Discard this count?',discardBody:'The 2 lines saved on this phone for Bin 2 · B-02 will be deleted.'})
  expect(countBanner({...d,pending:true,sentAt:d.startedAt})).toMatchObject({title:'Counting Bin 2 · B-02 may already have posted',discardBody:'This count may already have posted. Discarding removes it from this phone only.'})
 })
 test('a delivery: with an order, without one, and 1 line in the singular',()=>{
  const order=receiveOrder({id:'o1',data:{lines:[{item:'a',quantity:5},{item:'b',quantity:5}]}},undefined,'PO-0001',i=>'Item '+i)
  const withOrder=receive(setBin(startReceive('l1',AT,order),bin),'a')
  expect(receiveBanner(withOrder)).toMatchObject({title:"Receiving PO-0001 isn't finished",discardTitle:'Discard this delivery?',discardBody:'The 1 line saved on this phone for PO-0001 will be deleted.'})
  const none=receive(receive(setBin(startReceive('l2',AT),bin),'a'),'b')
  expect(receiveBanner(none)).toMatchObject({title:"Receiving a delivery isn't finished",discardBody:'The 2 lines saved on this phone will be deleted.'})
  expect(receiveBanner({...none,pending:true,sentAt:none.startedAt}).title).toBe('Receiving a delivery may already have posted')
 })
})
