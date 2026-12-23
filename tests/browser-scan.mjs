// Scan page journeys against the synthetic demo server, served under the real production CSP (public/_headers).
// Covers: the zxing engine under the policy and offline, a blocked camera with typing, no torch button, photo, and Code 128. Needs `npm run build` first.
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {startDemoServer} from '../scripts/demo-server.mjs'
import {cameraFile,photoFile,launchWithCamera} from './fake-camera.mjs'

const demo=await startDemoServer({port:0})
const dir=await mkdtemp(join(tmpdir(),'scan-'))
const block=route=>route.fulfill({contentType:'application/javascript',body:''})
async function open(browser,path='/#/scan'){
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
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
   await page.evaluate(()=>navigator.serviceWorker.ready)
   await context.setOffline(true)
   assert.equal(await page.evaluate(async u=>(await fetch(u)).status,wasm[0]),200,'the .wasm is served offline by the service worker')
   console.log('✓ engine under the real CSP, no torch, wasm offline')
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
 console.log('Scan journeys passed.')
}finally{await rm(dir,{recursive:true,force:true});await new Promise(r=>demo.server.close(r))}
process.exit(0)
