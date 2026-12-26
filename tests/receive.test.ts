import {describe,expect,test} from 'vitest'
import {addScan,applyOrderConflict,binLabel,binShort,canPost,delivered,dropOrder,fits,groups,leftAfter,overItems,postedText,receiveOrder,setBin,setQuantity,startReceive,summary,toBatch,type Bin,type ReceiveDraft} from '../src/lib/scan/receive'

let n=0
const newId=()=>'line-'+(++n)
const AT='2026-12-23T17:00:00.000Z'
const b2:Bin={id:'b2',name:'Bin 2',code:'B-02'},b4:Bin={id:'b4',name:'Bin 4',code:'B-04'}
// Item s is listed twice (10 + 2) with 4 received before; item c has 20 and none received.
const order=receiveOrder({id:'ORDER-1',data:{lines:[{item:'S',quantity:10},{item:'c',quantity:20},{item:'s',quantity:2}],received:{s:4}}},{name:'Northline Apparel',phone:'780-555-0190',email:''},'PO-0001',i=>'Item '+i)
const start=()=>startReceive('list-1',AT,order)
const add=(d:ReceiveDraft,item:string)=>{const r=addScan(d,item,'Item '+item,newId);if(!r.ok)throw new Error(r.reason);return r.draft}
const set=(d:ReceiveDraft,line:string,q:number)=>{const r=setQuantity(d,line,q);if(!r.ok)throw new Error(r.reason);return r.draft}

describe('starting a delivery',()=>{
 test('an order becomes one row per item: ordered summed, received before, ids lower-cased',()=>{
  expect(order).toEqual({id:'order-1',number:'PO-0001',supplier:{name:'Northline Apparel',phone:'780-555-0190',email:''},
   lines:[{item:'s',label:'Item s',ordered:12,before:4},{item:'c',label:'Item c',ordered:20,before:0}]})
 })
 test('a supplier that is missing reads as empty fields',()=>{
  expect(receiveOrder({id:'o',data:{lines:[{item:'a',quantity:1}]}},undefined,'PO-0002',i=>i).supplier).toEqual({name:'',phone:'',email:''})
 })
 test('a new list has no bin, no lines and no reference',()=>{
  expect(start()).toEqual({version:1,id:'list-1',startedAt:AT,order,bins:{},lines:[],reference:''})
  expect(startReceive('list-2',AT)).toEqual({version:1,id:'list-2',startedAt:AT,bins:{},lines:[],reference:''})
 })
 test('bin labels',()=>{
  expect(binLabel(b2)).toBe('Bin 2 · B-02');expect(binShort(b2)).toBe('B-02')
  expect(binLabel({id:'x',name:'Shelf C',code:''})).toBe('Shelf C');expect(binShort({id:'x',name:'Shelf C',code:''})).toBe('Shelf C')
 })
})

describe('scanning',()=>{
 test('an item before any bin is refused',()=>{
  expect(addScan(start(),'s','Item s',newId)).toEqual({ok:false,reason:'no-bin',fits:0})
 })
 test('a scan adds one to the item in the current bin, and another bin is another line',()=>{
  let d=setBin(start(),b2);d=add(d,'s');d=add(d,'s');d=setBin(d,b4);d=add(d,'s')
  expect(d.lines.map(l=>[l.item,l.location,l.quantity])).toEqual([['s','b2',2],['s','b4',1]])
  expect(d.bins).toEqual({b2,b4});expect(d.bin).toBe('b4')
 })
 test('the result names the line that changed',()=>{
  const r=addScan(setBin(start(),b2),'s','Item s',()=>'L1')
  expect(r).toMatchObject({ok:true,line:'L1'})
  if(!r.ok)throw new Error('refused')
  expect(addScan(r.draft,'s','Item s',()=>'L2')).toMatchObject({ok:true,line:'L1'})
 })
 test('an item not on the order is refused',()=>{
  expect(addScan(setBin(start(),b2),'x','Item x',newId)).toEqual({ok:false,reason:'off-order',fits:0})
 })
 test('more than is still to come is refused, counted across bins',()=>{
  let d=setBin(start(),b2);for(let i=0;i<5;i++)d=add(d,'s')
  d=setBin(d,b4);for(let i=0;i<3;i++)d=add(d,'s')
  expect(delivered(d,'s')).toBe(8);expect(fits(d,'s')).toBe(8)
  expect(addScan(d,'s','Item s',newId)).toEqual({ok:false,reason:'over',fits:8})
 })
 test('without an order any item is taken',()=>{
  const d=add(setBin(startReceive('l',AT),b2),'anything')
  expect(d.lines).toHaveLength(1);expect(fits(d,'anything')).toBe(Infinity)
 })
})

