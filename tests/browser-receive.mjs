// Receive journeys. Task 5: who can receive, start, bins, quantities, refusals, the order tab, resume, offline, unknown codes, no order, camera.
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
