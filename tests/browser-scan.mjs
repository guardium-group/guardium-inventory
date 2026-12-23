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
async function open(browser,path='/#/scan',options={},setup){
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,...options})
 await setup?.(context)
 await context.addInitScript(()=>{window.__csp=[];addEventListener('securitypolicyviolation',e=>window.__csp.push(e.violatedDirective+' '+e.blockedURI))})
 const page=await context.newPage(),messages=[]
 page.on('console',m=>messages.push(m.text()))
 await page.route('https://challenges.cloudflare.com/**',block)
 demo.reset()
 await page.goto(demo.url+'/__demo?role=manager')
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
   await page.evaluate(()=>navigator.serviceWorker.ready);await page.waitForFunction(async()=>(await caches.keys()).length&&(await (await caches.open((await caches.keys())[0])).keys()).some(r=>r.url.includes('wasm')),null,{timeout:20000})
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
 console.log('Scan journeys passed.')
}finally{await rm(dir,{recursive:true,force:true});await new Promise(r=>demo.server.close(r))}
process.exit(0)
