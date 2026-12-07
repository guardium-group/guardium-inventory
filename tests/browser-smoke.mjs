import {createServer} from 'node:http'
import {readFile,stat} from 'node:fs/promises'
import {resolve,sep} from 'node:path'
import assert from 'node:assert/strict'
import {chromium} from 'playwright'

const root=resolve('dist/client')
const sent=[], checks=[], passwordChanges=[], codeRequests=[], verifiedSessions=new Set()
/** The JWT session_id claim; tokens without one (the site-check staff page) count as already verified. */
const sessionOf=req=>{try{return JSON.parse(Buffer.from((req.headers.authorization||'').split('.')[1]||'','base64url').toString()).session_id}catch{return undefined}}
const readJson=async req=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);return JSON.parse(Buffer.concat(chunks).toString()||'{}')}
const site='00000000-0000-4000-8000-000000000002', staffId='00000000-0000-4000-8000-000000000003'
const id='00000000-0000-4000-8000-000000000001'
const server=createServer(async(req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname
 if(path.startsWith('/api/')){
  res.setHeader('content-type','application/json')
  if(path==='/api/config')return res.end(JSON.stringify({turnstile:'synthetic',url:'https://example.supabase.co',key:'synthetic-key'}))
  if(path==='/api/public/catalogue')return res.end(JSON.stringify([{id,name:'Synthetic shirt',size:'M'}]))
  if(path==='/api/public/requests'&&req.method==='POST'){
   const buffers=[]
   for await(const chunk of req)buffers.push(chunk)
   sent.push(JSON.parse(Buffer.concat(buffers).toString()))
   return res.end(JSON.stringify({id}))
  }
  if(path==='/api/onboarding/password'&&req.method==='POST'){
   const chunks=[]
   for await(const chunk of req)chunks.push(chunk)
   passwordChanges.push(JSON.parse(Buffer.concat(chunks).toString()))
   return res.end('{"ok":true}')
  }
  if(path==='/api/session/email-code'&&req.method==='POST'){codeRequests.push(sessionOf(req));return res.end(JSON.stringify({sentTo:'s\u2022\u2022\u2022\u2022@example.test',expiresInSeconds:600,resendAfterSeconds:60}))}
  if(path==='/api/session/email-code/verify'&&req.method==='POST'){
   const {code}=await readJson(req)
   if(code!=='123456'){res.statusCode=400;return res.end(JSON.stringify({error:'That code didn\u2019t match. Check the newest email and try again.',code:'code_wrong'}))}
   verifiedSessions.add(sessionOf(req));return res.end('{"ok":true}')
  }
  if(path.startsWith('/api/staff/')&&sessionOf(req)!==undefined&&!verifiedSessions.has(sessionOf(req))){res.statusCode=403;return res.end(JSON.stringify({error:'Enter the sign-in code we emailed you',code:'email_code_required'}))}
  if(path==='/api/staff/me')return res.end(JSON.stringify({id:staffId,superadmin:false,permissions:['check'],sites:[site]}))
  if(path==='/api/staff/records')return res.end(JSON.stringify([{id:site,kind:'site',data:{name:'Synthetic local site',checklist:['Radio']},updated_at:'2026-11-30T12:00:00Z'}]))
  if(path==='/api/staff/checks'&&req.method==='POST'){
   const chunks=[]
   for await(const chunk of req)chunks.push(chunk)
   checks.push(JSON.parse(Buffer.concat(chunks).toString()))
   return res.end('{"ok":true}')
  }
  res.statusCode=404;return res.end('{}')
 }
 const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json','.png':'image/png'}
 try{
  const requested=resolve(root,'.'+path)
  assert(requested===root||requested.startsWith(root+sep))
  const file=await stat(requested).then(s=>s.isFile()?requested:resolve(root,'index.html')).catch(()=>resolve(root,'index.html'))
  res.setHeader('content-type',types[file.slice(file.lastIndexOf('.'))]||'application/octet-stream')
  res.end(await readFile(file))
 }catch{res.statusCode=500;res.end()}
})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try{
 browser=await chromium.launch({channel:'chrome',headless:true})
 const page=await browser.newPage()
 await page.route('https://challenges.cloudflare.com/**',r=>r.fulfill({contentType:'application/javascript',body:"window.turnstile={render(_element,options){options.callback('synthetic');return 'test'},reset(){},remove(){}}"}))
 await page.goto('http://127.0.0.1:'+server.address().port+'/request')
 await page.getByLabel('Full name').fill('Synthetic Employee')
 await page.getByLabel('Phone').fill('7805550100')
 await page.getByLabel('Uniform and size').selectOption(id)
 await page.getByLabel('Type your name to sign').fill('Synthetic Employee')
 await page.getByRole('button',{name:'Submit request'}).click()
 await page.getByText('Request received.').waitFor()
 assert.equal(sent.length,1)
 assert.deepEqual(sent[0].lines,[{item:id,quantity:1}])
 await page.evaluate(()=>navigator.serviceWorker.ready)
 const icon=await page.request.get(new URL('/icon-192.png',page.url()).href)
 assert.equal(icon.headers()['content-type'],'image/png')
 const context=await browser.newContext()
 const staffPage=await context.newPage()
 const jwt=(value)=>Buffer.from(JSON.stringify(value)).toString('base64url')
 const now=Math.floor(Date.now()/1000)
 const user={id:staffId,email:'synthetic@example.test',aud:'authenticated',app_metadata:{},user_metadata:{},created_at:'2026-11-30T12:00:00Z'}
 const session={access_token:jwt({alg:'HS256',typ:'JWT'})+'.'+jwt({sub:staffId,aal:'aal2',exp:now+3600,amr:[]})+'.AA',refresh_token:'synthetic',expires_at:now+3600,expires_in:3600,token_type:'bearer',user}
 await staffPage.addInitScript(({session})=>{
  if(!localStorage.getItem('sb-example-auth-token'))localStorage.setItem('sb-example-auth-token',JSON.stringify(session))
 },{session})
 await staffPage.route('https://example.supabase.co/**',r=>r.fulfill({json:user}))
 await staffPage.goto('http://127.0.0.1:'+server.address().port+'/')
 await staffPage.getByRole('link',{name:'Sites',exact:true}).click()
 await staffPage.getByLabel('Site',{exact:true}).selectOption(site)
 await staffPage.evaluate(()=>navigator.serviceWorker.ready)
 await context.setOffline(true)
 await staffPage.getByLabel('Status for Radio',{exact:true}).selectOption('present')
 await staffPage.getByLabel('Reason for submitting without GPS').fill('Synthetic GPS denial')
 await staffPage.getByRole('button',{name:'Save report'}).click()
 await staffPage.getByText('1 awaiting sync').waitFor()
 assert.equal(checks.length,0)
 await staffPage.reload()
 await staffPage.getByRole('link',{name:'Sites',exact:true}).click()
 await staffPage.getByText('1 awaiting sync').waitFor()
 await context.setOffline(false)
 await staffPage.getByText('0 awaiting sync').waitFor()
 assert.equal(checks.length,1)
 assert.equal(checks[0].reason,'Synthetic GPS denial')
 assert.equal(checks[0].site,site)
 await context.close()
 const onboarding=await browser.newContext()
 const newStaff=await onboarding.newPage()
 const temporaryMeta={guardium_temporary_password_until:new Date(Date.now()+3600000).toISOString()}
 const tokenFor=(aal,metadata)=>jwt({alg:'HS256',typ:'JWT'})+'.'+jwt({sub:staffId,aal,exp:now+3600,app_metadata:metadata,amr:[{method:'password',timestamp:now}],session_id:'onboarding-session'})+'.AA'
 const mockTemp={...session,access_token:tokenFor('aal1',temporaryMeta),user:{...user,app_metadata:temporaryMeta}}
 const mockPassword={...session,access_token:tokenFor('aal1',{}),user}
 await newStaff.addInitScript(({mockTemp})=>localStorage.setItem('sb-example-auth-token',JSON.stringify(mockTemp)),{mockTemp})
 await newStaff.route('https://example.supabase.co/**',r=>{
  const path=new URL(r.request().url()).pathname
  if(path.endsWith('/token'))return r.fulfill({json:mockPassword})
  return r.fulfill({json:user})
 })
 await newStaff.goto('http://127.0.0.1:'+server.address().port+'/')
 await newStaff.getByRole('heading',{name:'Set your password'}).waitFor()
 assert.equal(await newStaff.getByRole('heading',{name:'Overview',level:1}).count(),0)
 // A new password that is too short or doesn't match is caught in the browser before anything is sent.
 await newStaff.getByLabel('Temporary password',{exact:true}).fill('G9!Synthetic-Temporary-1')
 await newStaff.getByLabel('New password',{exact:true}).fill('Synthetic-Chosen-Password-1!')
 await newStaff.getByLabel('Confirm new password',{exact:true}).fill('Synthetic-Chosen-Password-2!')
 await newStaff.getByRole('button',{name:'Save password',exact:true}).click()
 await newStaff.getByRole('alert').getByText('The new passwords do not match.').waitFor()
 assert.equal(passwordChanges.length,0)
 assert.equal(await newStaff.getByLabel('New password',{exact:true}).inputValue(),'','password fields are cleared after a submit')
 // The eye button reveals and hides what was typed.
 const temporaryField=newStaff.getByLabel('Temporary password',{exact:true})
 await temporaryField.fill('G9!Synthetic-Temporary-1')
 const reveal=newStaff.getByRole('button',{name:'Show password'}).first()
 assert.equal(await temporaryField.getAttribute('type'),'password')
 await reveal.click()
 assert.equal(await temporaryField.getAttribute('type'),'text')
 assert.equal(await reveal.getAttribute('aria-pressed'),'true')
 await reveal.click()
 assert.equal(await temporaryField.getAttribute('type'),'password')
 await newStaff.getByLabel('New password',{exact:true}).fill('Synthetic-Chosen-Password-1!')
 await newStaff.getByLabel('Confirm new password',{exact:true}).fill('Synthetic-Chosen-Password-1!')
 await newStaff.getByRole('button',{name:'Save password',exact:true}).click()
 await newStaff.getByRole('heading',{name:'Check your email'}).waitFor()
 await newStaff.getByText('We sent a 6-digit code to s\u2022\u2022\u2022\u2022@example.test').waitFor()
 assert.deepEqual(codeRequests,['onboarding-session'],'one code is requested automatically')
 assert.equal(await newStaff.getByRole('heading',{name:'Overview',level:1}).count(),0)
 assert.equal(passwordChanges.length,1)
 assert.equal(passwordChanges[0].password,'Synthetic-Chosen-Password-1!')
 assert.ok(await newStaff.getByRole('button',{name:/^Send a new code \(\d:\d\d\)$/}).isDisabled(),'resend waits for the countdown')
 await newStaff.getByLabel('Sign-in code',{exact:true}).fill('654321')
 await newStaff.getByRole('button',{name:'Verify',exact:true}).click()
 await newStaff.getByRole('alert').getByText('That code didn\u2019t match. Check the newest email and try again.').waitFor()
 await newStaff.getByLabel('Sign-in code',{exact:true}).fill('123 456')
 await newStaff.getByRole('button',{name:'Verify',exact:true}).click()
 await newStaff.getByRole('heading',{name:'Overview',level:1}).waitFor()
 await onboarding.close()
 console.log('Chromium smoke passed: uniform request, offline site check, and password setup → emailed code → dashboard with stubbed services.')
}finally{
 await browser?.close()
 await new Promise(resolve=>server.close(resolve))
}
