// Receive journeys: who can receive, start, bins, quantities, refusals, the order tab, resume, offline, unknown codes, review and post, the order changing meanwhile, lost answers, no order, sign-out, camera.
// Run against the synthetic demo server. Needs `npm run build` first.
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {startDemoServer} from '../scripts/demo-server.mjs'
import {cameraFile,launchWithCamera} from './fake-camera.mjs'
import {ids,roles} from './fixtures/synthetic.mjs'

const demo=await startDemoServer({port:0})
const dir=await mkdtemp(join(tmpdir(),'receive-'))
const PO='PO-'+ids.order.replace(/-/g,'').slice(-4).toUpperCase()
const HEADING='Receiving '+PO+' · Northline Apparel'
const BATCH='**/api/staff/movements/batch'
const NO_ANSWER="Couldn't reach the server, so this delivery may or may not have posted. Your list is saved and locked on this phone. Try again when you have signal."
/** The delivery saved on this phone for a staff member (null when none): read straight from IndexedDB, not from a banner. */
const savedDelivery=(page,staffId)=>page.evaluate(id=>new Promise((ok,fail)=>{const r=indexedDB.open('guardium-checks',1);r.onerror=()=>fail(r.error);r.onsuccess=()=>{const db=r.result,g=db.transaction('local').objectStore('local').get('receive-draft:'+id);g.onsuccess=()=>{db.close();ok(g.result??null)};g.onerror=()=>fail(g.error)}}),staffId)
/** Polls from Node (never an async waitForFunction) until `check` is true. */
async function until(check,what){for(let i=0;i<60;i++){if(await check())return;await new Promise(r=>setTimeout(r,50))}assert.fail(what)}
const block=route=>route.fulfill({contentType:'application/javascript',body:''})
async function open(browser,{path='/#/scan',role='issuer',options={},reset=true}={}){
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,...options})
 const page=await context.newPage()
 await page.route('https://challenges.cloudflare.com/**',block)
 if(reset)demo.reset()
 await page.goto(demo.url+'/__demo?role='+role)
 await page.getByRole('heading',{name:'Overview',level:1}).waitFor()
 await page.goto(demo.url+path)
 return {context,page}
}
const plain=()=>chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream']})
const code=async(page,text)=>{const f=page.getByLabel('Code',{exact:true});await f.fill(text);await f.press('Enter')}
/** The quantity button of the line for `sku` in the bin with code `bin`. */
const qty=(page,sku,bin)=>page.getByRole('button',{name:new RegExp('^Quantity for .*'+sku+' in '+bin+': \\d+$')})
const qtyIs=(page,sku,bin,n)=>page.getByRole('button',{name:new RegExp('^Quantity for .*'+sku+' in '+bin+': '+n+'$')}).waitFor()
async function type(page,sku,bin,value){
 await qty(page,sku,bin).click()
 const input=page.getByRole('textbox',{name:new RegExp('^New quantity for .*'+sku+' in '+bin+'$')})
 await input.fill(String(value));await input.press('Enter')
}
async function startOrder(page){
 await page.goto(demo.url+'/#/scan?job=receive')
 await page.getByRole('heading',{name:'Receive a delivery',level:1}).waitFor()
 await page.getByRole('button',{name:new RegExp(PO)}).click()
 await page.getByRole('heading',{name:HEADING,level:1}).waitFor()
}
/** On the start list (for example after Receive another delivery): pick the order. */
async function pickOrder(page){
 await page.getByRole('button',{name:new RegExp(PO)}).click()
 await page.getByRole('heading',{name:HEADING,level:1}).waitFor()
}
const orderRow=()=>demo.state.records.find(r=>r.id===ids.order)
try{
 // Who can receive.
 {
  const browser=await plain()
  try{
   const buyer=await open(browser,{role:'buyer'})
   const receive=buyer.page.getByRole('button',{name:'Receive',exact:true})
   await receive.waitFor()
   assert.equal(await buyer.page.getByRole('button',{name:'Count',exact:true}).count(),0,'no Count without inventory')
   await receive.click()
   await buyer.page.getByRole('heading',{name:'Receive a delivery',level:1}).waitFor()
   await buyer.page.getByRole('button',{name:new RegExp(PO)}).waitFor()
   assert.equal(await buyer.page.getByRole('button',{name:'No purchase order'}).count(),0,'purchasing-only staff must pick an order')
   await buyer.context.close()
   const issuer=await open(browser)
   await issuer.page.getByRole('button',{name:'Count',exact:true}).waitFor()
   const box=await issuer.page.getByRole('button',{name:'Receive',exact:true}).boundingBox()
   assert.ok(box.height>=44,'the Receive button is at least 44 px: '+box.height)
   await issuer.page.goto(demo.url+'/#/movements')
   await issuer.page.getByRole('combobox',{name:/^Movement/}).selectOption('receive')
   await issuer.page.getByRole('combobox',{name:/^Purchase order/}).locator('option',{hasText:PO}).waitFor({state:'attached'})
   await issuer.context.close()
   console.log('✓ Receive is for inventory or purchasing staff; only inventory staff get No purchase order; the movement form offers orders to inventory staff')
  }finally{await browser.close()}
 }
 // Start: find the order by its number, the old PDF number or the supplier. Starting needs signal.
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser)
   await page.getByRole('button',{name:'Receive',exact:true}).click()
   await page.getByRole('heading',{name:'Receive a delivery',level:1}).waitFor()
   const search=page.getByLabel('Search orders'),order=page.getByRole('button',{name:new RegExp(PO)})
   await order.waitFor()
   assert.match(await order.textContent(),/3 lines · 0 of 40 units received · ordered /)
   for(const q of [PO.slice(3),'northline',ids.order.slice(0,8)]){await search.fill(q);await order.waitFor()}
   await search.fill('zzz');await page.getByText('No open order matches.').waitFor()
   await search.fill('')
   await context.setOffline(true)
   await order.click()
   await page.getByText("Couldn't load the open orders. Check your signal and try again.").waitFor()
   // Coming back online reloads the records on its own: let that finish before closing the order, so the list on the phone is the stale one.
   const reloaded=page.waitForResponse(r=>/\/api\/(staff\/)?records$/.test(new URL(r.url()).pathname)&&r.ok())
   await context.setOffline(false)
   await reloaded
   // Closed since the phone loaded it: the fresh load at start catches it. Reopened, a reload lists it again.
   const row=demo.state.records.find(r=>r.id===ids.order)
   row.closed_at=new Date().toISOString()
   await order.click()
   await page.getByText(PO+' is closed now. Pick another order.').waitFor()
   assert.equal(await savedDelivery(page,roles.issuer.id),null,'nothing starts')
   row.closed_at=null
   await page.reload()
   await order.click()
   await page.getByRole('heading',{name:HEADING,level:1}).waitFor()
   await page.getByText('No bin yet').waitFor()
   await until(async()=>(await savedDelivery(page,roles.issuer.id))!==null,'the new delivery is saved on the phone')
   console.log('✓ find the order by its number, the old PDF number or the supplier; starting needs signal and an open order')
   await context.close()
  }finally{await browser.close()}
 }
 // Bins first, switching bins, the bin sheet, typed quantities, refused scans, the order tab, resume, offline, unknown codes.
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser)
   await startOrder(page)
   await code(page,'UNI-SWT-L')
   await page.getByText('Scan a bin label first, so the app knows where Black sweater · L goes.').waitFor()
   assert.equal(await page.getByRole('button',{name:/^Quantity for /}).count(),0,'nothing is added before a bin')
   await code(page,'B-02');await page.getByText('Into Bin 2 · B-02',{exact:true}).waitFor()
   await code(page,'UNI-SWT-L');await qtyIs(page,'UNI-SWT-L','B-02',1)
   await code(page,'UNI-SWT-L');await qtyIs(page,'UNI-SWT-L','B-02',2)
   await code(page,'B-04')
   await page.getByText('Now receiving into Bin 4 · B-04').waitFor()
   await page.getByText('Into Bin 4 · B-04',{exact:true}).waitFor()
   await code(page,'UNI-SWT-L');await qtyIs(page,'UNI-SWT-L','B-04',1)
   assert.match(await page.getByRole('region',{name:'Bin 2 · B-02'}).textContent(),/2 units/)
   await page.getByText('2 bins · 3 units').waitFor()
   console.log('✓ a scan before any bin is refused; bins switch with a toast; the same item in two bins is two lines')
   await page.getByRole('button',{name:'Change bin'}).click()
   const sheet=page.getByRole('dialog',{name:'Choose a bin'})
   await sheet.getByLabel('Search locations').fill('Shelf B')
   await sheet.getByRole('button',{name:/Shelf B/}).click()
   await page.getByText('Into Shelf B · SH-B',{exact:true}).waitFor()
   await type(page,'UNI-SWT-L','B-04',7);await qtyIs(page,'UNI-SWT-L','B-04',7)
   await type(page,'UNI-SWT-L','B-04',9)
   await page.getByText("That's all 10 Black sweater · L still to come on "+PO+'.').waitFor()
   await qtyIs(page,'UNI-SWT-L','B-04',7)
   await type(page,'UNI-SWT-L','B-04','')
   await qtyIs(page,'UNI-SWT-L','B-04',7)
   await type(page,'UNI-SWT-L','B-04','x')
   await page.getByText('Enter a whole number from 0 to 1,000,000.').waitFor()
   await code(page,'B-02');await code(page,'UNI-SWT-L');await qtyIs(page,'UNI-SWT-L','B-02',3)
   await page.getByText('2 bins · 10 units').waitFor()
   await code(page,'UNI-SWT-L')
   await page.getByText("That's all 10 Black sweater · L still to come on "+PO+'.').waitFor()
   await qtyIs(page,'UNI-SWT-L','B-02',3)
   await type(page,'UNI-SWT-L','B-04',0)
   await until(async()=>await qty(page,'UNI-SWT-L','B-04').count()===0,'0 removes the line')
   console.log('✓ the bin sheet; a typed carton; more than is still to come is refused, typed or scanned; empty cancels; 0 removes')
   await code(page,'UNI-TIE-OS');await page.getByText(new RegExp("isn't on "+PO+'\\.$')).waitFor()
   const asset='Radio handset is tracked as individual assets. Receive it with Record a movement, one at a time.'
   await code(page,'RH-001');await page.getByText(asset).waitFor()
   await code(page,'B-02');await code(page,'SITE-RHS');await page.getByText(asset).waitFor()
   console.log('✓ items not on the order and asset-tracked items are refused')
   await page.getByRole('button',{name:'Order · 3 of 3 lines to come'}).click()
   await page.getByText('Northline Apparel · 780-555-0190 · orders@northline.example').waitFor()
   assert.deepEqual((await page.getByRole('row',{name:/Black sweater · L/}).getByRole('cell').allTextContents()).slice(1),['10','0','3','7'])
   assert.deepEqual((await page.getByRole('row',{name:/Toque/}).getByRole('cell').allTextContents()).slice(1),['10','0','–','10'])
   await page.getByRole('button',{name:'This delivery'}).click()
   await qtyIs(page,'UNI-SWT-L','B-02',3)
   console.log('✓ the order tab: ordered, before, now and to come per item, and the supplier details')
   await page.reload()
   await page.getByRole('heading',{name:HEADING,level:1}).waitFor()
   await qtyIs(page,'UNI-SWT-L','B-02',3)
   await page.getByText('Into Bin 2 · B-02',{exact:true}).waitFor()
   await context.setOffline(true)
   await code(page,'UNI-CAP-OS');await qtyIs(page,'UNI-CAP-OS','B-02',1)
   await code(page,'ZZ-NOT-A-CODE-1')
   await page.getByText("That code isn't in the data on this phone. Link it to an item when you're back online.").waitFor()
   const reloaded=page.waitForResponse(r=>/\/api\/(staff\/)?records$/.test(new URL(r.url()).pathname)&&r.ok())
   await context.setOffline(false)
   await reloaded
   await code(page,'ZZ-NOT-A-CODE-2')
   await page.getByRole('dialog',{name:'Link to an item'}).waitFor()
   await page.keyboard.press('Escape')
   await context.close()
   const buyer=await open(browser,{role:'buyer'})
   await startOrder(buyer.page)
   await code(buyer.page,'ZZ-NOT-A-CODE-3')
   await buyer.page.getByText('Ask inventory staff to link this barcode.').waitFor()
   assert.equal(await buyer.page.getByRole('dialog',{name:'Link to an item'}).count(),0,'no link sheet without inventory')
   await buyer.context.close()
   console.log('✓ a reload resumes; offline, known codes work; unknown codes: link (inventory) or ask (purchasing)')
  }finally{await browser.close()}
 }
 // Without an order (inventory staff only): any item, no order tab.
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser,{path:'/#/scan?job=receive'})
   await page.getByRole('button',{name:'No purchase order'}).click()
   await page.getByRole('heading',{name:'Receiving a delivery',level:1}).waitFor()
   assert.equal(await page.getByRole('button',{name:'This delivery'}).count(),0,'no tabs without an order')
   await code(page,'B-02');await code(page,'UNI-TIE-OS');await qtyIs(page,'UNI-TIE-OS','B-02',1)
   await page.getByText('1 bin · 1 unit').waitFor()
   console.log('✓ without an order any item is taken')
   await context.close()
  }finally{await browser.close()}
 }
 // Review grouped by bin with the order summary and the reference; offline, Post waits; post; Posted; History, Purchasing, Activity.
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser)
   await startOrder(page)
   await code(page,'B-02');await code(page,'UNI-SWT-L');await code(page,'UNI-SWT-L')
   await code(page,'B-04');await code(page,'UNI-CAP-OS')
   await page.getByRole('button',{name:'Review',exact:true}).click()
   await page.getByRole('heading',{name:'Review delivery',level:1}).waitFor()
   await page.getByText(PO+' · Northline Apparel · 2 bins · 3 units').waitFor()
   assert.match(await page.getByRole('region',{name:'Bin 2 · B-02'}).textContent(),/Black sweater · L.*2/)
   assert.match(await page.getByRole('region',{name:'Bin 4 · B-04'}).textContent(),/Cap · One size.*1/)
   await page.getByText('This delivery: 3 units on 2 of 3 lines. After posting, 3 lines still to come: Black sweater · L (8), Cap · One size (19), Toque · One size (10).').waitFor()
   const slip=page.getByLabel('Packing slip or delivery note')
   assert.equal(await slip.getAttribute('maxlength'),'40')
   await slip.fill('PS-5531')
   await until(async()=>(await savedDelivery(page,roles.issuer.id))?.reference==='PS-5531','the reference is saved as it is typed')
   await context.setOffline(true)
   await page.getByText("You're offline. Your delivery is saved on this phone. Post it when you're back online. Nothing posts by itself.").waitFor()
   assert.equal(await page.getByRole('button',{name:'Post delivery'}).isEnabled(),false,'Post waits for signal')
   await context.setOffline(false)
   await until(()=>page.getByRole('button',{name:'Post delivery'}).isEnabled(),'Post comes back with signal')
   console.log('✓ Review: grouped by bin, the order summary, the reference saved as typed; offline, Post waits')
   const moves0=demo.state.movements.length
   await page.getByRole('button',{name:'Post delivery'}).click()
   await page.getByRole('heading',{name:'Delivery received',level:1}).waitFor()
   await page.getByText('Received 3 units into 2 bins. '+PO+' is now partly received: 3 lines still to come.').waitFor()
   await page.getByText('Black sweater · L → B-02').waitFor()
   await page.getByText('Cap · One size → B-04').waitFor()
   await page.getByText('Reason '+PO+' · PS-5531. Recorded in Movements.').waitFor()
   assert.equal(demo.state.movements.length,moves0+2,'one movement per line')
   assert.deepEqual([orderRow().data.status,orderRow().data.received],['partial',{[ids.sku['UNI-SWT-L']]:2,[ids.sku['UNI-CAP-OS']]:1}])
   await until(async()=>(await savedDelivery(page,roles.issuer.id))===null,'the posted delivery is removed from the phone')
   console.log('✓ post: Posted shows the totals, the order status, each line and the reason; the order figures update')
   await page.goto(demo.url+'/#/catalogue?id='+ids.sku['UNI-SWT-L'])
   await page.getByRole('dialog').getByText('Received 2 into B-02 · '+PO+' · PS-5531').waitFor()
   await page.goto(demo.url+'/__demo?role=manager');await page.getByRole('heading',{name:'Overview',level:1}).waitFor()
   await page.goto(demo.url+'/#/purchasing')
   await page.getByText('2/10',{exact:true}).waitFor()
   await page.getByText('Partly received').waitFor()
   assert.equal(await page.getByText('Partly issued').count(),0,'an order never reads "Partly issued"')
   await page.goto(demo.url+'/#/activity?q=ps-5531')
   await page.getByRole('heading',{name:'Activity',level:1}).waitFor()
   await page.getByText('Received stock').locator('visible=true').first().waitFor()
   await page.getByText('3 units · 2 bins · PS-5531').locator('visible=true').first().waitFor()
   console.log('✓ History names the bin, order and reference; Purchasing shows 2/10 and Partly received; Activity finds the delivery by its reference')
   await context.close()
  }finally{await browser.close()}
 }
 // Purchasing-only staff: part of the order, then the rest. The order closes and leaves the list.
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser,{role:'buyer'})
   await startOrder(page)
   await code(page,'B-02');await code(page,'UNI-SWT-L');await type(page,'UNI-SWT-L','B-02',4)
   await page.getByRole('button',{name:'Review',exact:true}).click()
   await page.getByRole('button',{name:'Post delivery'}).click()
   await page.getByText('Received 4 units into 1 bin. '+PO+' is now partly received: 3 lines still to come.').waitFor()
   await page.getByText('Reason '+PO+'. Recorded on '+PO+'.').waitFor()
   await page.getByRole('button',{name:'Receive another delivery'}).click()
   const order=page.getByRole('button',{name:new RegExp(PO)})
   await until(async()=>/4 of 40 units received/.test(await order.textContent()),'the start list shows the new figures')
   assert.match(await order.textContent(),/Partly received/)
   await pickOrder(page)
   await code(page,'B-04')
   await code(page,'UNI-SWT-L');await type(page,'UNI-SWT-L','B-04',6)
   await code(page,'UNI-CAP-OS');await type(page,'UNI-CAP-OS','B-04',20)
   await code(page,'UNI-TQE-OS');await type(page,'UNI-TQE-OS','B-04',10)
   await page.getByRole('button',{name:'Order · 0 of 3 lines to come'}).waitFor()
   await page.getByRole('button',{name:'Review',exact:true}).click()
   await page.getByText('This delivery: 36 units on 3 of 3 lines. After posting, the order is complete.').waitFor()
   await page.getByRole('button',{name:'Post delivery'}).click()
   await page.getByText('Received 36 units into 1 bin. '+PO+' is now fully received.').waitFor()
   assert.equal(orderRow().data.status,'received');assert.ok(orderRow().closed_at,'the order is closed')
   await page.getByRole('button',{name:'Receive another delivery'}).click()
   await page.getByText('No open purchase orders.').waitFor()
   console.log('✓ purchasing-only staff receive part, then the rest: Recorded on the order; it closes and leaves the list')
   await context.close()
  }finally{await browser.close()}
 }
 // A lost answer, a 502 and a 500: the list stays locked, also through a reload; Try again posts it once.
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser)
   await startOrder(page)
   await code(page,'B-02');await code(page,'UNI-SWT-L');await code(page,'UNI-CAP-OS')
   await page.getByRole('button',{name:'Review',exact:true}).click()
   const moves0=demo.state.movements.length
   await page.route(BATCH,async r=>{await r.fetch();await r.abort()})
   await page.getByRole('button',{name:'Post delivery'}).click()
   await page.getByText(NO_ANSWER).waitFor()
   assert.equal(demo.state.movements.length,moves0+2,'the server recorded the delivery')
   await page.reload()
   await page.getByText(NO_ANSWER).waitFor()
   await page.unroute(BATCH)
   await page.goto(demo.url+'/#/scan')
   await page.getByText('Receiving '+PO+' may already have posted').waitFor()
   await page.getByText(/^2 lines · sent .+, no answer yet$/).waitFor()
   await page.getByRole('button',{name:'Discard'}).click()
   await page.getByRole('alertdialog').getByText('This delivery may already have posted. Discarding removes it from this phone only.').waitFor()
   await page.getByRole('alertdialog').getByRole('button',{name:'Keep it'}).click()
   await page.getByRole('button',{name:'Continue'}).click()
   await page.getByText(NO_ANSWER).waitFor()
   await page.getByRole('button',{name:'Try again'}).click()
   await page.getByText('Received 2 units into 1 bin. '+PO+' is now partly received: 3 lines still to come.').waitFor()
   assert.equal(demo.state.movements.length,moves0+2,'the retry posted nothing more')
   console.log('✓ a lost answer stays locked through a reload; the Scan page says it may have posted; Try again posts nothing twice')
   await page.getByRole('button',{name:'Receive another delivery'}).click()
   await pickOrder(page)
   await code(page,'B-02');await code(page,'UNI-TQE-OS')
   await page.getByRole('button',{name:'Review',exact:true}).click()
   const moves1=demo.state.movements.length
   let hits=0
   const settled=async n=>{for(let i=0;i<200;i++){if(hits===n&&await page.getByRole('button',{name:'Try again'}).isEnabled({timeout:100}).catch(()=>false)&&await page.getByText(NO_ANSWER).isVisible())return;await page.waitForTimeout(50)}throw new Error('no settled locked view after answer '+n)}
   await page.route(BATCH,r=>{hits++;return r.fulfill({status:502,contentType:'text/html',body:'<html><body>502 Bad gateway</body></html>'})})
   await page.getByRole('button',{name:'Post delivery'}).click()
   await settled(1)
   await page.reload()
   await page.getByText(NO_ANSWER).waitFor()
   assert.equal(await page.getByRole('button',{name:'Post delivery'}).count(),0,'a 502 leaves the list locked after a reload')
   await page.unroute(BATCH)
   await page.route(BATCH,r=>{hits++;return r.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'Something went wrong'})})})
   await page.getByRole('button',{name:'Try again'}).click()
   await settled(2)
   assert.equal(await page.getByRole('button',{name:'Back to receiving'}).count(),0,'no way back to editing after a 500')
   assert.equal(demo.state.movements.length,moves1,'neither error reached the server')
   await page.unroute(BATCH)
   await page.getByRole('button',{name:'Try again'}).click()
   await page.getByRole('heading',{name:'Delivery received',level:1}).waitFor()
   assert.equal(demo.state.movements.length,moves1+1,'Try again posts once')
   console.log('✓ a 502 or a 500 keeps the list locked, also after a reload; Try again posts it once')
   await context.close()
  }finally{await browser.close()}
 }
 // The order changed meanwhile: part of it was received elsewhere (mark, lower, post), or it was closed (without the order; or discard).
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser)
   await startOrder(page)
   await code(page,'B-02');await code(page,'UNI-SWT-L');await code(page,'UNI-SWT-L');await code(page,'UNI-SWT-L')
   await page.getByRole('button',{name:'Review',exact:true}).click()
   orderRow().data.received={[ids.sku['UNI-SWT-L']]:9}
   const moves0=demo.state.movements.length
   await page.getByRole('button',{name:'Post delivery'}).click()
   await page.getByText('Someone received part of '+PO+' while you were working. Nothing was posted. Black sweater · L: 9 of 10 now received, so only 1 more fit. Change the marked lines, then post again.').waitFor()
   await page.getByText('Only 1 more fit',{exact:true}).waitFor()
   assert.equal(await page.getByRole('button',{name:'Post delivery'}).isEnabled(),false,'Post waits until the marked lines fit')
   assert.equal(demo.state.movements.length,moves0,'nothing was posted')
   await page.getByRole('button',{name:'Back to receiving'}).click()
   await page.getByText('Only 1 more fit',{exact:true}).waitFor()
   await type(page,'UNI-SWT-L','B-02',1)
   await until(async()=>await page.getByText('Only 1 more fit',{exact:true}).count()===0,'the mark clears once the item fits')
   await page.getByRole('button',{name:'Review',exact:true}).click()
   await page.getByRole('button',{name:'Post delivery'}).click()
   await page.getByText('Received 1 unit into 1 bin. '+PO+' is now partly received: 2 lines still to come.').waitFor()
   console.log('✓ over-receipt: the figures update, the line is marked, lowered, then posted')
   await page.getByRole('button',{name:'Receive another delivery'}).click()
   await pickOrder(page)
   await code(page,'B-04');await code(page,'UNI-SWT-L')
   await page.getByText('Nothing more of Black sweater · L is still to come on '+PO+'.').waitFor()
   await code(page,'UNI-TQE-OS')
   await page.getByRole('button',{name:'Review',exact:true}).click()
   orderRow().closed_at=new Date().toISOString();orderRow().data.status='cancelled'
   await page.getByRole('button',{name:'Post delivery'}).click()
   await page.getByText(PO+' was closed while you were working. Nothing was posted.').waitFor()
   await page.getByText(PO+' was closed while you were working. Nothing was posted. If this delivery was already received, discard this list.',{exact:true}).waitFor()
   assert.equal(await page.getByRole('button',{name:'Discard',exact:true}).count(),1,'Discard is offered')
   assert.equal(await page.getByRole('button',{name:'Receive without the order',exact:true}).count(),1,'Receive without the order is offered')
   await page.getByRole('button',{name:'Receive without the order'}).click()
   await page.getByText('No purchase order · 1 bin · 1 unit').waitFor()
   await page.getByRole('button',{name:'Post delivery'}).click()
   await page.getByText('Received 1 unit into 1 bin.',{exact:true}).waitFor()
   await page.getByText('Reason Delivery received. Recorded in Movements.').waitFor()
   console.log('✓ order closed: inventory staff receive without it, as Delivery received')
   await context.close()
   const buyer=await open(browser,{role:'buyer'})
   await startOrder(buyer.page)
   await code(buyer.page,'B-02');await code(buyer.page,'UNI-CAP-OS')
   await buyer.page.getByRole('button',{name:'Review',exact:true}).click()
   orderRow().closed_at=new Date().toISOString()
   await buyer.page.getByRole('button',{name:'Post delivery'}).click()
   await buyer.page.getByText(PO+' was closed while you were working. Nothing was posted.').waitFor()
   assert.equal(await buyer.page.getByRole('button',{name:'Receive without the order'}).count(),0,'purchasing-only staff cannot drop the order')
   assert.equal(await buyer.page.getByRole('button',{name:'Post delivery'}).isEnabled(),false)
   await buyer.page.getByRole('button',{name:'Discard'}).click()
   const dd=buyer.page.getByRole('alertdialog',{name:'Discard this delivery?'})
   await dd.getByText('The 1 line saved on this phone for '+PO+' will be deleted.').waitFor()
   await dd.getByRole('button',{name:'Discard'}).click()
   await buyer.page.getByRole('heading',{name:'Scan',level:1}).waitFor()
   await until(async()=>(await savedDelivery(buyer.page,roles.buyer.id))===null,'the delivery is removed from the phone')
   console.log('✓ order closed: purchasing-only staff can only discard')
   await buyer.context.close()
  }finally{await browser.close()}
 }
 // A count and a delivery saved together (desktop, where Sign out is in the sidebar): two banners, and sign-out names both.
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser,{options:{viewport:{width:1280,height:800},isMobile:false,hasTouch:false}})
   await startOrder(page)
   await code(page,'B-02');await code(page,'UNI-SWT-L')
   await until(async()=>(await savedDelivery(page,roles.issuer.id))?.lines?.length===1,'the delivery is saved')
   const count={version:1,id:'00000000-0000-4000-8000-00000000c0c0',location:ids.shelfB,locationLabel:'Shelf B · SH-B',startedAt:new Date().toISOString(),expected:{},lines:[],inspection:0}
   await page.evaluate(([key,value])=>new Promise((ok,fail)=>{const r=indexedDB.open('guardium-checks',1);r.onerror=()=>fail(r.error);r.onsuccess=()=>{const db=r.result,t=db.transaction('local','readwrite');t.objectStore('local').put(value,key);t.oncomplete=()=>{db.close();ok()};t.onerror=()=>fail(t.error)}}),['scan-draft:'+roles.issuer.id,count])
   await page.goto(demo.url+'/#/scan')
   await page.getByText("Counting Shelf B · SH-B isn't finished").waitFor()
   await page.getByText('Receiving '+PO+" isn't finished").waitFor()
   await page.getByRole('button',{name:'Sign out'}).click()
   const warn=page.getByRole('alertdialog',{name:"A count and a delivery aren't posted yet"})
   await warn.getByText('Your count of Shelf B · SH-B stays on this phone for the next time you sign in. Your delivery for '+PO+' stays on this phone for the next time you sign in.').waitFor()
   await warn.getByRole('button',{name:'Stay signed in'}).click()
   // The innermost element holding both the delivery banner's title and a Discard button is that banner.
   const banner=page.locator('div',{has:page.getByText('Receiving '+PO+" isn't finished")}).filter({has:page.getByRole('button',{name:'Discard'})}).last()
   await banner.getByRole('button',{name:'Discard'}).click()
   const dd=page.getByRole('alertdialog',{name:'Discard this delivery?'})
   await dd.getByText('The 1 line saved on this phone for '+PO+' will be deleted.').waitFor()
   await dd.getByRole('button',{name:'Discard'}).click()
   await until(async()=>await page.getByText('Receiving '+PO+" isn't finished").count()===0,'the delivery banner goes')
   await page.getByText("Counting Shelf B · SH-B isn't finished").waitFor()
   await page.getByRole('button',{name:'Sign out'}).click()
   await page.getByRole('alertdialog',{name:"A count isn't posted yet"}).waitFor()
   console.log('✓ a count and a delivery: two banners; sign-out names both; discarding the delivery leaves the count')
   await context.close()
  }finally{await browser.close()}
 }
 // A code still being checked holds Review back.
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser)
   await startOrder(page)
   await code(page,'B-02');await code(page,'UNI-SWT-L')
   await page.getByRole('button',{name:'Review',exact:true}).waitFor()
   let release;const held=new Promise(r=>release=r)
   await page.route(/\/api\/(staff\/)?records$/,async route=>{await held;await route.continue()})
   await code(page,'ZZ-HELD-CODE')
   await page.getByText('Checking this code…').waitFor()
   assert.equal(await page.getByRole('button',{name:'Review',exact:true}).isEnabled({timeout:100}),false,'Review waits for the check')
   release()
   await page.getByRole('dialog',{name:'Link to an item'}).waitFor()
   await page.keyboard.press('Escape')
   await page.unroute(/\/api\/(staff\/)?records$/)
   assert.equal(await page.getByRole('button',{name:'Review',exact:true}).isEnabled({timeout:2000}),true,'Review is back once the check is done')
   console.log('✓ a code still being checked holds Review back')
   await context.close()
  }finally{await browser.close()}
 }
 // Camera: the QR of B-02 sets the bin.
 {
  const browser=await launchWithCamera(await cameraFile(dir,[{type:'qr',value:'B-02'}]))
  try{
   // Open on Receive itself, as Count's camera test opens on Count: the Scan page's own scanner would read the QR first.
   const {context,page}=await open(browser,{path:'/#/scan?job=receive'})
   await page.getByRole('button',{name:new RegExp(PO)}).click()
   await page.getByRole('heading',{name:HEADING,level:1}).waitFor()
   await page.getByText('Into Bin 2 · B-02',{exact:true}).waitFor({timeout:20000})
   console.log('✓ the camera sets the bin from its label')
   await context.close()
  }finally{await browser.close()}
 }
 console.log('Receive journeys passed.')
}finally{await rm(dir,{recursive:true,force:true});await new Promise(r=>demo.server.close(r))}
process.exit(0)
