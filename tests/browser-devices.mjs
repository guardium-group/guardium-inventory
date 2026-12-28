// Responsive check across phone, tablet, laptop and desktop sizes with the synthetic demo server.
// For every device and screen: renders, no sideways scrolling, navigation reachable (sidebar or drawer),
// touch targets ≥ 44px on touch devices, one-line public headings that fit, and detail panels inside the viewport.
// Set SCREENSHOTS=<dir> to also save a screenshot of each device and screen. Needs `npm run build` first.
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {chromium} from 'playwright'
import {startDemoServer} from '../scripts/demo-server.mjs'
import {ids} from './fixtures/synthetic.mjs'

const devices=[
 ['iPhone SE (1st gen)',320,568,true],
 ['Galaxy S9',360,740,true],
 ['iPhone 14',390,844,true],
 ['iPhone 15 Pro Max',430,932,true],
 ['iPad mini portrait',768,1024,true],
 ['iPad landscape',1024,768,true],
 ['Laptop',1280,800,false],
 ['Desktop',1440,900,false],
 ['Full HD',1920,1080,false],
]
const screens=[
 ['Overview','#/overview'],['Catalogue','#/catalogue'],['Uniform requests','#/requests'],['Employees','#/people'],
 ['Movements','#/movements'],['Activity','#/activity'],['Sites','#/sites'],['Purchasing','#/purchasing'],['Import and reports','#/reports'],['Settings','#/settings'],['Scan','#/scan'],
]
const panels=[['request','#/requests?status=pending&id='+ids.request.jordan,/Jordan Avery/],['approved request','#/requests?status=approved&id='+ids.request.lee,/Lee Park/],['item','#/catalogue?id='+ids.sku['UNI-JKT-XL'],/Stormtech/],['person','#/people?id='+ids.emp.jordan,/Jordan Avery/],
 ['scan bin','#/scan?code=B-02',/Bin 2/],['scan item','#/scan?code=UNI-LSS-M',/long-sleeve shirt/],['scan unknown code','#/scan?code=NOPE-123',/Not recognised/],
 ['edit item with a barcode','#/catalogue?edit='+ids.sku['UNI-LSS-M'],/^Edit/]]
const shots=process.env.SCREENSHOTS
if(shots)await mkdir(shots,{recursive:true})
const demo=await startDemoServer({port:0})
const browser=await chromium.launch({channel:'chrome',headless:true})
const failures=[]
const check=(ok,message)=>{if(!ok)failures.push(message)}

