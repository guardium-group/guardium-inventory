// Count journeys (part 1): start, choose a location, count, resume, offline, discard. Run against the synthetic demo server. Needs `npm run build` first.
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {startDemoServer} from '../scripts/demo-server.mjs'
import {cameraFile,launchWithCamera} from './fake-camera.mjs'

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
   await page.getByText(/^1 line · saved on this phone .+/).waitFor()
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
   await dd.getByText('The 1 line saved on this phone for Bin 2 · B-02 will be deleted.').waitFor()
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
 console.log('Count journeys (part 1) passed.')
}finally{await rm(dir,{recursive:true,force:true});await new Promise(r=>demo.server.close(r))}
process.exit(0)
