import {describe,expect,test} from 'vitest'
import {orderComplete,orderFigures,orderMatches} from '../src/lib/orders'

describe('order figures',()=>{
 test('ordered and received are per item with ids lower-cased, and an item on two lines is summed',()=>{
  expect(orderFigures({lines:[{item:'A',quantity:2},{item:'b',quantity:5},{item:'a',quantity:3}],received:{A:1,a:2,B:5}}))
   .toEqual({ordered:{a:5,b:5},received:{a:3,b:5}})
 })
 test('an order with nothing received yet',()=>{
  expect(orderFigures({lines:[{item:'a',quantity:1}]})).toEqual({ordered:{a:1},received:{}})
 })
 test('ordered quantities are read as numbers: text is converted, and a missing one counts as 0',()=>{
  const lines=[{item:'a',quantity:'10'},{item:'A',quantity:'2'},{item:'b'}] as unknown as {item:string;quantity:number}[]
  expect(orderFigures({lines})).toEqual({ordered:{a:12,b:0},received:{}})
 })
 test('complete only when every item has received its total',()=>{
  expect(orderComplete({a:5,b:5},{a:5,b:4})).toBe(false)
  expect(orderComplete({a:5,b:5},{a:5,b:5})).toBe(true)
  expect(orderComplete({a:5},{a:6})).toBe(true)
  expect(orderComplete({a:5},{})).toBe(false)
 })
})
describe('order search',()=>{
 const id='1a2b3c4d-0000-4000-8000-000000007f3a'
 test.each(['PO-7F3A','po-7f3a','7f3a','PO 7F3A','1A2B3C4D','1a2b3c4d','North','northline apparel','','  '])('"%s" matches',q=>{
  expect(orderMatches(id,'Northline Apparel',q)).toBe(true)
 })
 test.each(['PO-7F3B','9999','Acme','-'])('"%s" does not match',q=>{
  expect(orderMatches(id,'Northline Apparel',q)).toBe(false)
 })
})
