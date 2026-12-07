// Captures the redesigned screens with synthetic data at desktop and phone sizes.
// Usage: npm run build && node scripts/screenshots.mjs [outDir]
import {mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright'
import {startDemoServer} from './demo-server.mjs'
import {ids} from '../tests/fixtures/synthetic.mjs'

const out=resolve(process.argv[2]||'screenshots')
await mkdir(out,{recursive:true})
const sizes={desktop:{width:1440,height:900},phone:{width:390,height:844}}
const demo=await startDemoServer({port:0})
const browser=await chromium.launch({channel:'chrome',headless:true})
const shots=[
 ['overview','#/overview'],
 ['catalogue','#/catalogue'],
 ['catalogue-item','#/catalogue?id='+ids.sku['UNI-JKT-XL']],
 ['requests','#/requests?status=pending'],
 ['request-detail','#/requests?status=pending&id='+ids.request.jordan],
 ['people','#/people'],
 ['people-detail','#/people?id='+ids.emp.jordan],
 ['settings','#/settings'],
]
try{
 for(const [device,viewport] of Object.entries(sizes)){
  const context=await browser.newContext({viewport,deviceScaleFactor:device==='phone'?2:1,isMobile:device==='phone',hasTouch:device==='phone'})
  const page=await context.newPage()
  await page.goto(demo.url+'/__demo?role=manager')
  await page.getByRole('heading',{name:'Overview',level:1}).waitFor()
  for(const [name,hash] of shots){
   await page.goto(demo.url+'/'+hash)
   await page.locator('h1').first().waitFor({state:'attached'});if(hash.includes('id='))await page.getByRole('dialog').waitFor()
   await page.waitForLoadState('networkidle')
   await page.evaluate(()=>document.fonts.ready)
   await page.waitForTimeout(250)
   await page.screenshot({path:`${out}/${device}-${name}.png`})
   console.log('captured',device,name)
  }
  const anon=await browser.newContext({viewport,deviceScaleFactor:device==='phone'?2:1,isMobile:device==='phone',hasTouch:device==='phone'})
  const p2=await anon.newPage()
  for(const [name,path,heading] of [['signin','/','Staff sign-in'],['request','/request','Request your uniform.']]){
   await p2.goto(demo.url+path);await p2.getByRole('heading',{name:heading}).waitFor();await p2.evaluate(()=>document.fonts.ready);await p2.waitForTimeout(250)
   await p2.screenshot({path:`${out}/${device}-${name}.png`});console.log('captured',device,name)
  }
  await anon.close();await context.close()
 }
}finally{await browser.close();demo.server.close()}
console.log('Screenshots in',out)
