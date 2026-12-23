// Count journeys (part 1): start, choose a location, count, resume, offline, discard. Run against the synthetic demo server. Needs `npm run build` first.
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {startDemoServer} from '../scripts/demo-server.mjs'
import {cameraFile,launchWithCamera} from './fake-camera.mjs'
import {ids} from './fixtures/synthetic.mjs'

const demo=await startDemoServer({port:0})
const dir=await mkdtemp(join(tmpdir(),'count-'))
const block=route=>route.fulfill({contentType:'application/javascript',body:''})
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
try{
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
   await page.getByText('1 awaiting inspection is recorded here. Don\'t count it.').waitFor()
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
   assert.equal(await page.getByText("isn't finished").count(),0,'the manager does not see the issuer\'s draft')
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
   await page.goto(demo.url+'/#/catalogue?id='+ids.sku['UNI-TQE-OS'])
   const panel=page.getByRole('dialog')
   await panel.locator('li',{hasText:'Shelf B'}).getByText('10 · 0').waitFor()
   await panel.getByText('Counted in SH-B: 9 → 10 · Stock count').waitFor()
   console.log('✓ the draft is gone; the item shows Shelf B at 10 and the count in History')
   await context.close()
  }finally{await browser.close()}
 }
 // Opening count in Bin 4, from a manufacturer barcode on the camera.
 {
  const browser=await launchWithCamera(await cameraFile(dir,[{type:'ean13',value:'4006381333931'}]))
  try{
   const {context,page}=await open(browser,'/#/scan?job=count')
   await code(page,'B-04')
   await page.getByRole('heading',{name:'Counting Bin 4 · B-04',level:1}).waitFor()
   await page.getByText(/^2 awaiting inspection are recorded here/).waitFor()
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
