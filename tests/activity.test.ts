import {describe,expect,test} from 'vitest'
import {describeAccess,describeChange} from '../src/lib/activity'

describe('describeChange',()=>{
 test('shows before and after for item fields that changed, and nothing else',()=>{
  expect(describeChange('item',{name:'Shirt',sku:'SHIRT-M',threshold:2},{name:'Shirt',sku:'SHIRT-M',threshold:5}))
   .toEqual([{field:'threshold',before:2,after:5}])
 })
 test('returns an empty list when nothing changed, whatever the key order',()=>{
  expect(describeChange('location',{name:'A',type:'bin'},{type:'bin',name:'A'})).toEqual([])
 })
 test('a new record lists each field with its value for value kinds',()=>{
  expect(describeChange('reason',null,{name:'Damaged in transit'})).toEqual([{field:'name',after:'Damaged in transit'}])
 })
 test('arrays of plain values report what was added and removed',()=>{
  expect(describeChange('item',{barcodes:['0012','0034']},{barcodes:['0034','0056']}))
   .toEqual([{field:'barcodes',added:['0056'],removed:['0012']}])
  expect(describeChange('item',{name:'X'},{name:'X',barcodes:['0012']}))
   .toEqual([{field:'barcodes',added:['0012'],removed:[]}])
 })
 test('employees, requests, suppliers, sites, terms and unknown kinds give field names only',()=>{
  for(const kind of ['employee','request','supplier','site','terms','check','something-new'])
   expect(describeChange(kind,{name:'Jordan Avery',phone:'1'},{name:'Kim Tran',phone:'1'})).toEqual([{field:'name'}])
  expect(describeChange('employee',null,{name:'Jordan Avery',phone:'780'})).toEqual([{field:'name'},{field:'phone'}])
 })
 test('orders show values only for lines and status',()=>{
  const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002'
  expect(describeChange('order',{supplier:a,lines:[{item:a,quantity:1}]},{supplier:b,lines:[{item:a,quantity:2}]}))
   .toEqual([{field:'supplier'},{field:'lines',before:[{item:a,quantity:1}],after:[{item:a,quantity:2}]}])
 })
 test('gps is never included, for any kind',()=>{
  expect(describeChange('item',{gps:{lat:1}},{gps:{lat:2}})).toEqual([])
  expect(describeChange('check',null,{site:'x',gps:{lat:1}})).toEqual([{field:'site'}])
 })
 test('a field removed in the new version shows only its old value',()=>{
  expect(describeChange('item',{name:'X',size:'M'},{name:'X'})).toEqual([{field:'size',before:'M'}])
 })
})

describe('describeAccess',()=>{
 const base={active:true,permissions:['inventory'],sites:[],name:'K. Osei'}
 test('reports permissions and sites added and removed, active before and after, and only that the name changed',()=>{
  expect(describeAccess(base,{active:false,permissions:['issue','inventory'],sites:['s1'],name:'Kofi Osei'})).toEqual([
   {field:'active',before:true,after:false},
   {field:'permissions',added:['issue'],removed:[]},
   {field:'sites',added:['s1'],removed:[]},
   {field:'name'},
  ])
 })
 test('a new account lists what it was given',()=>{
  expect(describeAccess(null,{active:true,permissions:['issue'],sites:[],name:null}))
   .toEqual([{field:'active',after:true},{field:'permissions',added:['issue'],removed:[]}])
 })
 test('reordered permissions are not a change',()=>{
  expect(describeAccess({...base,permissions:['a','b']},{...base,permissions:['b','a']})).toEqual([])
 })
})
