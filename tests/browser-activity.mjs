// Activity log journeys against the synthetic demo server (no real services): edit an item and an employee,
// find the entries in Activity, filter, open the entry panel, read History on the item panel, and check the issuer's limits.
// Runs at desktop and phone sizes. Needs `npm run build` first.
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {chromium} from 'playwright'
import {startDemoServer} from '../scripts/demo-server.mjs'
import {ids} from './fixtures/synthetic.mjs'

const demo=await startDemoServer({port:0})
const browser=await chromium.launch({channel:'chrome',headless:true})
const block=route=>route.fulfill({contentType:'application/javascript',body:''})
// Set SCREENSHOTS=<dir> to save a screenshot when a step fails.
const shots=process.env.SCREENSHOTS
if(shots)await mkdir(shots,{recursive:true})
const sizes=[['desktop',{width:1440,height:900},false],['phone',{width:390,height:844},true]]
const cap=ids.sku['UNI-CAP-OS']
try{
 for(const [device,viewport,touch] of sizes){
  demo.reset()
  const context=await browser.newContext({viewport,isMobile:touch,hasTouch:touch,deviceScaleFactor:touch?2:1})
  await context.addInitScript(()=>{window.__csp=[];addEventListener('securitypolicyviolation',e=>window.__csp.push(e.violatedDirective+' '+e.blockedURI))})
  const page=await context.newPage()
  await page.route('https://challenges.cloudflare.com/**',block)
  const step=async(name,fn)=>{try{await fn()}catch(e){if(shots){await page.screenshot({path:`${shots}/activity-fail-${device}-${name}.png`}).catch(()=>undefined);console.error(`✗ ${device} ${name}: screenshot ${shots}/activity-fail-${device}-${name}.png`)}else console.error(`✗ ${device} ${name}`);throw e}}
  const rowOf=text=>page.locator(touch?'main li':'main tbody tr').filter({hasText:text})
  const entryPanel=()=>page.getByRole('dialog')
  await page.goto(demo.url+'/__demo?role=manager')
  await page.getByRole('heading',{name:'Overview',level:1}).waitFor()

  let oldThreshold,newThreshold
  await step('1-edit-and-filter',async()=>{
   // 1. Edit the Cap's threshold in Catalogue.
   await page.goto(demo.url+'/#/catalogue?edit='+cap)
   const form=page.getByRole('dialog',{name:'Edit Cap'})
   const field=form.getByLabel('Low stock threshold')
   await field.waitFor()
   oldThreshold=Number(await field.inputValue())
   newThreshold=oldThreshold+2
   await field.fill(String(newThreshold))
   await form.getByRole('button',{name:'Save changes'}).click()
   await page.getByText('Updated Cap.').waitFor()
   // Activity shows it, and the kind filter hides it again.
   await page.goto(demo.url+'/#/activity')
   await page.getByRole('heading',{name:'Activity',level:1}).waitFor()
   const change=`Threshold: ${oldThreshold} → ${newThreshold}`
   const edit=rowOf(change)
   await edit.first().waitFor()
   assert.match(await edit.first().innerText(),/edited an item/i,'the entry reads "Edited an item"')
   assert.equal(await edit.count(),1)
   await page.getByLabel('Kind of change').selectOption({label:'Stock'})
   await page.waitForURL(/type=stock/)
   await edit.first().waitFor({state:'detached'})
   assert.equal(await edit.count(),0,'the edit disappears under the Stock filter')
   await page.getByRole('button',{name:'Clear filters'}).click()
   await edit.first().waitFor()
   assert.equal(await page.getByLabel('Kind of change').inputValue(),'','filter cleared')
  })

  await step('2-entry-panel',async()=>{
   // 2. The entry panel shows the change, the record and when it can be removed.
   await rowOf(`Threshold: ${oldThreshold} → ${newThreshold}`).first().click()
   const panel=entryPanel()
   await panel.waitFor()
   const text=await panel.innerText()
   assert.match(text,new RegExp(`Threshold: ${oldThreshold} → ${newThreshold}`),'panel shows the change')
   assert.match(text,/Cap/,'panel shows the record')
   assert.match(text,/Can be removed from \S+/,'panel shows the removal date')
   assert.match(text,/K\. Osei/,'panel shows who')
   await page.keyboard.press('Escape')
   await panel.waitFor({state:'detached'})
  })

  await step('3-employee-name-hidden',async()=>{
   // 3. Renaming an employee logs "Name changed" without either name.
   const oldName='Jordan Avery',newName='Jordan Averill'
   await page.goto(demo.url+'/#/people?edit='+ids.emp.jordan)
   const form=page.getByRole('dialog',{name:'Edit Jordan Avery'})
   const name=form.getByLabel('Name',{exact:true})
   await name.waitFor()
   assert.equal(await name.inputValue(),oldName)
   await name.fill(newName)
   await form.getByRole('button',{name:'Save changes'}).click()
   await page.getByText('Updated '+newName+'.').waitFor()
   await page.goto(demo.url+'/#/activity')
   await page.getByRole('heading',{name:'Activity',level:1}).waitFor()
   const row=rowOf('Name changed')
   await row.first().waitFor()
   const rowText=await row.first().innerText()
   assert.ok(!rowText.includes('Jordan'),'the row has no employee name: '+rowText)
   await row.first().click()
   const panel=entryPanel()
   await panel.waitFor()
   const panelText=await panel.innerText()
   assert.match(panelText,/Name changed/)
   assert.ok(!panelText.includes(oldName)&&!panelText.includes(newName),'the entry panel has no employee name: '+panelText)
   await page.keyboard.press('Escape')
   await panel.waitFor({state:'detached'})
  })

  await step('4-history-view-all',async()=>{
   // 4. History on the item panel shows the edit "by K. Osei"; View all opens Activity filtered to the item.
   await page.goto(demo.url+'/#/catalogue?id='+cap)
   const item=page.getByRole('dialog',{name:/Cap/})
   await item.waitFor()
   const line=item.getByText(`Edited an item · Threshold: ${oldThreshold} → ${newThreshold} · by K. Osei`)
   await line.waitFor()
   await item.getByRole('link',{name:'View all'}).click()
   await page.getByRole('heading',{name:'Activity',level:1}).waitFor()
   assert.match(page.url(),new RegExp('#/activity\\?record='+cap))
   await page.getByText(/Filtered to Cap/).waitFor()
   await rowOf(`Threshold: ${oldThreshold} → ${newThreshold}`).first().waitFor()
   assert.equal(await rowOf('Name changed').count(),0,'other records are filtered out')
  })

  if(touch){
   await step('phone-layout',async()=>{
    await page.goto(demo.url+'/#/activity')
    await rowOf('Edited an item').first().waitFor()
    assert.equal(await page.locator('main table').isVisible(),false,'the table is hidden on a phone')
    assert.ok(await page.locator('main li button').first().isVisible(),'the phone list is shown')
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)<=1,'no sideways scroll')
   })
  }
  assert.deepEqual(await page.evaluate(()=>window.__csp),[],'no Content-Security-Policy violations')
  await context.close()
  console.log(`✓ ${device}: item edit → Activity → Stock filter → entry panel → employee name hidden → History → View all${touch?' → list layout':''}`)
 }

 // 5. Issuer (no admin): no Activity menu entry, #/activity falls back to Overview, History has no View all.
 demo.reset()
 const context=await browser.newContext({viewport:{width:1440,height:900}})
 await context.addInitScript(()=>{window.__csp=[];addEventListener('securitypolicyviolation',e=>window.__csp.push(e.violatedDirective+' '+e.blockedURI))})
 const page=await context.newPage()
 await page.route('https://challenges.cloudflare.com/**',block)
 try{
  await page.goto(demo.url+'/__demo?role=issuer')
  await page.getByRole('heading',{name:'Overview',level:1}).waitFor()
  assert.equal(await page.getByRole('complementary',{name:'Sidebar'}).getByRole('link',{name:'Activity'}).count(),0,'no Activity menu entry')
  await page.goto(demo.url+'/#/activity')
  await page.getByRole('heading',{name:'Overview',level:1}).waitFor()
  assert.equal(await page.getByRole('heading',{name:'Activity',level:1}).count(),0,'#/activity falls back to Overview')
  await page.goto(demo.url+'/#/catalogue?id='+cap)
  const item=page.getByRole('dialog',{name:/Cap/})
  await item.waitFor()
  await item.getByText('History',{exact:true}).waitFor()
  await item.getByText(/by /).first().waitFor()
  assert.match(await item.innerText(),/Issued|Received|Returned|Adjusted|Moved|Lost|Damaged/,'History shows movement lines')
  assert.equal(await item.getByRole('link',{name:'View all'}).count(),0,'no View all for the issuer')
 }catch(e){if(shots){await page.screenshot({path:`${shots}/activity-fail-issuer.png`}).catch(()=>undefined);console.error(`✗ issuer: screenshot ${shots}/activity-fail-issuer.png`)}else console.error('✗ issuer');throw e}
 // 6. No CSP violations.
 assert.deepEqual(await page.evaluate(()=>window.__csp),[],'no Content-Security-Policy violations')
 await context.close()
 console.log('✓ issuer: no Activity entry, #/activity falls back to Overview, History shows movements and no View all')
}finally{
 await browser.close()
 demo.server.close()
}
console.log('Activity journeys passed.')
