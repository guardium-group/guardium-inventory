// Scan page journeys against the synthetic demo server, served under the real production CSP (public/_headers).
// Covers: the zxing engine under the policy and offline, a blocked camera with typing, no torch button, photo, and Code 128. Needs `npm run build` first.
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {startDemoServer} from '../scripts/demo-server.mjs'
import {ids} from './fixtures/synthetic.mjs'
import {cameraFile,photoFile,launchWithCamera} from './fake-camera.mjs'

const demo=await startDemoServer({port:0})
const dir=await mkdtemp(join(tmpdir(),'scan-'))
const block=route=>route.fulfill({contentType:'application/javascript',body:''})
/** Polls an async page check until it returns true. Don't use page.waitForFunction for async checks: it treats the returned promise as truthy and stops at once. */
async function until(page,check,arg,timeout=20000){
 const end=Date.now()+timeout
 while(!(await page.evaluate(check,arg))){if(Date.now()>end)throw new Error('Timed out waiting for: '+check);await page.waitForTimeout(200)}
}
async function open(browser,path='/#/scan',options={},setup,role='manager'){
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,...options})
 await setup?.(context)
 await context.addInitScript(()=>{window.__csp=[];addEventListener('securitypolicyviolation',e=>window.__csp.push(e.violatedDirective+' '+e.blockedURI))})
 const page=await context.newPage(),messages=[]
 page.on('console',m=>messages.push(m.text()))
 await page.route('https://challenges.cloudflare.com/**',block)
 demo.reset()
 await page.goto(demo.url+'/__demo?role='+role)
 await page.getByRole('heading',{name:'Overview',level:1}).waitFor()
 await page.goto(demo.url+path)
 return {context,page,messages}
}
const sheet=page=>page.getByRole('dialog')
try{
 // Test point 9: the engine under the real headers, then offline.
 {
  const browser=await launchWithCamera(await cameraFile(dir,[{type:'qr',value:'B-02'}]))
  try{
   const {context,page,messages}=await open(browser)
   // The service worker caches the .wasm only when it's downloaded through the worker, so on any open after the first.
   // Wait for the worker to control the page, then reload, as a phone opening the app a second time.
   await until(page,()=>!!navigator.serviceWorker.controller)
   const wasm=[];page.on('response',r=>{if(r.url().endsWith('.wasm'))wasm.push(r.url())})
   // A fresh load of plain Scan: a reload would keep the ?code= the camera has already read, and its sheet would hide the heading.
   await page.goto('about:blank');await page.goto(demo.url+'/#/scan')
   await page.getByRole('heading',{name:'Scan',level:1}).waitFor()
   await sheet(page).getByText('Bin 2').first().waitFor({timeout:20000})
   assert.equal(await page.getByRole('button',{name:/torch/i}).count(),0,'no torch on the fake camera')
   assert.deepEqual(await page.evaluate(()=>window.__csp),[],'no securitypolicyviolation')
   assert.deepEqual(messages.filter(m=>/Content Security Policy|Refused/.test(m)),[],'no CSP console messages')
   assert.equal(wasm.length,1,'the .wasm came from our own origin: '+wasm)
   assert.ok(wasm[0].startsWith(demo.url+'/assets/'),wasm[0])
   await until(page,async u=>!!navigator.serviceWorker.controller&&!!(await caches.match(u)),wasm[0])
   await context.setOffline(true)
   assert.equal(await page.evaluate(async u=>(await fetch(u)).status,wasm[0]),200,'the .wasm is served offline by the service worker')
   console.log('✓ engine under the real CSP, no torch, wasm offline')
   await context.close()
  }finally{await browser.close()}
 }
 // A label still in view does not reopen its result after it is closed.
 {
  const browser=await launchWithCamera(await cameraFile(dir,[{type:'qr',value:'B-02'}]))
  try{
   const {context,page}=await open(browser)
   await sheet(page).getByText('Bin 2').first().waitFor({timeout:20000})
   await page.waitForTimeout(1500) // longer than the 1.1 s rearm, so the filter has forgotten the code
   await page.keyboard.press('Escape');await sheet(page).waitFor({state:'detached'})
   await page.waitForTimeout(1500)
   assert.equal(await sheet(page).count(),0,'no result dialog reopened')
   assert.ok(!page.url().includes('code='),'no code in the hash')
   console.log('✓ a label still in view does not reopen')
   await context.close()
  }finally{await browser.close()}
 }
 // Blocked camera, then typing.
 {
  const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream']})
  try{
   const {context,page}=await open(browser)
   await page.getByText('The camera is blocked for this app.').waitFor({timeout:20000})
   await page.getByText('How to allow the camera').waitFor()
   assert.equal(await page.getByText('Exact steps confirmed').count(),0)
   await page.getByLabel('Code').fill('rm-1');await page.getByLabel('Code').press('Enter')
   await sheet(page).getByText('Main room').first().waitFor()
   assert.match(page.url(),/#\/scan\?code=RM-1/)
   await page.keyboard.press('Escape')
   await sheet(page).waitFor({state:'detached'})
   assert.ok(!page.url().includes('code='),'closing clears the code')
   await page.getByLabel('Code').fill('nope-zzz');await page.getByRole('button',{name:'Find'}).click()
   await sheet(page).getByText('Not recognised').waitFor()
   console.log('✓ blocked camera, then typing')
   await context.close()
  }finally{await browser.close()}
 }
 // An engine that cannot load is not "no camera".
 {
  const browser=await launchWithCamera(await cameraFile(dir,[{type:'qr',value:'B-02'}]))
  try{
   const {context,page}=await open(browser,'/#/scan',{serviceWorkers:'block'},c=>c.route('**/*.wasm',r=>r.abort()))
   await page.getByText('The scanner couldn’t load. Check your signal, then open Scan again. You can type the code meanwhile.').waitFor({timeout:20000})
   assert.equal(await page.getByText('No camera is available').count(),0)
   await page.getByRole('button',{name:'Find'}).waitFor()
   await page.getByLabel('Code').fill('rm-1');await page.getByLabel('Code').press('Enter')
   await sheet(page).getByText('Main room').first().waitFor()
   console.log('✓ engine that fails to load says so; typing still works')
   await context.close()
  }finally{await browser.close()}
 }
 // Take a photo, and Code 128 from the camera.
 {
  const browser=await launchWithCamera(await cameraFile(dir,[{type:'bars',value:'SH-B'}]))
  try{
   const {context,page}=await open(browser)
   await sheet(page).getByText('Shelf B').first().waitFor({timeout:20000})
   console.log('✓ Code 128 from the camera')
   await page.keyboard.press('Escape');await sheet(page).waitFor({state:'detached'})
   await page.locator('input[type=file]').setInputFiles(await photoFile(dir,'B-04'))
   await sheet(page).getByText('Bin 4').first().waitFor({timeout:20000})
   await page.keyboard.press('Escape');await sheet(page).waitFor({state:'detached'})
   const blank=await (await context.newPage()).screenshot()
   await page.locator('input[type=file]').setInputFiles({name:'blank.png',mimeType:'image/png',buffer:blank})
   await page.getByText('No barcode or QR code found in that photo. Try again closer, or type the code.').waitFor({timeout:20000})
   console.log('✓ photo')
   await context.close()
  }finally{await browser.close()}
 }

 // Result panels: item (Codes), bin, pre-filled movement, asset, and Open record from Activity.
 {
  const browser=await launchWithCamera(await cameraFile(dir,[{type:'bars',value:'UNI-LSS-M'}]))
  try{
   const {context,page}=await open(browser)
   await sheet(page).getByRole('heading',{name:'Black long-sleeve shirt'}).waitFor({timeout:20000})
   const codes=sheet(page).locator('section').filter({has:page.getByRole('heading',{name:'Codes'})})
   await codes.getByText('4006381333931').waitFor()
   await codes.getByText('Label value (SKU)').waitFor()
   console.log('✓ item panel shows Codes with the barcode')
   await sheet(page).getByRole('button',{name:'Record a movement'}).click()
   await page.getByRole('heading',{name:'Movements',level:1}).waitFor()
   console.log('✓ movement opens pre-filled from the item panel')
   await context.close()
  }finally{await browser.close()}
 }

 {
  const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream']})
  try{
   const {context,page}=await open(browser)
   await page.getByLabel('Code').fill('uni-lss-l');await page.getByLabel('Code').press('Enter')
   await sheet(page).getByRole('button',{name:'Record a movement'}).click()
   await page.getByRole('heading',{name:'Movements',level:1}).waitFor()
   assert.equal(await page.getByLabel('SKU').inputValue(),ids.sku['UNI-LSS-L'],'SKU preselected')
   assert.equal(await page.getByLabel('Location').inputValue(),ids.shelfC,'fullest location (Shelf C, not the first option) preselected')
   console.log('✓ movement opens at the item’s fullest location')
   await context.close()
  }finally{await browser.close()}
 }
 {
  const browser=await launchWithCamera(await cameraFile(dir,[{type:'qr',value:'B-02'}]))
  try{
   const {context,page}=await open(browser)
   const d=sheet(page)
   await d.getByText('Location · B-02').waitFor({timeout:20000})
   await d.getByText('In this bin').waitFor()
   await d.getByText('Print label').waitFor()
   await d.getByRole('link',{name:'View in catalogue'}).click()
   await page.getByRole('heading',{name:'Catalogue',level:1}).waitFor()
   assert.match(page.url(),/location=/)
   assert.equal(await page.getByLabel('Location').first().locator('option:checked').innerText(),'Bin 2','catalogue filtered to Bin 2')
   console.log('✓ bin panel lists items; View in catalogue filters')
   await context.close()
  }finally{await browser.close()}
 }
 {
  const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream']})
  try{
   const {context,page}=await open(browser)
   await page.getByLabel('Code').fill('rh-001');await page.getByLabel('Code').press('Enter')
   const d=sheet(page)
   await d.getByText('Asset · RH-001').waitFor()
   await d.getByText('At Main room').waitFor()
   await d.getByText('History').waitFor()
   console.log('✓ asset panel')
   await context.close()
  }finally{await browser.close()}
 }
 {
  const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream']})
  try{
   const {context,page}=await open(browser,'/#/activity')
   await page.getByRole('heading',{name:'Activity',level:1}).waitFor()
   await page.locator('main li').filter({hasText:'Bin 2'}).first().click()
   await sheet(page).getByRole('button',{name:'Open record'}).click()
   await sheet(page).getByText('Location · B-02').waitFor()
   console.log('✓ Open record shows the location panel')
   await context.close()
  }finally{await browser.close()}
 }

 // Unknown codes: link an EAN-13 to an item (issuer), then see it in Activity (manager).
 {
  const browser=await launchWithCamera(await cameraFile(dir,[{type:'ean13',value:'5901234123457'}]))
  try{
   const {context,page}=await open(browser,'/#/scan',{},undefined,'issuer')
   const d=sheet(page)
   await d.getByRole('heading',{name:'Not recognised'}).waitFor({timeout:20000})
   await d.getByText('No item, location or asset uses this code yet. Checked again with the latest data.').waitFor()
   await d.getByText('EAN-13 · 5901234123457').waitFor()
   await d.getByText("If this is the manufacturer's barcode on a product you stock, link it once and every phone will recognize it from then on.").waitFor()
   for(const n of ['Type it instead','Scan again'])await d.getByRole('button',{name:n}).waitFor()
   await d.getByRole('button',{name:'Link to an item'}).click()
   await d.getByRole('searchbox').fill('shirt')
   await d.getByRole('button',{name:/Black long-sleeve shirt · M/}).getByText(/UNI-LSS-M · 1 barcode linked/).waitFor()
   await d.getByRole('button',{name:/Black long-sleeve shirt · L/}).getByText(/UNI-LSS-L · no barcode yet/).waitFor()
   await d.getByRole('button',{name:/Black long-sleeve shirt · L/}).click()
   const c=page.getByRole('dialog',{name:'Link this barcode?'})
   await c.getByText('will find',{exact:false}).waitFor()
   assert.match(await c.innerText(),/5901234123457 will find Black long-sleeve shirt · L \(UNI-LSS-L\) on every phone\./)
   await c.getByRole('button',{name:'Cancel'}).waitFor()
   await c.getByRole('button',{name:'Link barcode'}).click()
   await page.getByText('Barcode linked.').waitFor()
   const codes=sheet(page).locator('section').filter({has:page.getByRole('heading',{name:'Codes'})})
   await codes.getByText('5901234123457').waitFor({timeout:20000})
   await page.keyboard.press('Escape');await sheet(page).waitFor({state:'detached'})
   await page.reload() // scan again: a fresh camera reads the same label, now linked
   await sheet(page).getByRole('heading',{name:'Black long-sleeve shirt'}).waitFor({timeout:20000})
   assert.match(page.url(),/code=5901234123457/)
   await page.goto(demo.url+'/__demo?role=manager');await page.getByRole('heading',{name:'Overview',level:1}).waitFor();await page.goto(demo.url+'/#/activity')
   await page.getByRole('heading',{name:'Activity',level:1}).waitFor()
   await page.locator('main li').filter({hasText:'Linked a barcode'}).first().waitFor()
   console.log('✓ unknown EAN-13 → link to an item → panel → scan again → Activity')
   await context.close()
  }finally{await browser.close()}
 }
 // A direct link to a known code never says "Not recognised" while records load.
 {
  const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream']})
  try{
   const {context,page}=await open(browser)
   await page.addInitScript(()=>{window.__nr=false;new MutationObserver(()=>{if(document.body.innerText.includes('Not recognised'))window.__nr=true}).observe(document,{childList:true,subtree:true,characterData:true})})
   await page.route('**/api/staff/records',async r=>{await new Promise(x=>setTimeout(x,1500));await r.continue()})
   await page.goto(demo.url+'/#/scan?code=B-02');await page.reload()
   await page.getByRole('heading',{name:'Checking this code…'}).waitFor()
   await sheet(page).getByText('Bin 2').first().waitFor({timeout:20000})
   assert.equal(await page.evaluate(()=>window.__nr),false,'Not recognised never appeared')
   console.log('✓ direct link waits for the records')
   await context.close()
  }finally{await browser.close()}
 }
 // Offline: cannot check, no Link button.
 {
  const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream']})
  try{
   const {context,page}=await open(browser)
   await page.getByLabel('Code').waitFor();await page.waitForTimeout(500)
   await context.setOffline(true)
   await page.getByLabel('Code').fill('9999999999994');await page.getByLabel('Code').press('Enter')
   const d=sheet(page)
   await d.getByRole('heading',{name:"Couldn't check this code"}).waitFor()
   await d.getByText(/You're offline\. It isn't in the data loaded at .+\./).waitFor()
   for(const n of ['Type it instead','Scan again'])await d.getByRole('button',{name:n}).waitFor()
   assert.equal(await d.getByRole('button',{name:'Link to an item'}).count(),0)
   await d.getByRole('button',{name:'Type it instead'}).click()
   await sheet(page).waitFor({state:'detached'})
   await page.waitForFunction(()=>document.activeElement?.tagName==='INPUT'&&document.activeElement.type==='text')
   console.log('✓ offline unknown code')
   await context.close()
  }finally{await browser.close()}
 }
 // B1: opening a record from Activity does not start the camera; closing the panel does.
 {
  const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream']})
  try{
   const {context,page}=await open(browser,'/#/scan',{},c=>c.addInitScript(()=>{window.__gum=0;const d=navigator.mediaDevices,g=d.getUserMedia.bind(d);d.getUserMedia=(...a)=>{window.__gum++;return g(...a)}}))
   await page.goto(demo.url+'/#/scan?code='+ids.bin2);await page.reload()
   await sheet(page).getByText('Bin 2').first().waitFor({timeout:20000})
   await page.waitForTimeout(800)
   assert.equal(await page.evaluate(()=>window.__gum),0,'no camera while the panel shows')
   await page.keyboard.press('Escape');await sheet(page).waitFor({state:'detached'})
   await page.waitForFunction(()=>window.__gum===1,null,{timeout:10000})
   console.log('✓ opening a record does not start the camera; closing it does')
   await context.close()
  }finally{await browser.close()}
 }
 // B2: a failed re-check says it could not check, with no Link.
 {
  const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream']})
  try{
   const {context,page}=await open(browser,'/#/scan',{},undefined,'manager')
   await page.getByLabel('Code').waitFor()
   await page.route('**/api/staff/records',r=>r.abort())
   await page.goto(demo.url+'/#/scan?code=NOPE-9')
   const d=sheet(page)
   await d.getByRole('heading',{name:"Couldn't check this code"}).waitFor({timeout:20000})
   assert.equal(await d.getByRole('button',{name:'Link to an item'}).count(),0,'no Link when the re-check failed')
   assert.equal(await page.getByText('Checked again').count(),0)
   // Signal back: the next unknown code is re-checked again, not stuck on the earlier failure.
   await page.unroute('**/api/staff/records')
   await page.keyboard.press('Escape');await d.waitFor({state:'detached'})
   await page.goto(demo.url+'/#/scan?code=NOPE-10')
   await d.getByRole('heading',{name:'Not recognised'}).waitFor({timeout:20000})
   await d.getByRole('button',{name:'Link to an item'}).waitFor()
   console.log('✓ a failed re-check is reported, not called "checked again"; the next code is re-checked')
   await context.close()
  }finally{await browser.close()}
 }
 // B11: a network failure while linking says so in words.
 {
  const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream']})
  try{
   const {context,page}=await open(browser,'/#/scan',{},undefined,'issuer')
   await page.getByLabel('Code').fill('9999999999994');await page.getByLabel('Code').press('Enter')
   const d=sheet(page)
   await d.getByRole('button',{name:'Link to an item'}).click()
   await d.getByRole('searchbox').fill('shirt')
   await d.getByRole('button',{name:/Black long-sleeve shirt · L/}).click()
   await page.route('**/api/staff/items/*/barcodes',r=>r.abort())
   await page.getByRole('dialog',{name:'Link this barcode?'}).getByRole('button',{name:'Link barcode'}).click()
   await page.getByText("No signal. The barcode wasn't linked. Try again when you're back online.").waitFor()
   console.log('✓ link failing offline shows a plain message')
   await context.close()
  }finally{await browser.close()}
 }
 // Without inventory: search instead.
 {
  const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream']})
  try{
   const {context,page}=await open(browser,'/#/scan',{},undefined,'buyer')
   await page.getByLabel('Code').fill('9999999999994');await page.getByLabel('Code').press('Enter')
   const d=sheet(page)
   await d.getByText(/Ask an inventory manager to link this barcode\. Until then, find the item by searching\./).waitFor({timeout:20000})
   await d.getByText('No item or location uses this code yet.').waitFor()
   assert.equal(await d.getByRole('button',{name:'Link to an item'}).count(),0)
   await d.getByRole('button',{name:'Scan again'}).waitFor()
   await d.getByRole('searchbox').fill('shirt')
   await d.getByRole('button',{name:/Black long-sleeve shirt · M/}).click()
   await sheet(page).getByRole('heading',{name:'Black long-sleeve shirt'}).waitFor()
   console.log('✓ no inventory permission: search instead')
   await context.close()
  }finally{await browser.close()}
 }
 // Link mode: from an item panel, and from a camera read of a barcode that belongs elsewhere.
 {
  const browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream']})
  try{
   const {context,page}=await open(browser,'/#/scan',{},undefined,'issuer')
   await page.getByLabel('Code').fill('uni-lss-m');await page.getByLabel('Code').press('Enter')
   await sheet(page).getByRole('button',{name:'Link barcode'}).click()
   await sheet(page).waitFor({state:'detached'})
   await page.getByText('Scan the manufacturer barcode for Black long-sleeve shirt · M').waitFor()
   await page.getByLabel('Code').fill('4006381333931');await page.getByLabel('Code').press('Enter')
   await page.getByText('That barcode is already linked to this item.').waitFor()
   await page.getByLabel('Code').fill('uni-lss-l');await page.getByLabel('Code').press('Enter')
   await page.getByText('Already linked to Black long-sleeve shirt · L').waitFor()
   await page.getByRole('button',{name:'Cancel'}).click()
   await page.getByText('Scan the manufacturer barcode').waitFor({state:'detached'})
   console.log('✓ link mode from the item panel: same item, other item, Cancel')
   await context.close()
  }finally{await browser.close()}
 }
 {
  const browser=await launchWithCamera(await cameraFile(dir,[{type:'bars',value:'4006381333931'}]))
  try{
   const {context,page}=await open(browser,'/#/scan?link='+ids.sku['UNI-LSS-L'],{},undefined,'issuer')
   await page.getByText('Already linked to Black long-sleeve shirt · M').waitFor({timeout:20000})
   assert.equal(await sheet(page).count(),0)
   console.log('✓ link mode: already linked')
   await context.close()
  }finally{await browser.close()}
 }
 // Forms: add and remove an item barcode, location codes, the too-long warning.
 {
  const browser=await chromium.launch({channel:'chrome'})
  try{
   const {context,page}=await open(browser,'/#/catalogue?edit='+ids.sku['UNI-LSS-M'],{viewport:{width:1280,height:800},isMobile:false,hasTouch:false},undefined,'issuer')
   const form=sheet(page),barcodes=()=>demo.state.records.find(r=>r.id===ids.sku['UNI-LSS-M']).data.barcodes
   await form.getByText('Up to 10. Each barcode can belong to one item only.').waitFor()
   await form.getByRole('button',{name:'Remove 4006381333931'}).waitFor()
   const rm=await form.getByRole('button',{name:'Remove 4006381333931'}).boundingBox()
   assert.ok(rm.width>=44&&rm.height>=44,'Remove is at least 44 px even with a mouse: '+rm.width+'×'+rm.height)
   await form.getByLabel('Add a barcode').fill('036000291452')
   await form.getByRole('button',{name:'Add',exact:true}).click()
   await form.getByRole('button',{name:'Remove 0036000291452'}).waitFor()
   await form.getByRole('button',{name:'Save changes'}).click()
   await form.waitFor({state:'detached'})
   assert.deepEqual(barcodes(),['4006381333931','0036000291452'])
   await page.goto(demo.url+'/#/catalogue?id='+ids.sku['UNI-LSS-M'])
   await sheet(page).getByText('0036000291452',{exact:true}).waitFor()
   console.log('✓ add a barcode in the item form')
   await page.goto(demo.url+'/#/catalogue?edit='+ids.sku['UNI-LSS-M'])
   await sheet(page).getByRole('button',{name:'Remove 0036000291452'}).click()
   await sheet(page).getByRole('button',{name:'Save changes'}).click()
   await sheet(page).waitFor({state:'detached'})
   assert.deepEqual(barcodes(),['4006381333931'])
   await page.goto(demo.url+'/#/catalogue?edit='+ids.sku['UNI-LSS-M'])
   await sheet(page).getByRole('button',{name:'Remove 4006381333931'}).click()
   await sheet(page).getByRole('button',{name:'Save changes'}).click()
   await sheet(page).waitFor({state:'detached'})
   assert.deepEqual(barcodes()??[],[],'an empty list is sent and clears the barcodes')
   console.log('✓ remove a barcode in the item form')
   // B3: a typed barcode that was not added is saved with the item; text that is not a barcode blocks Save.
   await page.goto(demo.url+'/#/catalogue?edit='+ids.sku['UNI-LSS-M'])
   const box=sheet(page).getByLabel('Add a barcode')
   await box.fill('\u0001');await sheet(page).getByRole('button',{name:'Save changes'}).click()
   assert.equal(await box.evaluate(el=>el.validationMessage),'Tap Add to keep this barcode, or clear the box.','text that is not a barcode blocks Save')
   assert.deepEqual(barcodes()??[],[],'nothing saved')
   await box.fill('036000291452')
   await sheet(page).getByRole('button',{name:'Save changes'}).click()
   await sheet(page).waitFor({state:'detached'})
   await page.goto(demo.url+'/#/catalogue?id='+ids.sku['UNI-LSS-M'])
   await sheet(page).getByText('0036000291452',{exact:true}).waitFor()
   assert.deepEqual(barcodes(),['0036000291452'],'the typed barcode was saved without tapping Add')
   console.log('✓ a typed barcode is kept on Save')
   // Location codes.
   await page.goto(demo.url+'/#/catalogue?tab=location')
   await page.getByRole('button',{name:'Add',exact:true}).click()
   await page.getByLabel('Name').fill('Shelf D');await page.getByLabel('Type').selectOption('shelf')
   const code=page.getByLabel('Location code')
   await page.getByRole('button',{name:'Add location'}).click()
   assert.equal(await code.evaluate(el=>el.validity.valueMissing),true,'a new location needs a code')
   await code.fill('A_03')
   assert.equal(await code.evaluate(el=>el.validity.patternMismatch),true,'the pattern is live: A_03 is invalid')
   await code.fill('c-01')
   assert.equal(await code.inputValue(),'C-01','uppercased as typed')
   assert.equal(await code.evaluate(el=>el.validity.valid),true)
   await page.getByRole('button',{name:'Add location'}).click()
   await page.getByText('Added Shelf D.').waitFor()
   assert.equal(demo.state.records.find(r=>r.kind==='location'&&r.data.name==='Shelf D').data.code,'C-01')
   console.log('✓ new locations need a code; c-01 saves as C-01')
   // B8: the Locations list shows each code, or "no code".
   const rowFor=n=>page.locator('main li').filter({hasText:n}).first()
   await rowFor('Shelf B').getByText('SH-B',{exact:true}).waitFor()
   await rowFor('Shelf C').getByText('no code',{exact:true}).waitFor()
   // B6: the audit of a new location holds the normalised code, not the raw input.
   // The form upper-cases as you type, so post a lower-case code straight to the API.
   const asked=page.waitForRequest(r=>r.url().includes('/api/staff/')&&!!r.headers().authorization);await page.reload()
   const auth=(await asked).headers().authorization
   const status=await page.evaluate(async auth=>(await fetch('/api/staff/records/location',{method:'POST',headers:{'Content-Type':'application/json',Authorization:auth},body:JSON.stringify({data:{name:'Shelf E',type:'shelf',code:'e-05'}})})).status,auth)
   assert.equal(status,200)
   const created=JSON.stringify(demo.state.audit.find(a=>a.action==='location.save'&&a.details.created&&JSON.stringify(a.details).toLowerCase().includes('e-05')).details)
   assert.ok(created.includes('E-05')&&!created.includes('e-05'),'the audit shows E-05: '+created)
   await page.getByRole('button',{name:'Edit Shelf C'}).click()
   assert.equal(await page.getByLabel('Location code').evaluate(el=>el.required),false,'optional when editing')
   await page.getByText('Asked for when you print a label. Letters, numbers and dashes, up to 20.').waitFor()
   // A SKU too long for bars saves, with the one warning toast.
   await page.goto(demo.url+'/#/catalogue?edit=new')
   await sheet(page).getByLabel('Name').fill('Long one');await sheet(page).getByLabel('SKU').fill('LONG-'.repeat(12)+'END')
   await sheet(page).getByLabel('Category').selectOption('uniform')
   await sheet(page).getByRole('button',{name:'Add item'}).click()
   await page.getByText('Saved. "'+'LONG-'.repeat(12)+'END" is too long to print as a barcode, so its labels will show the QR code and text only.').waitFor()
   await sheet(page).waitFor({state:'detached'})
   assert.equal(await page.getByText(/^Added Long one/).count(),0,'one toast, not two')
   console.log('✓ too-long warning replaces the plain toast')
   // A SKU with a character Code 128 can't carry saves, says so, and still prints a QR-and-text label.
   await page.goto(demo.url+'/#/catalogue?edit='+ids.sku['UNI-LSS-L'])
   await sheet(page).getByLabel('SKU').fill('SHIRT–M')
   await sheet(page).getByRole('button',{name:'Save changes'}).click()
   await page.getByText('Saved. "SHIRT–M" has characters a barcode can\'t print, so its labels will show the QR code and text only.').waitFor()
   assert.equal(demo.state.records.find(r=>r.id===ids.sku['UNI-LSS-L']).data.sku,'SHIRT–M')
   await sheet(page).waitFor({state:'detached'})
   await page.goto(demo.url+'/#/catalogue?id='+ids.sku['UNI-LSS-L'])
   await sheet(page).getByRole('button',{name:'Print label'}).click()
   const pd=page.getByRole('dialog',{name:'Print label'})
   await pd.getByText('This value has characters a barcode can’t print').waitFor()
   await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Download PDF'&&!b.disabled),null,{timeout:20000})
   const [dl]=await Promise.all([page.waitForEvent('download'),pd.getByRole('button',{name:'Download PDF'}).click()])
   assert.equal((await readFile(await dl.path())).subarray(0,4).toString(),'%PDF')
   console.log('✓ SKU with an en dash saves, and its label downloads as QR and text only')
   await context.close()
  }finally{await browser.close()}
 }
 // The Catalogue's own Scan button uses the live camera.
 {
  const browser=await launchWithCamera(await cameraFile(dir,[{type:'qr',value:'UNI-LSS-M'}]))
  try{
   const {context,page}=await open(browser,'/#/catalogue',{viewport:{width:1280,height:800},isMobile:false,hasTouch:false},undefined,'issuer')
   await page.getByRole('button',{name:'Scan a label'}).click()
   await page.getByRole('dialog').waitFor()
   await page.waitForFunction(()=>/q=UNI-LSS-M/i.test(location.hash),null,{timeout:20000})
   await page.getByRole('dialog').waitFor({state:'detached'})
   assert.equal(await page.locator('table tbody tr').count(),1,'the list is filtered to that item')
   console.log('✓ Catalogue scan: live camera filters to the item')
   await context.close()
  }finally{await browser.close()}
 }

 // Print labels dialog (frame 1.11): bulk from the Locations tab, a location without a code, offline logging, and a save that survives a failed labels chunk.
 const wide={viewport:{width:1280,height:800},isMobile:false,hasTouch:false}
 {
  const browser=await chromium.launch({channel:'chrome'})
  try{
   const {context,page}=await open(browser,'/#/catalogue?tab=location',wide)
   const places=demo.state.records.filter(r=>r.kind==='location'),coded=places.filter(r=>r.data.code)
   assert.ok(places.length>coded.length,'the fixture has a location without a code')
   await page.getByRole('button',{name:'Print labels',exact:true}).click()
   const d=page.getByRole('dialog',{name:'Print labels'})
   await d.getByText('Avery 5163 · 4 × 2 in').waitFor()
   await d.getByRole('radio',{name:'All locations ('+places.length+')'}).check()
   await d.getByRole('radio',{name:'Choose…'}).waitFor()
   await d.getByText('Tap the first empty label on a part-used sheet.').waitFor()
   await d.getByRole('button',{name:'4',exact:true}).click()
   assert.equal(await d.getByRole('button',{name:'4',exact:true}).getAttribute('aria-pressed'),'true')
   const left=places.length-coded.length
   await d.getByText(left+(left===1?' location has no code and is left out.':' locations have no code and are left out.')).waitFor()
   await d.getByText(coded.length+' labels · 1 sheet').or(d.getByText(coded.length+' labels · 2 sheets')).waitFor()
   await d.getByText('Print at 100% (Actual size) so the labels line up.').waitFor()
   const [download]=await Promise.all([page.waitForEvent('download'),d.getByRole('button',{name:'Download PDF'}).click()])
   assert.equal((await readFile(await download.path())).subarray(0,4).toString(),'%PDF')
   await d.waitFor({state:'detached'})
   await page.goto(demo.url+'/#/activity')
   await page.getByText('Printed labels').first().waitFor()
   await page.getByText(coded.length+' labels').first().waitFor()
   console.log('✓ print all locations from position 4: PDF downloads, the code-less location is left out, Activity logs it')
   await context.close()
  }finally{await browser.close()}
 }
 {
  const browser=await chromium.launch({channel:'chrome'})
  try{
   const {context,page}=await open(browser,'/#/catalogue?tab=location',wide)
   await page.getByRole('button',{name:'Print label for Shelf C'}).click()
   const d=page.getByRole('dialog',{name:'Print label'})
   await d.getByText('This location has no code yet.').waitFor()
   assert.equal(await d.getByRole('button',{name:'Download PDF'}).isDisabled(),true,'no download without a code')
   await d.getByLabel('Location code').fill('sh-c')
   await d.getByRole('button',{name:'Save code'}).click()
   await page.waitForFunction(()=>!document.body.innerText.includes('This location has no code yet.'),null,{timeout:10000})
   assert.equal(demo.state.records.find(r=>r.id===ids.shelfC).data.code,'SH-C')
   await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Download PDF'&&!b.disabled),null,{timeout:10000})
   console.log('✓ one location without a code: save SH-C enables Download')
   await context.close()
  }finally{await browser.close()}
 }
 {
  const browser=await chromium.launch({channel:'chrome'})
  try{
   const {context,page}=await open(browser,'/#/catalogue?id='+ids.sku['UNI-LSS-M'],wide)
   // As with the .wasm: label fonts are cached only when downloaded through the worker, so open the app a second time.
   await until(page,()=>!!navigator.serviceWorker.controller)
   await page.reload()
   await sheet(page).getByRole('button',{name:'Print label'}).click()
   const d=page.getByRole('dialog',{name:'Print label'})
   const go=d.getByRole('button',{name:'Download PDF'})
   await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Download PDF'&&!b.disabled),null,{timeout:20000})
   await until(page,async()=>!!(await caches.keys().then(async ks=>{for(const k of ks)for(const r of await (await caches.open(k)).keys())if(r.url.includes('Archivo-Bold'))return true})))
   await context.setOffline(true)
   const [download]=await Promise.all([page.waitForEvent('download'),go.click()])
   const pdf=await readFile(await download.path())
   assert.equal(pdf.subarray(0,4).toString(),'%PDF')
   assert.ok(pdf.includes('Archivo'),'the PDF embeds Archivo even though signal dropped after the dialog opened')
   await page.getByText("Labels downloaded. The print will be recorded when you're back online.").waitFor()
   const sent=page.waitForResponse(r=>r.url().includes('labels/printed')&&r.request().method()==='POST')
   await context.setOffline(false)
   await sent
   await page.goto(demo.url+'/#/activity')
   await page.getByText('Printed labels').first().waitFor()
   assert.equal(demo.state.audit.filter(a=>a.action==='labels.printed').length,1,'the server logged one print')
   assert.equal(await page.getByText('Printed labels',{exact:true}).count(),1,'the offline print is logged once')
   console.log('✓ offline print is queued, then logged once when back online')
   await context.close()
  }finally{await browser.close()}
 }
 {
  const browser=await chromium.launch({channel:'chrome'})
  try{
   const {context,page}=await open(browser,'/#/catalogue?tab=location',{...wide,serviceWorkers:'block'},async c=>{await c.route(/\/assets\/labels-.*\.js$/,r=>r.abort())})
   await page.getByRole('button',{name:'Edit Shelf B'}).click()
   await page.getByLabel('Name').fill('Shelf B2')
   await page.getByRole('button',{name:'Save changes'}).click()
   await page.getByText('Updated Shelf B2.').waitFor()
   assert.equal(demo.state.records.find(r=>r.id===ids.shelfB).data.name,'Shelf B2')
   console.log('✓ a failed labels chunk does not stop a save')
   await context.close()
  }finally{await browser.close()}
 }
 console.log('Scan journeys passed.')
}finally{await rm(dir,{recursive:true,force:true});await new Promise(r=>demo.server.close(r))}
process.exit(0)
