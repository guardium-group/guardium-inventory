// Count journeys (part 1): start, choose a location, count, resume, offline, discard. Run against the synthetic demo server. Needs `npm run build` first.
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {startDemoServer} from '../scripts/demo-server.mjs'
import {cameraFile,launchWithCamera} from './fake-camera.mjs'
import {ids,roles} from './fixtures/synthetic.mjs'

const demo=await startDemoServer({port:0})
const dir=await mkdtemp(join(tmpdir(),'count-'))
/** Whether this phone still holds a staff member's saved count: read straight from IndexedDB, not from the banner, which appears only after its own async read. */
const draftStored=(page,staffId)=>page.evaluate(id=>new Promise((ok,fail)=>{const r=indexedDB.open('guardium-checks',1);r.onerror=()=>fail(r.error);r.onsuccess=()=>{const db=r.result,g=db.transaction('local').objectStore('local').get('scan-draft:'+id);g.onsuccess=()=>{db.close();ok(g.result!==undefined)};g.onerror=()=>fail(g.error)}}),staffId)
const block=route=>route.fulfill({contentType:'application/javascript',body:''})
/** Polls an async page check until it returns true. Don't use page.waitForFunction for async checks: it treats the returned promise as truthy and stops at once. */
async function until(page,check,arg,timeout=20000){
 const end=Date.now()+timeout
 while(!(await page.evaluate(check,arg))){if(Date.now()>end)throw new Error('Timed out waiting for: '+check);await page.waitForTimeout(200)}
}
async function open(browser,path='/#/scan',options={},setup,role='issuer'){
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,...options})
 await setup?.(context)
 const page=await context.newPage()
 await page.route('https://challenges.cloudflare.com/**',block)
 demo.reset()
 await page.goto(demo.url+'/__demo?role='+role)
 await page.getByRole('heading',{name:'Overview',level:1}).waitFor()
 await page.goto(demo.url+path)
 return {context,page}
}
const plain=()=>chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream']})
const code=(page,text)=>page.getByLabel('Code',{exact:true}).fill(text).then(()=>page.getByLabel('Code',{exact:true}).press('Enter'))
const countButton=(page,n)=>page.getByRole('button',{name:new RegExp('^Count for .*: '+n+'$')})
async function startBin2(page){
 await page.getByRole('button',{name:'Choose a location instead'}).click()
 await page.getByRole('dialog').getByLabel('Search locations').fill('Bin 2')
 await page.getByRole('dialog').getByRole('button',{name:/Bin 2/}).click()
 await page.getByRole('heading',{name:'Counting Bin 2 · B-02',level:1}).waitFor()
}
/** Bin 2 counted at `n` and open on Review, ready to post. */
async function bin2Review(page,n){
 await startBin2(page)
 await code(page,'UNI-TIE-OS');await countButton(page,1).waitFor()
 await countButton(page,1).click()
 const input=page.getByRole('textbox',{name:/^New count for /});await input.fill(String(n));await input.press('Enter')
 await countButton(page,n).waitFor()
 await page.getByRole('button',{name:'Review',exact:true}).click()
}
const NO_ANSWER="Couldn't reach the server, so this count may or may not have posted. Your list is saved and locked on this phone. Try again when you have signal."
const BATCH='**/api/staff/movements/batch'
try{
 // Count and Receive download on demand, are stored when the app's worker installs, and open offline after a real reload.
 {
  const browser=await plain()
  try{
   // Scan is never opened: index.html lists the screens, so the worker stores them when it installs.
   const {context,page}=await open(browser,'/#/overview',{},undefined,'manager')
   await until(page,()=>!!navigator.serviceWorker.controller)
   const listed=await page.evaluate(async()=>[...(await (await fetch('/')).text()).matchAll(/<link rel="prefetch" href="([^"]+)"/g)].map(m=>m[1]))
   assert.ok(listed.some(f=>/^\/assets\/count-[^/]+\.js$/.test(f))&&listed.some(f=>/^\/assets\/receive-[^/]+\.js$/.test(f)),'index.html lists the screens: '+listed.join(', '))
   await until(page,async files=>{const keys=(await (await caches.open((await caches.keys()).find(k=>k.startsWith('guardium-shell-')))).keys()).map(r=>new URL(r.url).pathname);return files.every(f=>keys.includes(f))},listed)
   const entry=await page.evaluate(async()=>{const html=await (await fetch('/')).text();const src=html.match(/\/assets\/index-[^"]+\.js/)[0];return (await fetch(src)).text()})
   assert.ok(!entry.includes('Count posted')&&!entry.includes('Pick the purchase order for this delivery.'),'Count and Receive are not in the entry bundle')
   // A real offline reload: clear the HTTP cache (Cache Storage stays), leave the page, and load it again through the worker.
   await context.setOffline(true)
   const cdp=await context.newCDPSession(page);await cdp.send('Network.clearBrowserCache')
   await page.goto('about:blank');await page.goto(demo.url+'/#/scan?job=count')
   await page.getByText('Scan the location label to start',{exact:true}).waitFor()
   await page.goto('about:blank');await page.goto(demo.url+'/#/scan?job=receive')
   await page.getByText('Pick the purchase order for this delivery.',{exact:true}).waitFor()
   console.log('✓ Count and Receive load on demand, are stored when the app installs, and open offline after a real reload')
   await context.close()
  }finally{await browser.close()}
 }
 // A screen that can't download says why, and Try again reloads. The worker is blocked, so nothing is stored.
 {
  const browser=await plain()
  try{
   const countFile=/\/assets\/count-[^/]+\.js$/
   const {context,page}=await open(browser,'/#/overview',{serviceWorkers:'block'},c=>c.route(countFile,r=>r.abort()),'manager')
   await context.setOffline(true)
   await page.evaluate(()=>{location.hash='#/scan?job=count'})
   await page.getByText('Count needs one visit with signal before it works offline.',{exact:true}).waitFor()
   assert.equal(await page.getByRole('button',{name:'Try again',exact:true}).count(),1)
   await context.unroute(countFile)
   await context.setOffline(false)
   await page.getByRole('button',{name:'Try again',exact:true}).click()
   await page.getByText('Scan the location label to start',{exact:true}).waitFor()
   assert.equal(await page.getByText('Count needs one visit with signal before it works offline.',{exact:true}).count(),0,'the message is gone after the reload')
   await context.close()
   const blocked=await open(browser,'/#/scan?job=receive',{serviceWorkers:'block'},c=>c.route(/\/assets\/receive-[^/]+\.js$/,r=>r.abort()),'manager')
   await blocked.page.getByText("Couldn't load Receive. Check your signal and try again.",{exact:true}).waitFor()
   console.log('✓ a screen that can\'t download says why, and Try again reloads')
   await blocked.context.close()
  }finally{await browser.close()}
 }
 // Only for inventory staff.
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser,'/#/scan',{},undefined,'buyer')
   await page.getByLabel('Code',{exact:true}).waitFor()
   assert.equal(await page.getByRole('button',{name:'Count',exact:true}).count(),0,'no Count button without inventory')
   await page.goto(demo.url+'/#/scan?job=count')
   await page.getByText('Counting needs the inventory permission.').waitFor()
   console.log('✓ Count is only for inventory staff')
   await context.close()
  }finally{await browser.close()}
 }
 // Start, count, another location, asset-tracked, resume, offline, hidden from others, discard.
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser)
   const btn=page.getByRole('button',{name:'Count',exact:true})
   await btn.waitFor()
   const box=await btn.boundingBox()
   assert.ok(box.height>=44,'job bar button is at least 44 px: '+box.height)
   await btn.click()
   await page.getByRole('heading',{name:'Count a location',level:1}).waitFor()
   await page.getByText('Scan the location label to start').waitFor()
   await code(page,'UNI-TIE-OS')
   await page.getByText('Scan the location label first.').waitFor()
   await startBin2(page)
   await page.getByText(/^1 awaiting inspection is recorded here\. Don't count it: .+ · UNI-SWT-4XL\.$/).waitFor()
   await page.getByText('Scan each item. The same code counts again once it has left the camera\'s view.').waitFor()
   await page.getByText(/^started .+ · saved on this phone$/).waitFor()
   assert.equal(await page.getByText('0 items · 0 units').count(),1)
   await code(page,'UNI-TIE-OS');await countButton(page,1).waitFor()
   await code(page,'UNI-TIE-OS');await countButton(page,2).waitFor()
   await page.getByText('1 item · 2 units').waitFor()
   await countButton(page,2).click()
   const input=page.getByRole('textbox',{name:/^New count for /})
   assert.equal(await input.getAttribute('inputmode'),'numeric')
   await input.fill('5');await input.press('Enter')
   await countButton(page,5).waitFor()
   console.log('✓ start a count of Bin 2, scan twice, type 5')
   // Another location's label.
   await code(page,'B-04')
   const d=page.getByRole('alertdialog',{name:"That's the label for Bin 4 · B-04"})
   await d.waitFor()
   await d.getByText('Finish Bin 2 · B-02 first. Review it and post, then you can count Bin 4 · B-04 straight away.').waitFor()
   await d.getByRole('button',{name:'Review Bin 2 · B-02'}).waitFor()
   await d.getByRole('button',{name:'Keep counting'}).click()
   await d.waitFor({state:'detached'})
   await countButton(page,5).waitFor()
   assert.equal(await page.locator('main li').count(),1,'the list is unchanged')
   console.log('✓ another location shows finish-first and adds nothing')
   // Asset-tracked.
   await code(page,'RH-001')
   await page.getByText("Radio handset is tracked as individual assets, so it isn't counted here.").waitFor()
   assert.equal(await page.locator('main li').count(),1,'nothing added')
   await code(page,'SITE-RHS')
   assert.equal(await page.locator('main li').count(),1,'a serialized item is not added either')
   console.log('✓ asset-tracked items are refused with a message')
   // A barcode linked on another phone is picked up by the re-check.
   const asked=page.waitForRequest(r=>r.url().includes('/api/staff/')&&!!r.headers().authorization);await page.reload()
   const auth=(await asked).headers().authorization
   await page.getByRole('heading',{name:'Counting Bin 2 · B-02',level:1}).waitFor()
   const toque=demo.state.records.find(r=>r.kind==='item'&&r.data.sku==='UNI-TQE-OS')
   const linked=await page.evaluate(async([auth,id])=>(await fetch('/api/staff/items/'+id+'/barcodes',{method:'POST',headers:{'Content-Type':'application/json',Authorization:auth},body:JSON.stringify({code:'0012345678905'})})).status,[auth,toque.id])
   assert.equal(linked,200)
   await code(page,'0012345678905')
   await page.getByRole('button',{name:/^Count for Toque.* · UNI-TQE-OS: 1$/}).waitFor()
   assert.equal(await page.getByRole('dialog',{name:'Link to an item'}).count(),0,'no link sheet for a code another phone linked')
   console.log('✓ a code linked on another phone counts after the re-check')
   // A code nobody uses offers the link sheet.
   await code(page,'NOPE-123')
   const sheetUp=page.getByRole('dialog',{name:'Link to an item'})
   await sheetUp.waitFor()
   await page.keyboard.press('Escape')
   await sheetUp.waitFor({state:'detached'})
   console.log('✓ an unknown code online opens the link sheet')
   // Offline: no re-check and no sheet.
   await context.setOffline(true)
   await code(page,'NOPE-456')
   await page.getByText("That code isn't in the data on this phone. Link it to an item when you're back online.").waitFor()
   assert.equal(await page.getByRole('dialog',{name:'Link to an item'}).count(),0,'no link sheet offline')
   await context.setOffline(false)
   console.log('✓ an unknown code offline shows the message and no sheet')
   // Review stub, from the dialog.
   await code(page,'B-04')
   await page.getByRole('alertdialog').getByRole('button',{name:'Review Bin 2 · B-02'}).click()
   await page.getByRole('heading',{name:'Review count'}).waitFor()
   await page.getByRole('button',{name:'Back to counting'}).click()
   await countButton(page,5).waitFor()
   // Resume after a reload.
   await page.goto(demo.url+'/#/scan')
   await page.reload()
   await page.getByText("Counting Bin 2 · B-02 isn't finished").waitFor()
   await page.getByText(/^2 lines · saved on this phone .+/).waitFor()
   await page.getByRole('button',{name:'Continue'}).click()
   await countButton(page,5).waitFor()
   assert.equal(await draftStored(page,roles.issuer.id),true,'the count is saved on the phone')
   console.log('✓ resume: banner, Continue, same lines')
   // Opens offline, from the saved draft alone.
   await page.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:20000})
   await context.setOffline(true)
   await page.reload()
   await page.getByRole('heading',{name:'Counting Bin 2 · B-02',level:1}).waitFor({timeout:20000})
   await countButton(page,5).waitFor()
   assert.equal(await page.getByText("You’re offline and this device has no inventory data yet.").count(),0)
   await context.setOffline(false)
   console.log('✓ the saved count opens offline')
   // Hidden from others on the same browser context.
   await page.goto(demo.url+'/__demo?role=manager');await page.getByRole('heading',{name:'Overview',level:1}).waitFor()
   await page.goto(demo.url+'/#/scan')
   await page.getByLabel('Code',{exact:true}).waitFor()
   assert.equal(await draftStored(page,roles.issuer.id),true,'the issuer\'s count is still on the phone')
   assert.equal(await draftStored(page,roles.manager.id),false,'the manager has no saved count')
   await page.goto(demo.url+'/#/scan?job=count')
   await page.getByText('Scan the location label to start').waitFor()
   console.log('✓ another staff member does not see the draft')
   // Discard.
   await page.goto(demo.url+'/__demo?role=issuer');await page.getByRole('heading',{name:'Overview',level:1}).waitFor()
   await page.goto(demo.url+'/#/scan')
   await page.getByText("Counting Bin 2 · B-02 isn't finished").waitFor()
   await page.getByRole('button',{name:'Discard'}).click()
   const dd=page.getByRole('alertdialog',{name:'Discard this count?'})
   await dd.getByText('The 2 lines saved on this phone for Bin 2 · B-02 will be deleted.').waitFor()
   await dd.getByRole('button',{name:'Keep it'}).click()
   await dd.waitFor({state:'detached'})
   await page.getByText("Counting Bin 2 · B-02 isn't finished").waitFor()
   await page.getByRole('button',{name:'Discard'}).click()
   await page.getByRole('alertdialog').getByRole('button',{name:'Discard'}).click()
   await page.getByText("isn't finished").waitFor({state:'detached'})
   await page.reload()
   await page.getByLabel('Code',{exact:true}).waitFor()
   assert.equal(await page.getByText("isn't finished").count(),0,'still gone after a reload')
   assert.equal(await draftStored(page,roles.issuer.id),false,'the discarded count is deleted from the phone')
   console.log('✓ discard removes the draft')
   await context.close()
  }finally{await browser.close()}
 }
 // Part 2: review and post, with History and the catalogue afterwards.
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser,'/#/scan?job=count')
   await code(page,'SH-B')
   await page.getByRole('heading',{name:'Counting Shelf B · SH-B',level:1}).waitFor()
   await page.getByText(/^4 awaiting inspection are recorded here/).waitFor()
   const note=await page.getByText(/^4 awaiting inspection are recorded here/).innerText()
   assert.match(note,/UNI-SWT-L \(3\)/,'the note names UNI-SWT-L with 3');assert.match(note,/UNI-JKT-XL \(1\)/,'the note names UNI-JKT-XL with 1')
   await code(page,'UNI-TQE-OS');await countButton(page,1).waitFor()
   await countButton(page,1).click()
   const input=page.getByRole('textbox',{name:/^New count for /});await input.fill('10');await input.press('Enter')
   await countButton(page,10).waitFor()
   await page.getByRole('button',{name:'Review',exact:true}).click()
   await page.getByRole('heading',{name:'Review count',level:1}).waitFor()
   await page.getByText(/^Shelf B · SH-B · 1 item · Compared with stock at .+, when the count started$/).waitFor()
   const row=page.locator('tr',{hasText:'UNI-TQE-OS'})
   const cell=(r,n)=>r.locator('[data-label="'+n+'"]').innerText().then(t=>t.trim())
   assert.equal(await cell(row,'Counted'),'10');assert.equal(await cell(row,'On record'),'9');assert.equal(await cell(row,'Change'),'+1')
   await page.getByText('Not scanned · on record here').waitFor()
   const jkt=page.locator('li',{hasText:'UNI-JKT-XL'});await jkt.getByText('1 on record').waitFor()
   await page.getByText('Changes post as Opening count where nothing has been recorded for that item here before, otherwise as Stock count.').waitFor()
   const post=page.getByRole('button',{name:'Post count'})
   assert.equal(await post.isDisabled(),true,'post is disabled while an item is not scanned')
   await page.getByText('Count or confirm 0 for every item on record first.').waitFor()
   console.log('✓ review shows counted, on record, change, and what is not scanned')
   await jkt.getByRole('button',{name:'Confirm 0'}).click()
   await post.waitFor();await page.waitForFunction(()=>![...document.querySelectorAll('button')].find(b=>b.textContent==='Post count').disabled)
   const jrow=page.locator('tr',{hasText:'UNI-JKT-XL'})
   assert.equal(await cell(jrow,'Counted'),'0 confirmed');assert.equal(await cell(jrow,'Change'),'\u22121')
   assert.equal(await page.getByText('Not scanned · on record here').count(),0)
   assert.equal(await jrow.getByText('1 awaiting inspection, not included').count(),1,'the jacket line says its inspection unit is not included')
   assert.equal(await row.getByText('awaiting inspection').count(),0,'the toque has none awaiting inspection')
   console.log('✓ Confirm 0 enables Post')
   // Offline: the note shows and Post is disabled.
   await context.setOffline(true)
   await page.getByText("You're offline. Your count is saved on this phone. Post it when you're back online. Nothing posts by itself.").waitFor()
   assert.equal(await post.isDisabled(),true)
   await context.setOffline(false)
   await page.waitForFunction(()=>![...document.querySelectorAll('button')].find(b=>b.textContent==='Post count').disabled)
   assert.equal(await page.getByText("You're offline.",{exact:false}).count(),0)
   console.log('✓ offline disables Post, online enables it')
   await post.click()
   await page.getByText('Shelf B · SH-B counted. 1 increase (1 unit), 1 decrease (1 unit). Recorded in Movements.').waitFor()
   await page.getByText('Stock count · +1').waitFor();await page.getByText('Stock count · \u22121').waitFor()
   console.log('✓ post: Posted shows the summary and each line')
   await page.getByRole('button',{name:'Done'}).click()
   await page.getByLabel('Code',{exact:true}).waitFor()
   assert.equal(await page.getByText("isn't finished").count(),0,'the draft is gone')
   await page.reload();await page.getByLabel('Code',{exact:true}).waitFor()
   assert.equal(await page.getByText("isn't finished").count(),0,'still gone after a reload')
   assert.equal(await draftStored(page,roles.issuer.id),false,'the posted count is deleted from the phone')
   await page.goto(demo.url+'/#/catalogue?id='+ids.sku['UNI-TQE-OS'])
   const panel=page.getByRole('dialog')
   await panel.locator('li',{hasText:'Shelf B'}).getByText('10 · 0').waitFor()
   await panel.getByText('Counted in SH-B: 9 → 10 · Stock count').waitFor()
   console.log('✓ the draft is gone; the item shows Shelf B at 10 and the count in History')
   await page.goto(demo.url+'/__demo?role=manager');await page.getByRole('heading',{name:'Overview',level:1}).waitFor()
   await page.goto(demo.url+'/#/activity')
   await page.getByRole('heading',{name:'Activity',level:1}).waitFor()
   await page.getByText('Counted stock').locator('visible=true').first().waitFor()
   await page.getByText('1 increase · 1 decrease').locator('visible=true').first().waitFor()
   console.log('✓ Activity lists the count: Counted stock, 1 increase · 1 decrease')
   await context.close()
  }finally{await browser.close()}
 }
 // Opening count in Bin 4, from a manufacturer barcode on the camera.
 {
  const browser=await launchWithCamera(await cameraFile(dir,[{type:'ean13',value:'4006381333931'}]))
  try{
   // The camera starts only once Bin 4 is chosen. A barcode read before that is refused ("Scan the location label first.") and, still in view, never reads again.
   const {context,page}=await open(browser,'/#/scan?job=count',{},c=>c.addInitScript(()=>{const md=navigator.mediaDevices,real=md.getUserMedia.bind(md);md.getUserMedia=async q=>{while(!window.cameraOn)await new Promise(r=>setTimeout(r,50));return real(q)}}))
   await code(page,'B-04')
   await page.getByRole('heading',{name:'Counting Bin 4 · B-04',level:1}).waitFor()
   await page.getByText(/^2 awaiting inspection are recorded here/).waitFor()
   await page.evaluate(()=>{window.cameraOn=true})
   const line=page.getByRole('button',{name:/^Count for .*UNI-LSS-M: 1$/})
   await line.waitFor({timeout:20000})
   await page.waitForTimeout(2000)
   await line.waitFor()
   await page.getByRole('button',{name:'Review',exact:true}).click()
   await page.getByRole('heading',{name:'Review count',level:1}).waitFor()
   assert.equal(await page.getByText('Not scanned · on record here').count(),0,'the cap has 0 available')
   await page.getByRole('button',{name:'Post count'}).click()
   await page.getByText('Opening count · +1').waitFor()
   console.log('✓ opening count: a manufacturer barcode counts once and posts as Opening count')
   await context.close()
  }finally{await browser.close()}
 }
 // Stock changed during the count (Bin 2), then recount.
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser,'/#/scan?job=count')
   await startBin2(page)
   await code(page,'UNI-TIE-OS');await countButton(page,1).waitFor()
   await countButton(page,1).click()
   const input=page.getByRole('textbox',{name:/^New count for /});await input.fill('3');await input.press('Enter')
   await countButton(page,3).waitFor()
   const asked=page.waitForRequest(r=>r.url().includes('/api/staff/')&&!!r.headers().authorization);await page.reload()
   const auth=(await asked).headers().authorization
   await page.getByRole('heading',{name:'Counting Bin 2 · B-02',level:1}).waitFor()
   const decrease=()=>page.evaluate(async([auth,item,location])=>(await fetch('/api/staff/movements',{method:'POST',headers:{'Content-Type':'application/json',Authorization:auth},body:JSON.stringify({id:crypto.randomUUID(),kind:'decrease',item,location,quantity:1,reason:'Damaged'})})).status,[auth,ids.sku['UNI-TIE-OS'],ids.bin2])
   assert.equal(await decrease(),200)
   await page.getByRole('button',{name:'Review',exact:true}).click()
   await page.getByRole('button',{name:'Post count'}).click()
   await page.getByText(/^Nothing was posted\. Stock of .*UNI-TIE-OS in Bin 2 · B-02 changed while you were counting \(1 decreased at .+\)\. Recount that item, then post again\.$/).waitFor()
   const row=page.locator('tr',{hasText:'UNI-TIE-OS'})
   await row.getByText('2 now').waitFor();await row.getByRole('button',{name:'Recount'}).waitFor()
   assert.equal(await row.locator('[data-label="Change"]').innerText().then(t=>t.trim()),'?')
   assert.equal(await page.getByRole('button',{name:'Post count'}).isDisabled(),true,'a stale line blocks Post')
   console.log('✓ a stock change during the count is refused, and the stale row shows Recount')
   await row.getByRole('button',{name:'Recount'}).click()
   await page.getByRole('heading',{name:'Counting Bin 2 · B-02',level:1}).waitFor()
   assert.equal(await page.locator('main li').count(),0,'the recounted line is gone')
   await page.getByRole('button',{name:'Review',exact:true}).click()
   await page.locator('li',{hasText:'UNI-TIE-OS'}).getByText('2 on record').waitFor()
   await page.getByRole('button',{name:'Count it'}).click()
   await code(page,'UNI-TIE-OS');await countButton(page,1).waitFor()
   await countButton(page,1).click()
   const again=page.getByRole('textbox',{name:/^New count for /});await again.fill('2');await again.press('Enter')
   await countButton(page,2).waitFor()
   await page.getByRole('button',{name:'Review',exact:true}).click()
   await page.getByRole('button',{name:'Post count'}).click()
   await page.getByText('Bin 2 · B-02 counted. Nothing changed, so no movements were recorded.').waitFor()
   console.log('✓ Recount, count again, post: nothing changed')
   // A scan of a stale item counts from scratch, never on top of the old figure.
   await page.getByRole('button',{name:'Count the next location'}).click()
   await startBin2(page)
   await code(page,'UNI-TIE-OS');await countButton(page,1).waitFor()
   await countButton(page,1).click()
   const third=page.getByRole('textbox',{name:/^New count for /});await third.fill('4');await third.press('Enter')
   await countButton(page,4).waitFor()
   assert.equal(await decrease(),200)
   await page.getByRole('button',{name:'Review',exact:true}).click()
   await page.getByRole('button',{name:'Post count'}).click()
   await page.getByText(/^Nothing was posted\. Stock of .*UNI-TIE-OS in Bin 2/).waitFor()
   await page.getByRole('button',{name:'Back to counting'}).click()
   await code(page,'UNI-TIE-OS');await countButton(page,1).waitFor()
   console.log('✓ scanning a stale item counts it from scratch')
   // A typed figure on a stale line is a fresh count: the line is flagged, and Post opens up.
   assert.equal(await decrease(),200)
   await page.getByRole('button',{name:'Review',exact:true}).click()
   await page.getByRole('button',{name:'Post count'}).click()
   await page.getByText(/^Nothing was posted\. Stock of .*UNI-TIE-OS in Bin 2/).waitFor()
   const stale=page.locator('tr',{hasText:'UNI-TIE-OS'})
   await stale.getByText('0 now').waitFor()
   assert.equal(await page.getByRole('button',{name:'Post count'}).isDisabled(),true,'a stale line blocks Post')
   await page.getByText('Recount the items whose stock changed first.').waitFor()
   await page.getByRole('button',{name:'Back to counting'}).click()
   await page.locator('li',{hasText:'UNI-TIE-OS'}).getByText('Stock changed: count it again').waitFor()
   const staleCount=page.getByRole('button',{name:/^Count for .*UNI-TIE-OS: /})
   await staleCount.click()
   const blank=page.getByRole('textbox',{name:/^New count for /})
   assert.equal(await blank.inputValue(),'','the editor opens empty on a stale line')
   await blank.press('Escape')
   await page.locator('li',{hasText:'UNI-TIE-OS'}).getByText('Stock changed: count it again').waitFor()
   await staleCount.click()
   assert.equal(await page.getByRole('textbox',{name:/^New count for /}).inputValue(),'')
   await page.getByRole('textbox',{name:/^New count for /}).blur()
   await page.getByRole('textbox',{name:/^New count for /}).waitFor({state:'detached'})
   await page.locator('li',{hasText:'UNI-TIE-OS'}).getByText('Stock changed: count it again').waitFor()
   assert.equal(await page.getByText('Enter a whole number from 0 to 1,000,000.').count(),0,'leaving it empty is not an error')
   console.log('✓ the editor on a stale line starts empty; Escape or leaving it empty keeps the line stale')
   await staleCount.click()
   const fresh=page.getByRole('textbox',{name:/^New count for /});await fresh.fill('0');await fresh.press('Enter')
   await countButton(page,0).waitFor()
   assert.equal(await page.getByText('Stock changed: count it again').count(),0,'a typed figure clears the note')
   await page.getByRole('button',{name:'Review',exact:true}).click()
   const typed=page.locator('tr',{hasText:'UNI-TIE-OS'})
   await typed.getByText('0 now').waitFor({state:'detached'})
   assert.notEqual(await typed.locator('[data-label="Change"]').innerText().then(t=>t.trim()),'?')
   assert.equal(await page.getByRole('button',{name:'Post count'}).isEnabled(),true,'a typed figure opens Post')
   console.log('✓ a typed figure on a stale line recounts it and Post opens')
   await context.close()
  }finally{await browser.close()}
 }
 // No answer: the list locks, survives a reload, and Try again posts it.
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser,'/#/scan?job=count')
   await startBin2(page)
   await code(page,'UNI-TIE-OS');await countButton(page,1).waitFor()
   await countButton(page,1).click()
   const input=page.getByRole('textbox',{name:/^New count for /});await input.fill('3');await input.press('Enter')
   await countButton(page,3).waitFor()
   await page.getByRole('button',{name:'Review',exact:true}).click()
   const none="Couldn't reach the server, so this count may or may not have posted. Your list is saved and locked on this phone. Try again when you have signal."
   await page.route('**/api/staff/movements/batch',r=>r.abort())
   await page.getByRole('button',{name:'Post count'}).click()
   await page.getByText(none).waitFor()
   await page.unroute('**/api/staff/movements/batch')
   assert.equal(await page.getByRole('button',{name:/^Count for /}).count(),0,'no count buttons')
   assert.equal(await page.getByRole('button',{name:'Confirm 0'}).count(),0,'no Confirm 0')
   await page.reload()
   await page.getByText(none).waitFor()
   assert.equal(await page.getByRole('button',{name:/^Count for /}).count(),0,'still read-only after a reload')
   await page.getByRole('button',{name:'Discard'}).waitFor()
   await page.getByRole('button',{name:'Try again'}).click()
   await page.getByText('Bin 2 · B-02 counted. Nothing changed, so no movements were recorded.').waitFor()
   console.log('✓ no answer locks the list, survives a reload, and Try again posts it')
   await context.close()
  }finally{await browser.close()}
 }
 // Lost answer: the server gets the count, the reply never arrives.
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser,'/#/scan?job=count')
   await bin2Review(page,4)
   const tie=ids.sku['UNI-TIE-OS'],stockOf=()=>demo.state.stock.find(r=>r.item===tie&&r.location===ids.bin2)?.available
   const [moves0,stock0]=[demo.state.movements.length,stockOf()]
   await page.route(BATCH,async r=>{await r.fetch();await r.abort()})
   await page.getByRole('button',{name:'Post count'}).click()
   await page.getByText(NO_ANSWER).waitFor()
   assert.equal(demo.state.movements.length,moves0+1,'the server recorded the count')
   assert.equal(stockOf(),stock0+1)
   await page.reload()
   await page.getByText(NO_ANSWER).waitFor()
   await page.unroute(BATCH)
   await page.goto(demo.url+'/#/scan')
   await page.getByText('Counting Bin 2 · B-02 may already have posted').waitFor()
   await page.getByText(/^1 line · sent .+, no answer yet$/).waitFor()
   await page.getByRole('button',{name:'Discard'}).click()
   await page.getByRole('alertdialog').getByText('This count may already have posted. Discarding removes it from this phone only.').waitFor()
   await page.getByRole('alertdialog').getByRole('button',{name:'Keep it'}).click()
   await page.getByRole('button',{name:'Continue'}).click()
   await page.getByText(NO_ANSWER).waitFor()
   await page.getByRole('button',{name:'Try again'}).click()
   await page.getByText('Bin 2 · B-02 counted. 1 increase (1 unit). Recorded in Movements.').waitFor()
   await page.getByText('Stock count · +1').waitFor()
   assert.equal(demo.state.movements.length,moves0+1,'the retry posted nothing more')
   assert.equal(stockOf(),stock0+1,'the stock is unchanged by the retry')
   console.log('✓ a lost answer stays locked through a reload; Try again shows the same figures and posts nothing twice')
   await context.close()
  }finally{await browser.close()}
 }
 // Reload mid-post: the request never reached the server, and the list is still locked.
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser,'/#/scan?job=count')
   await bin2Review(page,4)
   const moves0=demo.state.movements.length
   await page.route(BATCH,()=>{})
   await page.getByRole('button',{name:'Post count'}).click()
   const wait=page.getByText('Posting the count…');await wait.waitFor()
   for(const name of ['Back to counting','Post count'])assert.equal(await page.getByRole('button',{name}).count(),0,name+' is gone while posting')
   await page.unroute(BATCH)
   await page.reload()
   await page.getByText(NO_ANSWER).waitFor()
   assert.equal(demo.state.movements.length,moves0,'nothing was posted on the server')
   await page.getByRole('button',{name:'Try again'}).click()
   await page.getByText('Bin 2 · B-02 counted. 1 increase (1 unit). Recorded in Movements.').waitFor()
   assert.equal(demo.state.movements.length,moves0+1)
   console.log('✓ a reload mid-post comes back locked; Try again posts it')
   await context.close()
  }finally{await browser.close()}
 }
 // Server errors: a 5xx may follow a commit, so the list stays locked whatever the body (Cloudflare's HTML 502, or the worker's JSON 500).
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser,'/#/scan?job=count')
   await bin2Review(page,4)
   const moves0=demo.state.movements.length
   let hits=0
   const settled=async n=>{for(let i=0;i<200;i++){if(hits===n&&await page.getByRole('button',{name:'Try again'}).isEnabled({timeout:100}).catch(()=>false)&&await page.getByText(NO_ANSWER).isVisible())return;await page.waitForTimeout(50)}throw new Error('no settled locked view after answer '+n)}
   await page.route(BATCH,r=>{hits++;return r.fulfill({status:502,contentType:'text/html',body:'<html><body>502 Bad gateway</body></html>'})})
   await page.getByRole('button',{name:'Post count'}).click()
   await settled(1)
   await page.reload()
   await page.getByText(NO_ANSWER).waitFor()
   assert.equal(await page.getByRole('button',{name:'Post count'}).count(),0,'a 502 leaves the list locked after a reload')
   await page.unroute(BATCH)
   await page.route(BATCH,r=>{hits++;return r.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'Something went wrong'})})})
   await page.getByRole('button',{name:'Try again'}).click()
   await settled(2)
   assert.equal(await page.getByRole('button',{name:'Post count'}).count(),0,'a JSON 500 leaves the list locked')
   assert.equal(await page.getByRole('button',{name:'Back to counting'}).count(),0,'no way back to editing after a 500')
   assert.equal(demo.state.movements.length,moves0,'neither error reached the server')
   await page.unroute(BATCH)
   await page.getByRole('button',{name:'Try again'}).click()
   await page.getByText('Bin 2 · B-02 counted. 1 increase (1 unit). Recorded in Movements.').waitFor()
   assert.equal(demo.state.movements.length,moves0+1,'Try again posts once')
   console.log('✓ a 502 or a 500 keeps the list locked, also after a reload; Try again posts it once')
   await context.close()
  }finally{await browser.close()}
 }
 // A code still being checked holds Review back.
 {
  const browser=await plain()
  try{
   const {context,page}=await open(browser,'/#/scan?job=count')
   await startBin2(page)
   await code(page,'UNI-TIE-OS');await countButton(page,1).waitFor()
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
 // Camera: the QR of B-02 starts a count of Bin 2.
 {
  const browser=await launchWithCamera(await cameraFile(dir,[{type:'qr',value:'B-02'}]))
  try{
   const {context,page}=await open(browser,'/#/scan?job=count')
   await page.getByRole('heading',{name:'Counting Bin 2 · B-02',level:1}).waitFor({timeout:20000})
   console.log('✓ the camera starts a count of Bin 2')
   await context.close()
  }finally{await browser.close()}
 }
 console.log('Count journeys passed.')
}finally{await rm(dir,{recursive:true,force:true});await new Promise(r=>demo.server.close(r))}
process.exit(0)