describe('typing a quantity',()=>{
 const two=()=>{let d=setBin(start(),b2);d=add(d,'s');d=setBin(d,b4);return add(d,'s')} // s: 1 in b2, 1 in b4
 test('sets the figure',()=>{const d=two();expect(set(d,d.lines[0].id,6).lines[0].quantity).toBe(6)})
 test('0 removes the line',()=>{const d=two();expect(set(d,d.lines[0].id,0).lines.map(l=>l.location)).toEqual(['b4'])})
 test('a rise past what is still to come is refused',()=>{
  const d=two()
  expect(setQuantity(d,d.lines[0].id,8)).toEqual({ok:false,reason:'over',fits:8})
  expect(setQuantity(d,d.lines[0].id,7).ok).toBe(true)
 })
 test('a cut is allowed while the item is over, so a marked line can be lowered step by step',()=>{
  let d=two();d=set(d,d.lines[0].id,7)      // 7 + 1 = 8, all that fits
  d=applyOrderConflict(d,{S:9})             // someone else received 5 more: only 3 fit now
  expect(overItems(d)).toEqual([{item:'s',label:'Item s',received:9,ordered:12,fits:3}])
  d=set(d,d.lines[0].id,5)                  // 5 + 1 = 6: lower, still over
  expect(overItems(d)).toHaveLength(1)
  expect(setQuantity(d,d.lines[0].id,6)).toEqual({ok:false,reason:'over',fits:3})
  d=set(d,d.lines[0].id,2)                  // 2 + 1 = 3: fits
  expect(overItems(d)).toEqual([])
 })
 test('an unknown line changes nothing',()=>{const d=two();expect(setQuantity(d,'nope',3)).toEqual({ok:true,draft:d})})
})

describe('the order changed meanwhile',()=>{
 test('the server figures replace "before"; an item with no figure goes back to 0',()=>{
  expect(applyOrderConflict(start(),{S:6}).order!.lines.map(l=>[l.item,l.before])).toEqual([['s',6],['c',0]])
 })
 test('dropping the order keeps the lines and bins, and lifts the limits',()=>{
  const d=add(setBin(start(),b2),'s'),x=dropOrder(d)
  expect(x.order).toBeUndefined();expect(x.lines).toEqual(d.lines);expect(x.bins).toEqual(d.bins);expect(x.bin).toBe('b2')
  expect(fits(x,'s')).toBe(Infinity)
 })
 test('without an order nothing is over, and a conflict changes nothing',()=>{
  const d=startReceive('l',AT)
  expect(overItems(d)).toEqual([]);expect(applyOrderConflict(d,{a:1})).toBe(d)
 })
})

describe('review and posting',()=>{
 // c: 1 in b4. s: 2 in b2, 1 in b4.
 const full=()=>{let d=setBin(start(),b4);d=add(d,'c');d=setBin(d,b2);d=add(d,'s');d=add(d,'s');d=setBin(d,b4);return add(d,'s')}
 test('lines are grouped by bin, in the order the bins were first used',()=>{
  expect(groups(full()).map(g=>[g.bin.code,g.units,g.lines.map(l=>l.item)])).toEqual([['B-04',2,['c','s']],['B-02',2,['s']]])
 })
 test('summary: units, bins, lines, order lines touched, and what is still to come after posting',()=>{
  expect(summary(full())).toEqual({units:4,bins:2,lines:3,onOrder:2,orderLines:2,left:[{item:'s',label:'Item s',quantity:5},{item:'c',label:'Item c',quantity:19}]})
  expect(summary(startReceive('l',AT))).toEqual({units:0,bins:0,lines:0,onOrder:0,orderLines:0,left:[]})
 })
 test('can post with lines and nothing over, and not while locked',()=>{
  expect(canPost(start())).toBe(false)
  expect(canPost(full())).toBe(true)
  expect(canPost({...full(),pending:true})).toBe(false)
  expect(canPost(applyOrderConflict(full(),{s:11}))).toBe(false)
 })
 test('the batch body carries the order, the trimmed reference and the lines',()=>{
  const d={...full(),reference:'  PS-5531 '}
  expect(toBatch(d)).toEqual({id:'list-1',kind:'receive',order:'order-1',reference:'PS-5531',lines:d.lines.map(l=>({id:l.id,item:l.item,location:l.location,quantity:l.quantity}))})
  const bare=toBatch({...dropOrder(full()),reference:'   '})
  expect(bare).not.toHaveProperty('order');expect(bare).not.toHaveProperty('reference')
 })
 test('after posting, the order lines still to come are read from the server figures',()=>{
  expect(leftAfter(order,{S:12,c:3})).toBe(1)
  expect(leftAfter(order,{s:12,C:20})).toBe(0)
 })
})

describe('the posted message',()=>{
 const posted=[{id:'1',item:'s',location:'b2',quantity:3},{id:'2',item:'s',location:'b2',quantity:1},{id:'3',item:'c',location:'b4',quantity:1}]
 test('totals come from what the server posted, in the singular for 1',()=>{
  expect(postedText(undefined,posted)).toBe('Received 5 units into 2 bins.')
  expect(postedText(undefined,[{id:'1',item:'c',location:'b4',quantity:1}])).toBe('Received 1 unit into 1 bin.')
 })
 test('the order status comes from the answer, also after the order was cancelled',()=>{
  expect(postedText(order,posted,{id:'order-1',status:'partial',received:{s:12,c:1}})).toBe('Received 5 units into 2 bins. PO-0001 is now partly received: 1 line still to come.')
  expect(postedText(order,posted,{id:'order-1',status:'received',received:{s:12,c:20}})).toBe('Received 5 units into 2 bins. PO-0001 is now fully received.')
  expect(postedText(order,posted,{id:'order-1',status:'cancelled',received:{s:5}})).toBe('Received 5 units into 2 bins. PO-0001 has since been cancelled.')
  expect(postedText(order,posted)).toBe('Received 5 units into 2 bins.')
 })
})
