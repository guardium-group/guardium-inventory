// Scan page journeys against the synthetic demo server, served under the real production CSP (public/_headers).
// Covers: the zxing engine under the policy and offline, a blocked camera with typing, no torch button, photo, and Code 128. Needs `npm run build` first.
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {startDemoServer} from '../scripts/demo-server.mjs'
import {ids} from './fixtures/synthetic.mjs'
import {cameraFile,photoFile,launchWithCamera} from './fake-camera.mjs'

const demo=await startDemoServer({port:0})
const dir=await mkdtemp(join(tmpdir(),'scan-'))
const block=route=>route.fulfill({contentType:'application/javascript',body:''})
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
   const wasm=[];page.on('response',r=>{if(r.url().endsWith('.wasm'))wasm.push(r.url())})
   await page.getByRole('heading',{name:'Scan',level:1}).waitFor()
   await sheet(page).getByText('Bin 2').first().waitFor({timeout:20000})
   assert.equal(await page.getByRole('button',{name:/torch/i}).count(),0,'no torch on the fake camera')
   assert.deepEqual(await page.evaluate(()=>window.__csp),[],'no securitypolicyviolation')
   assert.deepEqual(messages.filter(m=>/Content Security Policy|Refused/.test(m)),[],'no CSP console messages')
   assert.equal(wasm.length,1,'the .wasm came from our own origin: '+wasm)
   assert.ok(wasm[0].startsWith(demo.url+'/assets/'),wasm[0])
   await page.waitForFunction(async u=>!!navigator.serviceWorker.controller&&!!(await caches.match(u)),wasm[0],{timeout:20000})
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
 console.log('Scan journeys passed.')
}finally{await rm(dir,{recursive:true,force:true});await new Promise(r=>demo.server.close(r))}
process.exit(0)
