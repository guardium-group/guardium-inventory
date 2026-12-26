import {describe,expect,test} from 'vitest'
import {actionLabel,countSummary,countLine,receiveSummary,receivedLine,mergeHistory,movementLine,dayAfter,describeDetails,edmontonDayStart,fieldLabel,describeAccess,describeChange,recordLabel,recordMovements} from '../src/lib/activity'

describe('describeChange',()=>{
 test('a reordered plain array is no change',()=>{
  expect(describeChange('item',{barcodes:['A','B']},{barcodes:['B','A']})).toEqual([])
 })
 test('an array with additions lists them',()=>{
  expect(describeChange('item',{barcodes:['A']},{barcodes:['B','A','C']})).toEqual([{field:'barcodes',added:['B','C'],removed:[]}])
 })
 test('a reordered array of a non-shown kind still logs the field',()=>{
  expect(describeChange('site',{checklist:['a','b']},{checklist:['b','a']})).toEqual([{field:'checklist'}])
 })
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

describe('recordLabel',()=>{
 const id='00000000-0000-4000-8000-00000000ab12'
 test('items show name and size, locations name and code, assets the tag',()=>{
  expect(recordLabel('item',id,{name:'Shirt',size:'M'})).toBe('Shirt · M')
  expect(recordLabel('item',id,{name:'Pen',size:''})).toBe('Pen')
  expect(recordLabel('location',id,{name:'Main room',code:'A1'})).toBe('Main room (A1)')
  expect(recordLabel('location',id,{name:'Main room'})).toBe('Main room')
  expect(recordLabel('asset',id,{tag:'LAP-007'})).toBe('LAP-007')
 })
 test('requests and orders use their short id',()=>{
  expect(recordLabel('request',id,{name:'Jordan Avery'})).toBe('R-AB12')
  expect(recordLabel('order',id,{})).toBe('PO-AB12')
 })
 test('employees never show a name',()=>{
  const label=recordLabel('employee',id,{name:'Jordan Avery'})
  expect(label).toBe('Employee E-AB12')
  expect(label).not.toContain('Jordan')
 })
 test('named kinds show the name',()=>{
  for(const kind of ['manufacturer','reason','supplier','site'])expect(recordLabel(kind,id,{name:'Acme'})).toBe('Acme')
 })
 test('terms, checks and removed records have fixed labels',()=>{
  expect(recordLabel('terms',id,{body:'x'})).toBe('Terms of issue')
  expect(recordLabel('check',id,{site:'x'})).toBe('Site check')
  expect(recordLabel(null,id,null)).toBe('Removed record')
 })
})

describe('actionLabel',()=>{
 test('label prints read as Printed labels',()=>{
  expect(actionLabel('labels.printed',{count:2})).toBe('Printed labels')
 })
 test('saves read as added, edited or saved, with a/an',()=>{
  expect(actionLabel('item.save',{created:true,changes:[]})).toBe('Added an item')
  expect(actionLabel('item.save',{created:false,changes:[]})).toBe('Edited an item')
  expect(actionLabel('item.save',null)).toBe('Saved an item')
  expect(actionLabel('item.barcode_add',{created:false,changes:[]})).toBe('Linked a barcode')
  expect(actionLabel('location.save',{created:true})).toBe('Added a location')
  expect(actionLabel('employee.save',{created:false})).toBe('Edited an employee')
  expect(actionLabel('order.save',undefined)).toBe('Saved an order')
  expect(actionLabel('asset.save',{created:true})).toBe('Added an asset')
 })
 test('stock actions use the fixed map',()=>{
  const map={receive:'Received stock',issue:'Issued stock',return:'Returned stock',transfer:'Moved stock',increase:'Increased stock',decrease:'Decreased stock',clear:'Cleared inspection',discard:'Discarded stock',consume:'Used stock',lost:'Marked lost',damaged:'Marked damaged'}
  for(const [kind,label] of Object.entries(map))expect(actionLabel('stock.'+kind,null)).toBe(label)
  expect(actionLabel('stock.mystery',null)).toBe('stock.mystery')
 })
 test('other known actions',()=>{
  const map={'staff.access':'Changed staff access','staff.temporary_password_reissued':'Reissued a temporary password','staff.initial_password':'Set first password','request.submitted':'Request submitted','request.approved':'Approved a request','request.declined':'Declined a request','order.cancel':'Cancelled an order','site.check':'Recorded a site check','retention.hold':'Held from deletion','retention.release':'Released hold','retention.run':'Retention run','notifications.on':'Turned on notifications','notifications.off':'Turned off notifications','import.employees':'Imported employees'}
  for(const [action,label] of Object.entries(map))expect(actionLabel(action,null)).toBe(label)
 })
 test('exports name what was exported',()=>{
  const map={employee:'employees',movement:'movements',audit:'activity',request:'requests',check:'site checks',gps:'locations'}
  for(const [kind,label] of Object.entries(map))expect(actionLabel('export.'+kind,null)).toBe('Exported '+label)
  expect(actionLabel('export.thing',null)).toBe('Exported thing')
 })
 test('an unknown action reads as itself',()=>{expect(actionLabel('labels.print',null)).toBe('labels.print')})
 test('a posted count reads as Counted stock',()=>{expect(actionLabel('count.post',{list:'c1'})).toBe('Counted stock')})
})

describe('fieldLabel',()=>{
 test('camelCase becomes sentence case',()=>{
  expect(fieldLabel('threshold')).toBe('Threshold')
  expect(fieldLabel('requestable')).toBe('Requestable')
  expect(fieldLabel('lowStockLevel')).toBe('Low stock level')
 })
})

describe('describeDetails',()=>{
 test('a linked barcode reads as one added code',()=>{
  expect(describeDetails({created:false,changes:[{field:'barcodes',added:['4006381333931'],removed:[]}]})).toEqual(['Barcodes: +4006381333931'])
 })
 test('edits keep one line per change',()=>{
  expect(describeDetails({created:false,changes:[{field:'group'},{field:'threshold',before:2,after:5},{field:'barcodes',added:['1'],removed:['2']}]}))
   .toEqual(['Group changed','Threshold: 2 → 5','Barcodes: +1 −2'])
 })
 test('a new record lists hidden fields on one line',()=>{
  expect(describeDetails({created:true,changes:[{field:'name'},{field:'phone'},{field:'lowStock'}]})).toEqual(['With: Name, Phone, Low stock'])
 })
 test('a new record shows values as Field: value, never an arrow',()=>{
  expect(describeDetails({created:true,changes:[{field:'name',after:'Cap'},{field:'sku'},{field:'threshold',after:2}]}))
   .toEqual(['Name: Cap','Threshold: 2','With: Sku'])
 })
 test('ids of loaded records show their names, in lists too; unknown ids and plain words stay as they are',()=>{
  const north='6f1c2c7e-1b7e-4d0c-9a52-0d1f5a2b7e11',gone='0b9f7a31-5c2d-4e6a-8f40-3a1c9d2e6b55',names:Record<string,string>={[north]:'North Gate'}
  const label=(id:unknown)=>names[String(id)]
  expect(describeDetails({created:false,changes:[{field:'sites',added:[north,gone],removed:[]}]},label)).toEqual(['Sites: +North Gate, '+gone])
  expect(describeDetails({created:false,changes:[{field:'location',before:north,after:gone},{field:'size',before:'M',after:'L'}]},label)).toEqual(['Location: North Gate → '+gone,'Size: M → L'])
  expect(describeDetails({created:false,changes:[{field:'sites',added:[north],removed:[]}]})).toEqual(['Sites: +'+north])
 })
 test('no changes or no details give no lines',()=>{
  expect(describeDetails(null)).toEqual([])
  expect(describeDetails({created:true,changes:[]})).toEqual([])
  expect(describeDetails({quantity:1})).toEqual([])
 })
})

describe('edmontonDayStart',()=>{
 // The offset comes from the runtime's time-zone data. Alberta has kept UTC−6 all year since 1 November 2026 (tzdata 2026c),
 // so older runtimes still say UTC−7 for later winters. Dates from November 2026 on are checked by what they mean, not by a fixed offset.
 const edmonton=(iso:string)=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Edmonton',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(iso))
 test('before November 2026: UTC-7 in winter, UTC-6 in summer, switching on the change day',()=>{
  expect(edmontonDayStart('2025-12-22')).toBe('2025-12-22T00:00:00-07:00')
  expect(edmontonDayStart('2026-03-08')).toBe('2026-03-08T00:00:00-07:00')
  expect(edmontonDayStart('2026-03-09')).toBe('2026-03-09T00:00:00-06:00')
  expect(edmontonDayStart('2026-07-01')).toBe('2026-07-01T00:00:00-06:00')
 })
 test('every result is midnight in Edmonton on that date, under old and new offset rules',()=>{
  for(const d of ['2025-11-02','2026-03-08','2026-11-01','2026-11-02','2026-12-22','2027-03-14','2027-07-01'])expect(edmonton(edmontonDayStart(d)),d).toBe(d+', 00:00')
 })
 test('dayAfter rolls over months and years',()=>{
  expect(dayAfter('2026-12-31')).toBe('2027-01-01')
  expect(dayAfter('2026-02-28')).toBe('2026-03-01')
 })
})

describe('mergeHistory',()=>{
 const m=(id:string,created_at:string)=>({id,created_at}),e=(id:string,at:string)=>({id,at})
 test('merges movements and record changes, newest first, and keeps the limit',()=>{
  const out=mergeHistory([m('m1','2026-12-01T10:00:00Z'),m('m2','2026-12-03T10:00:00Z')],[e('a1','2026-12-02T10:00:00Z'),e('a2','2026-12-04T10:00:00Z')],3)
  expect(out.map(x=>x.at)).toEqual(['2026-12-04T10:00:00Z','2026-12-03T10:00:00Z','2026-12-02T10:00:00Z'])
  expect(out.map(x=>x.kind)).toEqual(['change','movement','change'])
 })
 test('handles an empty list on either side',()=>{
  expect(mergeHistory([],[],5)).toEqual([])
  expect(mergeHistory([m('m1','2026-12-01T10:00:00Z')],[],5)).toHaveLength(1)
 })
})

describe('movementLine',()=>{
 test.each([
  ['issue',2,'Eli Fraser','Issued 2 to Eli Fraser'],['issue',2,null,'Issued 2'],
  ['return',2,'Eli Fraser','Returned 2 from Eli Fraser'],['return',2,undefined,'Returned 2'],
  ['receive',12,'Eli Fraser','Received 12'],['transfer',3,null,'Moved 3'],['increase',2,null,'Increased by 2'],['decrease',2,null,'Decreased by 2'],
  ['clear',2,null,'Cleared 2 from inspection'],['discard',2,null,'Discarded 2'],['consume',2,null,'Used 2'],['lost',2,null,'Marked 2 lost'],['damaged',2,null,'Marked 2 damaged'],['mystery',4,'Eli Fraser','mystery 4'],
 ])('%s %i %s → %s',(kind,quantity,employee,line)=>{expect(movementLine(kind,quantity,employee)).toBe(line)})
})

describe('countSummary',()=>{
 test('plural parts, zero parts left out',()=>{
  expect(countSummary({increases:2,decreases:1,unchanged:1})).toBe('2 increases · 1 decrease · 1 unchanged')
  expect(countSummary({increases:0,decreases:3,unchanged:0})).toBe('3 decreases')
 })
 test('singular increase',()=>{expect(countSummary({increases:1,decreases:0,unchanged:4})).toBe('1 increase · 4 unchanged')})
 test('all zero reads No changes',()=>{expect(countSummary({increases:0,decreases:0,unchanged:0})).toBe('No changes')})
 test('missing numbers give an empty string',()=>{
  expect(countSummary(null)).toBe('')
  expect(countSummary({})).toBe('')
  expect(countSummary({increases:1,decreases:'x',unchanged:0})).toBe('')
 })
})

describe('countLine',()=>{
 test('names the location for an item or asset',()=>{expect(countLine({before:10,counted:11},'in B-02')).toBe('Counted in B-02: 10 → 11')})
 test('names the item for a location',()=>{expect(countLine({before:9,counted:10},'Black sweater · L')).toBe('Counted Black sweater · L: 9 → 10')})
 test('zero is a number',()=>{expect(countLine({before:0,counted:3},'in B-02')).toBe('Counted in B-02: 0 → 3')})
 test('null without before, or when counted is not a number',()=>{
  expect(countLine({counted:3},'in B-02')).toBeNull()
  expect(countLine({before:3,counted:'3'},'in B-02')).toBeNull()
  expect(countLine(null,'in B-02')).toBeNull()
 })
})

describe('recordMovements',()=>{
 const m=(o:object)=>({item:'i1',location:'l1',destination:null,details:null,...o})
 const rows=[m({}),m({item:'i2',location:'l2',destination:'l1'}),m({item:'i3',details:{asset:'AbC-1'}})]
 test('keeps item and location matching',()=>{
  expect(recordMovements('item','i1',rows)).toEqual([rows[0]])
  expect(recordMovements('location','l1',rows)).toEqual(rows)
 })
 test('finds asset movements by details.asset in any case, and none otherwise',()=>{
  expect(recordMovements('asset','ABC-1',rows)).toEqual([rows[2]])
  expect(recordMovements('asset','abc-1',rows)).toEqual([rows[2]])
  expect(recordMovements('asset','zzz',rows)).toEqual([])
 })
})
describe('deliveries (Release 3)',()=>{
 test('a posted delivery reads "Received stock"',()=>{expect(actionLabel('receive.post',{})).toBe('Received stock')})
 test('the summary gives units, bins and the reference, in the singular for 1',()=>{
  expect(receiveSummary({units:38,bins:2,reference:'PS-5531'})).toBe('38 units · 2 bins · PS-5531')
  expect(receiveSummary({units:1,bins:1})).toBe('1 unit · 1 bin')
  expect(receiveSummary({bins:1})).toBe('')
  expect(receiveSummary(null)).toBe('')
 })
 test('a received line names the bin or the item, then the reason and the reference',()=>{
  expect(receivedLine(12,{reason:'PO-7F3A',reference:'PS-5531',list:'l'},'into A-03')).toBe('Received 12 into A-03 · PO-7F3A · PS-5531')
  expect(receivedLine(12,{reason:'Delivery received',list:'l'},'Shirt · XL')).toBe('Received 12 Shirt · XL · Delivery received')
 })
})