// Sideways scrolling and touch-target size, measured in the page.
const measure=()=>{
 const coarse=matchMedia('(pointer: coarse)').matches,dialog=document.querySelector('[role=dialog]')
 const scope=dialog?'[role=dialog] ':''
 const selector=dialog?['a[href]','button','select','input:not([type=checkbox]):not([type=radio]):not([type=file])'].map(s=>scope+s).join(','):'main a[href], main button, main select, main input:not([type=checkbox]):not([type=radio]):not([type=file]), header button, header a[href]'
 const bigIcons=[...document.querySelectorAll('svg[aria-hidden=true]')].filter(svg=>{const r=svg.getBoundingClientRect();return r.width>48||r.height>48}).length
 return {coarse,bigIcons,csp:[...(window.__csp||[])],
 overflow:document.documentElement.scrollWidth-innerWidth,
 small:coarse?[...document.querySelectorAll(selector)].filter(el=>{
  const r=el.getBoundingClientRect(),s=getComputedStyle(el)
  if(!r.width||!r.height||s.visibility==='hidden'||el.closest('.sr-only'))return false
  if(getComputedStyle(el).display==='inline')return false // inline text links inside sentences
  return r.height<43.5
 }).map(el=>`${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label')||el.textContent||el.getAttribute('placeholder')||'').trim().slice(0,40)}" ${Math.round(el.getBoundingClientRect().height)}px`):[],
 }
}
try{
 for(const [name,width,height,touch] of devices){
  demo.reset()
  const context=await browser.newContext({viewport:{width,height},isMobile:touch&&width<1024,hasTouch:touch,deviceScaleFactor:touch?2:1})
  await context.addInitScript(()=>{window.__csp=[];addEventListener('securitypolicyviolation',e=>window.__csp.push(e.violatedDirective+' '+e.blockedURI))})
  const page=await context.newPage()
  await page.route('https://challenges.cloudflare.com/**',r=>r.fulfill({contentType:'application/javascript',body:'window.turnstile={render(){return "t"},reset(){},remove(){}}'}))
  const tag=`${name} ${width}×${height}`
  // Public pages (signed out): one-line headings that fit, no overflow.
  for(const [path,heading] of [['/','Staff sign-in'],['/request','Request your uniform.']]){
   await page.goto(demo.url+path)
   const h=page.getByRole('heading',{name:heading,level:1})
   await h.waitFor()
   await page.evaluate(()=>document.fonts.ready)
   const fit=await h.evaluate(el=>({lines:Math.round(el.getBoundingClientRect().height/parseFloat(getComputedStyle(el).lineHeight)),fits:el.scrollWidth<=el.parentElement.clientWidth+1}))
   check(fit.lines===1&&fit.fits,`${tag} ${path}: heading should be one line that fits (${JSON.stringify(fit)})`)
   const m=await page.evaluate(measure)
   check(m.coarse===touch,`${tag}: expected ${touch?'coarse':'fine'} pointer`)
   check(m.csp.length===0,`${tag} ${path}: CSP violations ${m.csp.join(', ')}`)
   check(m.overflow<=1,`${tag} ${path}: page scrolls sideways by ${m.overflow}px`)
   check(m.small.length===0,`${tag} ${path}: small touch targets: ${m.small.join('; ')}`)
   if(shots)await page.screenshot({path:`${shots}/${width}x${height}-${path==='/'?'signin':'request'}.png`})
  }
  // Staff screens.
  await page.goto(demo.url+'/__demo?role=manager')
  await page.getByRole('heading',{name:'Overview',level:1}).waitFor()
  const desktopNav=width>=1024
  for(const [heading,hash] of screens){
   await page.goto(demo.url+'/'+hash)
   await page.getByRole('heading',{name:heading,level:1}).waitFor()
   await page.waitForLoadState('networkidle')
   const m=await page.evaluate(measure)
   check(m.overflow<=1,`${tag} ${hash}: page scrolls sideways by ${m.overflow}px`)
   check(m.bigIcons===0,`${tag} ${hash}: ${m.bigIcons} oversized icons`)
   check(m.csp.length===0,`${tag} ${hash}: CSP violations ${m.csp.join(', ')}`)
   check(m.small.length===0,`${tag} ${hash}: small touch targets: ${m.small.join('; ')}`)
   if(shots)await page.screenshot({path:`${shots}/${width}x${height}-${hash.slice(2)}.png`})
  }
  // Navigation: persistent sidebar on desktop, drawer below 1024px.
  if(desktopNav){
   check(await page.getByRole('complementary',{name:'Sidebar'}).getByRole('link',{name:'Catalogue',exact:true}).isVisible(),`${tag}: sidebar should be visible`)
   check(!(await page.getByRole('button',{name:'Open navigation'}).isVisible()),`${tag}: menu button should be hidden`)
  }else{
   check(!(await page.getByRole('complementary',{name:'Sidebar'}).isVisible()),`${tag}: sidebar should be hidden`)
   await page.getByRole('button',{name:'Open navigation'}).click()
   const drawer=page.getByRole('dialog',{name:'Navigation'})
   await drawer.waitFor()
   const box=await drawer.boundingBox()
   check(box&&box.width<=width,`${tag}: drawer wider than screen`)
   await drawer.getByRole('link',{name:'Employees',exact:true}).click()
   await page.getByRole('heading',{name:'Employees',level:1}).waitFor()
   check(await drawer.count()===0,`${tag}: drawer should close after navigating`)
  }
  // Detail panels fit the viewport and keep their actions on screen.
  for(const [kind,hash,title] of panels){
   await page.goto(demo.url+'/'+hash)
   const dialog=page.getByRole('dialog',{name:title})
   await dialog.waitFor()
   if(kind==='scan unknown code')await dialog.getByRole('button',{name:'Link to an item'}).waitFor()
   const box=await dialog.boundingBox()
   check(box&&box.x>=0&&box.x+box.width<=width+1&&box.height<=height+1,`${tag}: ${kind} panel exceeds the viewport (${JSON.stringify(box)})`)
   const m=await page.evaluate(measure)
   check(m.overflow<=1,`${tag}: ${kind} panel causes sideways scroll`)
   check(m.bigIcons===0,`${tag}: ${kind} panel has ${m.bigIcons} oversized icons`)
   check(m.csp.length===0,`${tag}: ${kind} panel CSP violations ${m.csp.join(', ')}`)
   check(m.small.length===0,`${tag}: ${kind} panel small touch targets: ${m.small.join('; ')}`)
   if(shots)await page.screenshot({path:`${shots}/${width}x${height}-panel-${kind}.png`})
   await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'})
  }
  // Print labels dialog (click-driven): Catalogue > Locations > Print labels > Choose…
  {
   await page.goto(demo.url+'/#/catalogue?tab=location')
   await page.getByRole('heading',{name:'Catalogue',level:1}).waitFor()
   await page.getByRole('button',{name:'Print labels',exact:true}).click()
   const dialog=page.getByRole('dialog',{name:'Print labels'})
   await dialog.waitFor()
   await dialog.getByText('Choose…').click()
   await dialog.getByRole('checkbox').first().waitFor()
   const box=await dialog.boundingBox()
   check(box&&box.x>=0&&box.x+box.width<=width+1&&box.height<=height+1,`${tag}: print labels dialog exceeds the viewport (${JSON.stringify(box)})`)
   const m=await page.evaluate(measure)
   check(m.overflow<=1,`${tag}: print labels dialog causes sideways scroll`)
   check(m.bigIcons===0,`${tag}: print labels dialog has ${m.bigIcons} oversized icons`)
   check(m.csp.length===0,`${tag}: print labels dialog CSP violations ${m.csp.join(', ')}`)
   check(m.small.length===0,`${tag}: print labels dialog small touch targets: ${m.small.join('; ')}`)
   if(shots)await page.screenshot({path:`${shots}/${width}x${height}-panel-print-labels.png`})
   await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'})
  }
  // Count and Receive screens (click-driven, as the issuer, who has inventory). Each size starts with a fresh context and a reset demo.
  {
   await page.goto(demo.url+'/__demo?role=issuer')
   await page.getByRole('heading',{name:'Overview',level:1}).waitFor()
   const code=async text=>{const f=page.getByLabel('Code',{exact:true});await f.fill(text);await f.press('Enter')}
   const verify=async(kind,dialog)=>{
    if(dialog){
     const box=await dialog.boundingBox()
     check(box&&box.x>=0&&box.x+box.width<=width+1&&box.height<=height+1,`${tag}: ${kind} exceeds the viewport (${JSON.stringify(box)})`)
    }
    const m=await page.evaluate(measure)
    check(m.overflow<=1,`${tag}: ${kind} causes sideways scroll (${m.overflow}px)`)
    check(m.bigIcons===0,`${tag}: ${kind} has ${m.bigIcons} oversized icons`)
    check(m.csp.length===0,`${tag}: ${kind} CSP violations ${m.csp.join(', ')}`)
    check(m.small.length===0,`${tag}: ${kind} small touch targets: ${m.small.join('; ')}`)
    if(shots)await page.screenshot({path:`${shots}/${width}x${height}-count-${kind.replace(/\W+/g,'-')}.png`})
   }
   const chooseBin=async(search,pattern)=>{
    await page.getByRole('button',{name:'Choose a location instead'}).click()
    const sheet=page.getByRole('dialog',{name:'Choose a location'})
    await sheet.waitFor()
    await sheet.getByLabel('Search locations').fill(search)
    await sheet.getByRole('button',{name:pattern}).waitFor()
    return sheet
   }
   // Scan page with the job bar.
   await page.goto(demo.url+'/#/scan')
   await page.getByLabel('Code',{exact:true}).waitFor()
   await page.getByRole('button',{name:'Count',exact:true}).waitFor()
   await page.waitForLoadState('networkidle')
   await verify('scan page with job bar')
   // Choose-a-location screen, then its sheet.
   await page.goto(demo.url+'/#/scan?job=count')
   await page.getByRole('button',{name:'Choose a location instead'}).waitFor()
   await page.waitForLoadState('networkidle')
   await verify('choose a location')
   let sheet=await chooseBin('Bin 2',/Bin 2/)
   await verify('location list',sheet)
   // Counting.
   await sheet.getByRole('button',{name:/Bin 2/}).click()
   await page.getByRole('heading',{name:'Counting Bin 2 · B-02',level:1}).waitFor()
   await code('UNI-TIE-OS')
   await page.getByRole('button',{name:/^Count for .*: 1$/}).waitFor()
   await verify('counting')
   // Finish-first dialog.
   await code('B-04')
   const finish=page.getByRole('alertdialog',{name:"That's the label for Bin 4 · B-04"})
   await finish.waitFor()
   await verify('finish-first dialog',finish)
   await page.keyboard.press('Escape');await finish.waitFor({state:'detached'})
   // Review.
   await page.getByRole('button',{name:'Review',exact:true}).click()
   await page.getByRole('heading',{name:'Review count',level:1}).waitFor()
   await verify('review')
   // Review with a not-scanned row: Shelf B, only UNI-TQE-OS counted. A fresh page load keeps this size's other saved count out of the way.
   await page.evaluate(()=>new Promise(ok=>{const r=indexedDB.open('guardium-checks',1);r.onsuccess=()=>{const db=r.result,t=db.transaction('local','readwrite'),s=t.objectStore('local');s.openCursor().onsuccess=e=>{const c=e.target.result;if(c){if(String(c.key).startsWith('scan-draft:'))c.delete();c.continue()}};t.oncomplete=()=>{db.close();ok()}}}))
   await page.goto(demo.url+'/#/scan?job=count');await page.reload()
   await page.getByRole('button',{name:'Choose a location instead'}).waitFor()
   sheet=await chooseBin('Shelf B',/Shelf B/)
   await sheet.getByRole('button',{name:/Shelf B/}).click()
   await page.getByRole('heading',{name:'Counting Shelf B · SH-B',level:1}).waitFor()
   await code('UNI-TQE-OS')
   await page.getByRole('button',{name:/^Count for .*: 1$/}).waitFor()
   await page.getByRole('button',{name:'Review',exact:true}).click()
   await page.getByRole('heading',{name:'Review count',level:1}).waitFor()
   await page.getByText('Not scanned · on record here').waitFor()
   await page.locator('li',{hasText:'UNI-JKT-XL'}).waitFor()
   await verify('review with not-scanned row')
   // Receive: start, no bin, the bin list, receiving, the order tab, review, the over-receipt conflict, posted.
   const PO='PO-'+ids.order.replace(/-/g,'').slice(-4).toUpperCase()
   await page.goto(demo.url+'/#/scan?job=receive')
   const order=page.getByRole('button',{name:new RegExp(PO)})
   await order.waitFor()
   await page.waitForLoadState('networkidle')
   await verify('receive start')
   await order.click()
   await page.getByText('No bin yet').waitFor()
   await verify('receive no bin')
   await page.getByRole('button',{name:'Choose a bin'}).click()
   const bins=page.getByRole('dialog',{name:'Choose a bin'})
   await bins.getByLabel('Search locations').fill('Bin 2')
   await bins.getByRole('button',{name:/Bin 2/}).waitFor()
   await verify('receive bin list',bins)
   await bins.getByRole('button',{name:/Bin 2/}).click()
   await page.getByText('Into Bin 2 · B-02',{exact:true}).waitFor()
   await code('UNI-SWT-L');await code('UNI-SWT-L');await code('B-04');await code('UNI-CAP-OS')
   await page.getByText('2 bins · 3 units').waitFor()
   await verify('receiving')
   await page.getByRole('button',{name:/^Order · /}).click()
   await page.getByRole('row',{name:/Black sweater · L/}).waitFor()
   await verify('receive order tab')
   await page.getByRole('button',{name:'This delivery'}).click()
   await page.getByRole('button',{name:'Review',exact:true}).click()
   await page.getByRole('heading',{name:'Review delivery',level:1}).waitFor()
   await page.getByLabel('Packing slip or delivery note').fill('PS-5531')
   await verify('receive review')
   // Someone else received 9 sweaters meanwhile: only 1 more fits, and this list holds 2.
   demo.state.records.find(r=>r.id===ids.order).data.received={[ids.sku['UNI-SWT-L']]:9}
   await page.getByRole('button',{name:'Post delivery'}).click()
   await page.getByText(/^Someone received part of /).waitFor()
   await verify('receive conflict')
   await page.getByRole('button',{name:'Back to receiving'}).click()
   await page.getByRole('button',{name:/^Quantity for .*UNI-SWT-L in B-02: 2$/}).click()
   const q=page.getByRole('textbox',{name:/^New quantity for .*UNI-SWT-L in B-02$/})
   await q.fill('1');await q.press('Enter')
   await page.getByRole('button',{name:/^Quantity for .*UNI-SWT-L in B-02: 1$/}).waitFor()
   await page.getByRole('button',{name:'Review',exact:true}).click()
   await page.getByRole('button',{name:'Post delivery'}).click()
   await page.getByRole('heading',{name:'Delivery received',level:1}).waitFor()
   await verify('receive posted')
  }
  await context.close()
  console.log(`${failures.length?'…':'✓'} ${tag}: ${screens.length} screens, 2 public pages, ${panels.length} panels + print labels + 7 count screens + 8 receive screens, ${desktopNav?'sidebar':'drawer'} nav`)
 }

 // Permission-filtered navigation and stock visibility.
 const context=await browser.newContext({viewport:{width:1280,height:800}})
 const page=await context.newPage()
 const nav=async()=>(await page.getByRole('complementary',{name:'Sidebar'}).getByRole('navigation').getByRole('link').allInnerTexts()).map(t=>t.split('\n')[0].trim())
 await page.goto(demo.url+'/__demo?role=supervisor');await page.getByRole('heading',{name:'Overview',level:1}).waitFor()
 assert.deepEqual(await nav(),['Overview','Sites','Settings'],'supervisor sees only Overview, Sites and Settings')
 await page.goto(demo.url+'/__demo?role=approver');await page.getByRole('heading',{name:'Overview',level:1}).waitFor()
 assert.deepEqual(await nav(),['Overview','Requests','Employees','Settings'],'approver nav')
 await page.goto(demo.url+'/#/requests?status=pending&id='+ids.request.jordan)
 await page.getByRole('dialog').getByText('Stock levels need inventory, issue, purchasing or sites access.').waitFor()
 await page.goto(demo.url+'/__demo?role=issuer');await page.getByRole('heading',{name:'Overview',level:1}).waitFor()
 assert.deepEqual(await nav(),['Overview','Requests','Employees','Catalogue','Movements','Settings'],'issuer nav')
 await context.close()
 console.log('✓ roles: supervisor, approver and issuer see only their sections; approver sees the stock-permission note')
}finally{
 await browser.close()
 demo.server.close()
}
if(failures.length){console.error('\n'+failures.join('\n'));process.exit(1)}
console.log(`Device checks passed on ${devices.length} screen sizes.`)
