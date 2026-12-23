// End-to-end walkthrough against the synthetic demo server (no real services):
// find a pending request → check stock for the requested size → approve (stock unchanged) → record handover (stock deducted).
// Runs at desktop and phone sizes, then checks keyboard navigation and focus. Needs `npm run build` first.
import assert from 'node:assert/strict'
import {chromium} from 'playwright'
import {startDemoServer} from '../scripts/demo-server.mjs'
import {ids} from './fixtures/synthetic.mjs'

const demo=await startDemoServer({port:0})
const browser=await chromium.launch({channel:'chrome',headless:true})
const balance=(sku,location)=>demo.state.stock.find(s=>s.item===ids.sku[sku]&&s.location===location)?.available??0
const request=()=>demo.state.records.find(r=>r.id===ids.request.jordan)
const block=route=>route.fulfill({contentType:'application/javascript',body:''})
const sizes=[['desktop',{width:1440,height:900},false],['phone',{width:390,height:844},true]]
try{
 for(const [device,viewport,touch] of sizes){
  demo.reset()
  const context=await browser.newContext({viewport,isMobile:touch,hasTouch:touch,deviceScaleFactor:touch?2:1})
  await context.addInitScript(()=>{window.__csp=[];addEventListener('securitypolicyviolation',e=>window.__csp.push(e.violatedDirective+' '+e.blockedURI))})
  const page=await context.newPage()
  await page.route('https://challenges.cloudflare.com/**',block)
  await page.goto(demo.url+'/__demo?role=manager')
  await page.getByRole('heading',{name:'Overview',level:1}).waitFor()

  // 1. Overview metric opens the filtered queue.
  await page.getByRole('link',{name:/Pending requests/}).click()
  await page.getByRole('heading',{name:'Uniform requests',level:1}).waitFor()
  assert.match(page.url(),/#\/requests\?status=pending/)
  assert.equal(await page.getByRole('button',{name:'Pending',pressed:true}).count(),1,'Pending filter is active')

  // 2. Oldest pending request opens in the detail panel with the employee match and stock per size.
  await page.getByRole('button',{name:/Jordan Avery/}).first().click()
  const panel=page.getByRole('dialog',{name:/Jordan Avery/})
  await panel.waitFor()
  assert.equal(await panel.getByRole('radio',{name:/Jordan Avery.*#1042.*Exact match/}).isChecked(),true,'exact employee match is preselected')
  const shirt=panel.locator('tr',{hasText:'UNI-LSS-M'})
  assert.match(await shirt.innerText(),/Black long-sleeve shirt[\s\S]*M[\s\S]*2[\s\S]*14/,'requested size shows 14 available')
  assert.match(await panel.locator('tr',{hasText:'UNI-SWT-L'}).innerText(),/Short 1/,'out-of-stock size is flagged')
  await panel.getByText('Approving doesn’t reserve or deduct stock.').waitFor()

  // 3. Approval leaves stock available.
  const before=balance('UNI-LSS-M',ids.mainRoom)
  await panel.getByRole('button',{name:'Approve request'}).click()
  await page.getByText('Request approved. Stock is unchanged until handover.').waitFor()
  // The confirmation must not cover the next action.
  const overlap=(a,b)=>a&&b&&a.x<b.x+b.width&&b.x<a.x+a.width&&a.y<b.y+b.height&&b.y<a.y+a.height
  assert.ok(!overlap(await page.getByText('Request approved. Stock is unchanged until handover.').boundingBox(),await panel.getByRole('button',{name:'Record handover…'}).boundingBox()),'toast does not cover Record handover')
  await panel.getByText('Approved',{exact:true}).waitFor()
  assert.equal(request().data.status,'approved')
  assert.equal(request().data.employee,ids.emp.jordan)
  assert.equal(balance('UNI-LSS-M',ids.mainRoom),before,'approval does not move stock')

  // 4. Next action: record the handover. Issuing deducts stock and leaves the short line outstanding.
  await panel.getByRole('button',{name:'Record handover…'}).click()
  await panel.getByText('None in stock · stays outstanding').waitFor()
  await panel.getByRole('checkbox',{name:/agrees to these terms/}).check()
  await panel.getByLabel('Employee’s typed name').fill('Jordan Avery')
  const submit=panel.getByRole('button',{name:'Record issue (3)'})
  await submit.scrollIntoViewIfNeeded()
  assert.ok(await submit.isVisible(),'submit stays reachable')
  await submit.click()
  await page.getByText(/Issue recorded\. 3 units handed over, 1 still outstanding\./).waitFor()
  await panel.getByText('Partly issued',{exact:true}).first().waitFor()
  assert.equal(request().data.status,'partial')
  assert.equal(balance('UNI-LSS-M',ids.mainRoom),before-2,'handover deducts 2 shirts')
  assert.equal(balance('UNI-TQE-OS',ids.shelfB),8,'handover deducts 1 toque')

  // 5. Esc closes the panel and the queue reflects the new state.
  await page.keyboard.press('Escape')
  await panel.waitFor({state:'detached'})
  assert.doesNotMatch(page.url(),/id=/)

  // 6. People shows what Jordan now holds and still needs.
  await page.goto(demo.url+'/#/people?id='+ids.emp.jordan)
  const person=page.getByRole('dialog',{name:/Jordan Avery/})
  await person.waitFor()
  assert.match(await person.innerText(),/CURRENTLY HOLDS[\s\S]*Black long-sleeve shirt · M ×2/i)
  assert.match(await person.innerText(),/STILL OUTSTANDING[\s\S]*Black sweater · L ×1/i)
  // Label PDFs (jsPDF + QR) work under the production Content-Security-Policy.
  await page.goto(demo.url+'/#/catalogue?id='+ids.sku['UNI-LSS-M'])
  await page.getByRole('dialog').getByRole('button',{name:'Print label'}).click()
  const printer=page.getByRole('dialog',{name:'Print label',exact:true}),go=printer.getByRole('button',{name:'Download PDF'})
  await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Download PDF'&&!b.disabled))
  const [download]=await Promise.all([page.waitForEvent('download'),go.click()])
  assert.equal(download.suggestedFilename(),'labels.pdf')
  assert.deepEqual(await page.evaluate(()=>window.__csp),[],'no Content-Security-Policy violations')
  await context.close()
  console.log(`✓ ${device}: pending request → stock check → approve (stock unchanged) → handover (stock deducted)`)
 }

 // Keyboard-only navigation and visible focus (desktop).
 demo.reset()
 const context=await browser.newContext({viewport:{width:1280,height:800}})
 const page=await context.newPage()
 await page.goto(demo.url+'/__demo?role=manager')
 await page.getByRole('heading',{name:'Overview',level:1}).waitFor()
 await page.keyboard.press('Tab')
 assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'Skip to content','first Tab reaches the skip link')
 let reached=false
 for(let i=0;i<20&&!reached;i++){await page.keyboard.press('Tab');reached=await page.evaluate(()=>document.activeElement?.textContent?.trim()==='Catalogue')}
 assert.ok(reached,'sidebar links are reachable with Tab')
 const outline=await page.evaluate(()=>{const s=getComputedStyle(document.activeElement);return s.outlineStyle+' '+s.outlineWidth})
 assert.notEqual(outline.split(' ')[0],'none','focused link shows a visible outline')
 await page.keyboard.press('Enter')
 await page.getByRole('heading',{name:'Catalogue',level:1}).waitFor()
 await page.keyboard.press('/')
 assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('type')),'search','"/" focuses catalogue search')
 await context.close()
 console.log('✓ keyboard: skip link, sidebar Tab order, visible focus, "/" search shortcut')

 // Error and empty-data states: a failed first load says so (with Retry) instead of showing "all caught up".
 demo.reset()
 const failing=await browser.newContext({viewport:{width:1280,height:800},serviceWorkers:'block'})
 const f=await failing.newPage()
 await f.route('**/api/staff/records',r=>r.fulfill({status:500,contentType:'application/json',body:'{"error":"Operation could not be completed"}'}))
 await f.goto(demo.url+'/__demo?role=manager')
 await f.getByText('Couldn’t load inventory data.').waitFor()
 assert.equal(await f.getByText('You’re all caught up').count(),0,'no misleading empty state on load failure')
 await f.unroute('**/api/staff/records')
 await f.getByRole('button',{name:'Retry'}).click()
 await f.getByRole('heading',{name:'Work queue'}).waitFor()
 // Printable labels for locations (and assets) from the Catalogue tabs; typing a location's printed name finds it.
 await f.goto(demo.url+'/#/catalogue?tab=location')
 await f.getByRole('button',{name:'Print label for Shelf B'}).waitFor()
 await f.goto(demo.url+'/#/catalogue?q=Shelf%20B')
 await f.getByText('Matched label · location').waitFor()
 await failing.close()
 console.log('✓ states: load failure shows an error with Retry; location labels printable and resolvable by name')

 // Ended employees can't be chosen when approving (the API refuses them too).
 const approve=await browser.newContext({viewport:{width:1280,height:800}})
 const ap=await approve.newPage()
 await ap.goto(demo.url+'/__demo?role=manager')
 await ap.goto(demo.url+'/#/requests?status=pending&id='+ids.request.jordan)
 const ended=ap.getByRole('dialog').locator('option',{hasText:'Kim Tran'})
 assert.ok(await ended.isDisabled(),'ended employee option is disabled')
 assert.match(await ended.innerText(),/employment ended/)
 await approve.close()
 console.log('✓ approval: employees whose employment has ended cannot be selected')

 // Sign-out clears this person's cached data from the device, but warns about and keeps unsynced site checks.
 const device=await browser.newContext({viewport:{width:1280,height:800}})
 const d=await device.newPage()
 const keys=()=>d.evaluate(()=>new Promise(res=>{const r=indexedDB.open('guardium-checks',1);r.onupgradeneeded=()=>r.result.createObjectStore('local');r.onsuccess=()=>{const tx=r.result.transaction('local','readonly'),k=tx.objectStore('local').getAllKeys();k.onsuccess=()=>{res(k.result.map(String));r.result.close()}}}))
 const put=(key,value)=>d.evaluate(([key,value])=>new Promise(res=>{const r=indexedDB.open('guardium-checks',1);r.onsuccess=()=>{const tx=r.result.transaction('local','readwrite');tx.objectStore('local').put(value,key);tx.oncomplete=()=>{r.result.close();res()}}}),[key,value])
 await d.goto(demo.url+'/__demo?role=manager')
 const me=ids.manager
 await d.goto(demo.url+'/#/sites')
 await d.getByRole('heading',{name:'Sites',level:1}).waitFor()
 // The Sites screen caches its checklists once its data has loaded; wait for that write rather than racing it.
 let stored=[]
 for(let i=0;i<50&&!(stored.includes('staff:'+me)&&stored.includes('sites:'+me));i++){await d.waitForTimeout(100);stored=await keys()}
 assert.ok(stored.includes('staff:'+me)&&stored.includes('sites:'+me),'staff and site lists are cached while signed in')
 await d.goto(demo.url+'/#/overview')
 await d.getByRole('heading',{name:'Overview',level:1}).waitFor()
 await put('checks:'+me,[{id:'00000000-0000-4000-8000-00000000c0de',site:ids.northGate,checked:new Date().toISOString(),lines:[],gps:null,reason:'Test',version:'v1'}])
 await d.getByRole('button',{name:'Sign out'}).click()
 const warn=d.getByRole('alertdialog',{name:'1 site check hasn’t synced yet'})
 await warn.waitFor()
 await warn.getByRole('button',{name:'Stay signed in'}).click()
 await d.getByRole('heading',{name:'Overview',level:1}).waitFor()
 await d.getByRole('button',{name:'Sign out'}).click()
 await d.getByRole('alertdialog').getByRole('button',{name:'Sign out anyway'}).click()
 await d.getByRole('heading',{name:'Staff sign-in',level:1}).waitFor()
 const left=await keys()
 assert.ok(!left.includes('staff:'+me)&&!left.includes('sites:'+me),'cached staff record and site lists are removed on sign-out')
 assert.ok(left.includes('checks:'+me),'unsynced site checks are kept so field data is not lost')
 await device.close()
 console.log('✓ sign-out: clears cached staff and site data; warns about and keeps unsynced site checks')

 // Offline before any inventory data loaded on this device: explain, and keep Sites available.
 const cold=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
 const c=await cold.newPage()
 await c.goto(demo.url+'/__demo?role=manager')
 await c.getByRole('heading',{name:'Overview',level:1}).waitFor()
 await c.evaluate(()=>navigator.serviceWorker.ready)
 await cold.setOffline(true)
 await c.reload()
 await c.getByText('You’re offline and this device has no inventory data yet.').waitFor()
 assert.equal(await c.getByText('You’re all caught up').count(),0,'no misleading empty state offline')
 await c.getByRole('link',{name:'Open Sites'}).click()
 await c.getByRole('heading',{name:'Sites',level:1}).waitFor()
 await cold.close()
 console.log('✓ offline with no data: explained, Sites still reachable')

 // Offline: the service worker precaches the brand fonts and images, so public pages keep the brand offline.
 const offline=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
 const p=await offline.newPage()
 await p.route('https://challenges.cloudflare.com/**',block)
 await p.goto(demo.url+'/request')
 await p.evaluate(()=>navigator.serviceWorker.ready)
 const cached=await p.evaluate(async()=>(await (await caches.open('guardium-shell-v3')).keys()).map(r=>new URL(r.url).pathname))
 for(const font of ['archivo-latin-wght','mulish-latin-wght','ibm-plex-mono-latin-400','ibm-plex-mono-latin-500'])assert.ok(cached.some(u=>u.includes(font)&&u.endsWith('.woff2')),'precached '+font)
 assert.ok(!cached.some(u=>u.includes('latin-ext')||u.includes('cyrillic')),'only Latin font subsets are precached')
 for(const file of ['/brand/g-mark.png','/brand/guardium-wordmark.png','/brand/signin-photo.webp','/brand/request-photo.webp','/icon-192.png'])assert.ok(cached.includes(file),'precached '+file)
 await offline.setOffline(true)
 await p.reload()
 await p.getByRole('heading',{name:'Request your uniform.',level:1}).waitFor()
 assert.ok(await p.evaluate(async()=>{await document.fonts.ready;return document.fonts.check('800 28px "Archivo Variable"')&&document.fonts.check('16px "Mulish Variable"')}),'brand fonts load offline')
 assert.ok(await p.locator('img[alt="Guardium Security Services"]').first().evaluate(img=>img.complete&&img.naturalWidth>0),'wordmark loads offline')
 await offline.close()
 console.log('✓ offline: brand fonts (Latin only), logo, photos and icons precached; /request renders offline with brand type')

 // Password reset (/recover): the reset link opens a session and goes straight to the new-password form (no
 // authenticator). The new password must be 12+ characters and entered twice; saving signs out so the person signs in again.
 demo.reset()
 const rc=await browser.newContext({viewport:{width:1280,height:800}})
 const r=await rc.newPage()
 await r.route('https://challenges.cloudflare.com/**',block)
 await r.goto(demo.url+'/__demo?role=manager')
 await r.getByRole('heading',{name:'Overview',level:1}).waitFor()
 await r.goto(demo.url+'/recover')
 await r.getByRole('heading',{name:'Set your password'}).waitFor()
 await r.getByLabel('New password',{exact:true}).fill('short')
 await r.getByLabel('Confirm new password',{exact:true}).fill('short')
 await r.getByRole('button',{name:'Save password',exact:true}).click()
 await r.getByRole('alert').getByText('Use at least 12 characters.').waitFor()
 await r.getByLabel('New password',{exact:true}).fill('Synthetic-Recovered-1!')
 await r.getByLabel('Confirm new password',{exact:true}).fill('Synthetic-Recovered-2!')
 await r.getByRole('button',{name:'Save password',exact:true}).click()
 await r.getByRole('alert').getByText('The new passwords do not match.').waitFor()
 const box=await r.getByRole('button',{name:'Show password'}).first().boundingBox()
 assert.ok(box&&box.width>=44&&box.height>=44,'show-password button is at least 44px')
 await r.getByLabel('New password',{exact:true}).fill('Synthetic-Recovered-1!')
 await r.getByLabel('Confirm new password',{exact:true}).fill('Synthetic-Recovered-1!')
 await r.getByRole('button',{name:'Save password',exact:true}).click()
 await r.getByRole('heading',{name:'Staff sign-in'}).waitFor()
 await r.getByText('Password changed. Sign in with your new password.').waitFor()
 assert.equal(new URL(r.url()).pathname,'/','the reset link leaves /recover after saving')
 assert.equal(await r.getByLabel('Authenticator code').count(),0)
 await rc.close()
 console.log('✓ password reset: no authenticator step; short and mismatched passwords are caught; saving signs out to sign-in; show-password button is 44px')
 // Navigation race: a save whose reload is still running must not pull the person back after they move to another screen.
 demo.reset()
 const sc=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true})
 const sp=await sc.newPage()
 await sp.route('https://challenges.cloudflare.com/**',block)
 await sp.goto(demo.url+'/__demo?role=manager')
 await sp.getByRole('heading',{name:'Overview',level:1}).waitFor()
 await sp.goto(demo.url+'/#/people?edit='+ids.emp.jordan)
 const sform=sp.getByRole('dialog',{name:'Edit Jordan Avery'})
 await sform.getByLabel('Name',{exact:true}).fill('Jordan Averill')
 await sp.route('**/api/staff/records',async rt=>{
  if(rt.request().method()!=='GET')return rt.continue()
  await new Promise(done=>setTimeout(done,1500))
  await rt.continue()
 })
 await sform.getByRole('button',{name:'Save changes'}).click()
 await sp.getByText('Updated Jordan Averill.').waitFor()
 await sp.goto(demo.url+'/#/activity')
 await sp.getByRole('heading',{name:'Activity',level:1}).waitFor()
 await sp.waitForTimeout(2500)
 assert.match(new URL(sp.url()).hash,/^#\/activity/,'a late save does not change the address')
 assert.equal(await sp.getByRole('heading',{name:'Activity',level:1}).count(),1,'Activity is still shown after a slow save finishes')
 await sp.unroute('**/api/staff/records')
 await sc.close()
 console.log('✓ a save that finishes after you leave a screen does not pull you back to it')
}finally{
 await browser.close()
 demo.server.close()
}
console.log('Walkthrough passed.')
