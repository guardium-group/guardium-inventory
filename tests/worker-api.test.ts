// Integration tests for the real API (src/worker.ts) against Postgres: PGlite loaded with supabase/initial-setup.sql,
// reached over the Postgres wire protocol exactly as the Worker connects through Hyperdrive.
// Only Supabase Auth (/auth/v1/user, used by getClaims for HS256 tokens) and Turnstile are stubbed, at the network edge.
import {afterAll,beforeAll,beforeEach,describe,expect,test,vi} from 'vitest'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'
import {PGLiteSocketServer} from '@electric-sql/pglite-socket'
import worker from '../src/worker'

const SUPABASE='https://test-project.supabase.co'
const id=(group:number,n:number)=>`${group}0000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const S={manager:id(1,1),approver:id(1,2),issuer:id(1,3),supervisor:id(1,4),exporter:id(1,5),gps:id(1,6),disabled:id(1,7),revoked:id(1,8),stranger:id(1,9),rejected:id(1,10)}
const R={loc:id(2,1),siteA:id(2,2),siteB:id(2,3),shirt:id(2,4),boots:id(2,5),jordan:id(2,6),ended:id(2,7),lee:id(2,8),terms:id(2,9),oldTerms:id(2,10)}
const now=()=>Math.floor(Date.now()/1000)
const b64=(v:unknown)=>Buffer.from(JSON.stringify(v)).toString('base64url')
/** Unsigned HS256 token; getClaims trusts it only after the (stubbed) Auth server accepts it. */
function token(sub:string,{app_metadata={} as Record<string,unknown>,iat=now(),session='s-'+sub}={}){
 return b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub,aud:'authenticated',role:'authenticated',aal:'aal1',iat,exp:iat+3600,app_metadata,amr:[{method:'password',timestamp:iat}],session_id:session})+'.c2ln'
}
let turnstileOk=true
/** Emails the stubbed Resend API accepted, and authenticator factors the stubbed Auth admin API deleted. */
let mail:{to:string[];subject:string;text:string}[]=[],mailOk=true,deletedFactors:string[]=[]
const factors:Record<string,{id:string;factor_type:string;status:string}[]>={}
let db:PGlite,server:PGLiteSocketServer,env:Record<string,unknown>
const realFetch=globalThis.fetch

async function api(path:string,{as,body,host='staff.guardiumsecurity.com',env:override}:{as?:string;body?:unknown;host?:string;env?:Record<string,unknown>}={}){
 const headers:Record<string,string>={}
 if(as)headers.authorization='Bearer '+(as.includes('.')?as:token(as))
 if(body!==undefined)headers['content-type']='application/json'
 const res=await worker.fetch(new Request(`https://${host}/api/${path}`,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)}),{...env,...override} as never)
 return {status:res.status,headers:res.headers,body:await res.json() as any}
}
const q=async<T=any>(text:string,params:unknown[]=[])=>(await db.query<T>(text,params)).rows
const available=async(item=R.shirt,location=R.loc)=>(await q<{available:number;inspection:number}>('select available,inspection from inventory.stock where item=$1 and location=$2',[item,location]))[0]
const uuid=()=>crypto.randomUUID()
const issue=(extra:Record<string,unknown>={})=>({id:uuid(),kind:'issue',item:R.shirt,location:R.loc,employee:R.jordan,quantity:1,reason:'Handover',terms:R.terms,accepted:true,signature:'Jordan Avery',...extra})

beforeAll(async()=>{
 db=new PGlite()
 await db.exec('create role anon; create role authenticated;')
 await db.exec(await readFile(new URL('../supabase/initial-setup.sql',import.meta.url),'utf8'))
 const staff:[string,boolean,string[],string[],boolean,number][]=[
  [S.manager,true,[],[],true,0],[S.approver,false,['approve'],[],true,0],[S.issuer,false,['issue','inventory'],[],true,0],
  [S.supervisor,false,['check'],[R.siteA],true,0],[S.exporter,false,['export','check','people'],[R.siteA],true,0],[S.gps,false,['export','check','gps','sites'],[],true,0],
  [S.disabled,false,['inventory'],[],false,0],[S.revoked,false,['inventory'],[],true,now()+3600],
 ]
 for(const [sid,superadmin,permissions,sites,active,after] of staff)await q('insert into inventory.staff(id,email,superadmin,permissions,sites,active,auth_after) values($1,$2,$3,$4,$5,$6,$7)',[sid,sid+'@example.test',superadmin,permissions,sites,active,after])
 // Every default token's session ('s-'+id) has already passed the emailed code step; the code tests use fresh sessions.
 for(const [sid] of staff)await q('insert into inventory.verified_sessions(session_id,staff_id) values($1,$2)',['s-'+sid,sid])
 const rec=(rid:string,kind:string,data:unknown,closed=false)=>q(`insert into inventory.records(id,kind,data,closed_at) values($1,$2,$3,${closed?'now()':'null'})`,[rid,kind,JSON.stringify(data)])
 await rec(R.loc,'location',{name:'Main room',type:'room'})
 await rec(R.siteA,'site',{name:'North Gate',checklist:['Radio']})
 await rec(R.siteB,'site',{name:'Riverside Plaza',checklist:['Radio']})
 await rec(R.shirt,'item',{name:'Test shirt',sku:'TEST-SHIRT-M',size:'M',category:'uniform',threshold:2,requestable:true,serialized:false})
 await rec(R.boots,'item',{name:'Test boots',sku:'TEST-BOOTS',size:'10',category:'site',threshold:0,requestable:false,serialized:false})
 await rec(R.jordan,'employee',{name:'Jordan Avery',phone:'780-555-0142',number:'T1042',group:'Mobile guards',ended:null})
 await rec(R.lee,'employee',{name:'Lee Park',phone:'780-555-0100',number:'T1007',group:'Static guards',ended:null})
 await rec(R.ended,'employee',{name:'Kim Tran',phone:'780-555-0104',number:'T0950',group:'Static guards',ended:'2020-01-31'})
 await rec(R.oldTerms,'terms',{body:'Old wording that is no longer current for issue.'},true)
 await rec(R.terms,'terms',{body:'I acknowledge receiving the items listed for authorized work.'})
 await q('insert into inventory.stock values($1,$2,5,0)',[R.shirt,R.loc])
 server=new PGLiteSocketServer({db,port:0,host:'127.0.0.1',maxConnections:1})
 await server.start()
 env={SUPABASE_URL:SUPABASE,SUPABASE_PUBLISHABLE_KEY:'publishable',SUPABASE_SECRET_KEY:'secret',DATABASE_URL:`postgres://postgres:postgres@${server.getServerConn()}/postgres`,TURNSTILE_SITE_KEY:'site',TURNSTILE_SECRET:'turnstile-secret',RESEND_API_KEY:'re_test',EMAIL_FROM:'Guardium Inventory <inventory@example.test>'}
 vi.stubGlobal('fetch',async(input:RequestInfo|URL,init?:RequestInit)=>{
  const url=input instanceof Request?input.url:String(input)
  if(url.startsWith(SUPABASE+'/auth/v1/user')){
   const auth=new Headers(init?.headers??(input instanceof Request?input.headers:undefined)).get('authorization')||''
   const claims=JSON.parse(Buffer.from(auth.replace(/^Bearer /,'').split('.')[1]||'e30','base64url').toString())
   if(!claims.sub||claims.sub===S.rejected)return Response.json({code:401,msg:'invalid JWT'},{status:401})
   return Response.json({id:claims.sub,aud:'authenticated',role:'authenticated',app_metadata:claims.app_metadata,user_metadata:{},created_at:'2026-11-30T00:00:00Z'})
  }
  const admin=url.match(/\/auth\/v1\/admin\/users\/([0-9a-f-]{36})(?:\/factors\/([^/?]+))?/)
  if(url.startsWith(SUPABASE)&&admin){
   const method=init?.method??(input instanceof Request?input.method:'GET')
   if(method==='DELETE'&&admin[2]){deletedFactors.push(admin[2]);return Response.json({id:admin[2]})}
   return Response.json({id:admin[1],aud:'authenticated',role:'authenticated',email:admin[1]+'@example.test',app_metadata:{},user_metadata:{},factors:factors[admin[1]]??[],created_at:'2026-11-30T00:00:00Z'})
  }
  if(url==='https://api.resend.com/emails'){
   if(!mailOk)return Response.json({message:'unavailable'},{status:500})
   mail.push(JSON.parse(String(init?.body)))
   return Response.json({id:'email-'+mail.length})
  }
  if(url.startsWith('https://challenges.cloudflare.com/turnstile/'))return Response.json({success:turnstileOk,hostname:'staff.guardiumsecurity.com'})
  return realFetch(input as RequestInfo,init)
 })
},30000)
afterAll(async()=>{vi.unstubAllGlobals();await server?.stop();await db?.close()})
beforeEach(()=>{turnstileOk=true;mail=[];mailOk=true;deletedFactors=[]})

describe('authentication and session rules',()=>{
 test('rejects missing, rejected, pre-MFA and unfinished-setup sessions',async()=>{
  expect(await api('me')).toMatchObject({status:404})// no /api/me route: staff routes live under /api/staff
  expect(await api('staff/me')).toMatchObject({status:401,body:{error:'Sign in first'}})
  expect(await api('staff/me',{as:S.rejected})).toMatchObject({status:401,body:{error:'Sign in again'}})
  expect(await api('staff/me',{as:token(S.manager,{session:'unverified'})})).toMatchObject({status:403,body:{error:'Enter the sign-in code we emailed you',code:'email_code_required'}})
  const temporary={guardium_temporary_password_until:new Date(Date.now()+3600000).toISOString()}
  expect(await api('staff/me',{as:token(S.manager,{app_metadata:temporary})})).toMatchObject({status:403,body:{error:'Finish temporary password setup first'}})
 })
 test('disabled staff, revoked sessions and unknown users are refused; current staff are admitted',async()=>{
  expect(await api('staff/me',{as:S.disabled})).toMatchObject({status:403,body:{error:'Staff access is unavailable'}})
  expect(await api('staff/me',{as:S.revoked})).toMatchObject({status:403,body:{error:'Staff access is unavailable'}})
  expect(await api('staff/me',{as:S.stranger})).toMatchObject({status:403,body:{error:'Staff access is unavailable'}})
  expect(await api('staff/me',{as:S.issuer})).toMatchObject({status:200,body:{id:S.issuer,permissions:['issue','inventory']}})
 })
 test('API responses carry security headers and are never cached',async()=>{
  const res=await api('staff/me',{as:S.issuer})
  expect(res.headers.get('cache-control')).toBe('no-store')
  expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  expect(res.headers.get('x-frame-options')).toBe('DENY')
  expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'")
 })
})

describe('emailed sign-in codes',()=>{
 const codeIn=(text:string)=>text.match(/\b(\d{6})\b/)![1]
 const wrong=(code:string)=>String((Number(code)+1)%1000000).padStart(6,'0')
 beforeEach(async()=>{await q(`delete from inventory.audit where action in ('staff.sign_in_code_sent','staff.password_changed')`)})
 test('an unverified session reaches no staff route until its emailed code is verified',async()=>{
  const as=token(S.issuer,{session:'code-happy'})
  for(const path of ['staff/me','staff/records'])expect(await api(path,{as})).toMatchObject({status:403,body:{code:'email_code_required'}})
  factors[S.issuer]=[{id:'00000000-0000-4000-8000-0000000f0001',factor_type:'totp',status:'verified'}]
  const sent=await api('session/email-code',{as,body:{}})
  expect(sent).toMatchObject({status:200,body:{sentTo:'1••••@example.test',expiresInSeconds:600,resendAfterSeconds:60}})
  expect(mail).toHaveLength(1)
  expect(mail[0].to).toEqual([S.issuer+'@example.test'])
  const code=codeIn(mail[0].text)
  expect(JSON.stringify(sent.body)).not.toContain(code)
  expect(await api('session/email-code/verify',{as,body:{code:wrong(code)}})).toMatchObject({status:400,body:{code:'code_wrong'}})
  expect(await api('session/email-code/verify',{as,body:{code:'12345'}})).toMatchObject({status:400,body:{error:'Enter the 6-digit code from the email.'}})
  expect(await api('session/email-code/verify',{as,body:{code}})).toMatchObject({status:200,body:{ok:true}})
  expect(deletedFactors).toEqual(['00000000-0000-4000-8000-0000000f0001'])
  delete factors[S.issuer]
  expect(await api('staff/me',{as})).toMatchObject({status:200,body:{id:S.issuer}})
  // A used code is gone.
  expect(await api('session/email-code/verify',{as,body:{code}})).toMatchObject({status:400,body:{code:'code_expired'}})
  const rows=await q(`select action from inventory.audit where actor=$1 and action like 'staff.sign_in%' order by id`,[S.issuer])
  expect(rows.map(r=>r.action)).toEqual(expect.arrayContaining(['staff.sign_in_code_sent','staff.sign_in_code_rejected','staff.sign_in_verified']))
 })
 test('a code works only for the session it was sent to',async()=>{
  await api('session/email-code',{as:token(S.approver,{session:'code-a'}),body:{}})
  const code=codeIn(mail[0].text)
  expect(await api('session/email-code/verify',{as:token(S.approver,{session:'code-b'}),body:{code}})).toMatchObject({status:400,body:{code:'code_expired'}})
  expect(await api('staff/me',{as:token(S.approver,{session:'code-b'})})).toMatchObject({status:403,body:{code:'email_code_required'}})
 })
 test('five wrong codes lock the code; expired codes are refused',async()=>{
  const as=token(S.supervisor,{session:'code-lock'})
  await api('session/email-code',{as,body:{}})
  const code=codeIn(mail[0].text)
  for(let i=0;i<4;i++)expect(await api('session/email-code/verify',{as,body:{code:wrong(code)}})).toMatchObject({body:{code:'code_wrong'}})
  expect(await api('session/email-code/verify',{as,body:{code:wrong(code)}})).toMatchObject({status:400,body:{code:'code_locked'}})
  expect(await api('session/email-code/verify',{as,body:{code}})).toMatchObject({status:400,body:{code:'code_locked'}})
  const late=token(S.supervisor,{session:'code-late'})
  await api('session/email-code',{as:late,body:{}})
  await q(`update inventory.sign_in_codes set expires_at=now()-interval '1 second' where session_id='code-late'`)
  expect(await api('session/email-code/verify',{as:late,body:{code:codeIn(mail[1].text)}})).toMatchObject({status:400,body:{code:'code_expired'}})
 })
 test('resends wait a minute, sends are capped per hour, and mail failures record nothing',async()=>{
  const as=token(S.exporter,{session:'code-resend'})
  expect(await api('session/email-code',{as,body:{}})).toMatchObject({status:200})
  expect(await api('session/email-code',{as,body:{}})).toMatchObject({status:429,body:{error:'Wait a minute before asking for another code.'}})
  for(let i=0;i<4;i++)expect(await api('session/email-code',{as:token(S.exporter,{session:'code-cap-'+i}),body:{}})).toMatchObject({status:200})
  expect(await api('session/email-code',{as:token(S.exporter,{session:'code-cap-x'}),body:{}})).toMatchObject({status:429})
  expect(mail).toHaveLength(5)
  mailOk=false
  expect(await api('session/email-code',{as:token(S.gps,{session:'code-fail'}),body:{}})).toMatchObject({status:503})
  expect(await q(`select * from inventory.sign_in_codes where session_id='code-fail'`)).toEqual([])
  expect(await api('session/email-code',{as:token(S.gps,{session:'code-off'}),body:{},env:{RESEND_API_KEY:undefined}})).toMatchObject({status:503})
 })
 test('code routes refuse disabled staff and unfinished setup',async()=>{
  expect(await api('session/email-code',{as:token(S.disabled,{session:'code-x'}),body:{}})).toMatchObject({status:403})
  expect(await api('session/email-code',{as:token(S.revoked,{session:'code-y'}),body:{}})).toMatchObject({status:403})
  const temporary={guardium_temporary_password_until:new Date(Date.now()+3600000).toISOString()}
  expect(await api('session/email-code',{as:token(S.issuer,{session:'code-z',app_metadata:temporary}),body:{}})).toMatchObject({status:403,body:{error:'Finish temporary password setup first'}})
  expect(mail).toEqual([])
 })
 test('signing out ends the verified session',async()=>{
  const as=token(S.gps,{session:'code-out'})
  await api('session/email-code',{as,body:{}})
  await api('session/email-code/verify',{as,body:{code:codeIn(mail[0].text)}})
  expect(await api('staff/me',{as})).toMatchObject({status:200})
  expect(await api('sign-out',{as,body:{}})).toMatchObject({status:200})
  expect(await api('staff/me',{as})).toMatchObject({status:403,body:{code:'email_code_required'}})
 })
 test('a password change emails a notice, at most three an hour',async()=>{
  for(let i=0;i<4;i++)expect(await api('staff/password-changed',{as:S.manager,body:{}})).toMatchObject({status:200})
  expect(mail).toHaveLength(3)
  expect(mail[0]).toMatchObject({to:[S.manager+'@example.test'],subject:'Your Guardium Inventory password was changed'})
 })
})

describe('permissions are enforced by the server',()=>{
 test('an approver cannot read stock or movements, or post movements',async()=>{
  expect(await api('staff/stock',{as:S.approver})).toMatchObject({status:403,body:{error:'Permission required'}})
  expect(await api('staff/movements',{as:S.approver})).toMatchObject({status:403})
  expect(await api('staff/holdings',{as:S.approver})).toMatchObject({status:403})
  expect(await api('staff/movements',{as:S.approver,body:issue()})).toMatchObject({status:403})
  expect((await available()).available).toBe(5)
 })
 test('an issuer cannot approve requests or manage accounts; only superadmins see accounts',async()=>{
  expect(await api('staff/requests/'+uuid(),{as:S.issuer,body:{status:'approved',employee:R.jordan}})).toMatchObject({status:403})
  expect(await api('staff/accounts',{as:S.issuer})).toMatchObject({status:403,body:{error:'Superadmin access is required'}})
  expect(await api('staff/accounts',{as:S.manager,body:{id:S.manager,email:'x@example.test',active:false,permissions:[],sites:[]}})).toMatchObject({status:403,body:{error:'Account change is restricted'}})
 })
 test('record writes need the matching permission, and requests and checks cannot be written directly',async()=>{
  expect(await api('staff/records/item',{as:S.approver,body:{data:{name:'X',sku:'X-1',size:'',manufacturer:'',category:'uniform',threshold:0,requestable:true}}})).toMatchObject({status:403})
  expect(await api('staff/records/request',{as:S.manager,body:{data:{}}})).toMatchObject({status:400,body:{error:'Unknown record type'}})
  expect(await api('staff/records/check',{as:S.manager,body:{data:{}}})).toMatchObject({status:400,body:{error:'Unknown record type'}})
 })
 test('records are filtered by role and site, and GPS is removed without the gps permission',async()=>{
  await q(`insert into inventory.records(kind,data) values('check',$1),('check',$2)`,[JSON.stringify({site:R.siteA,checked:'2026-11-30T10:00:00Z',lines:[],gps:{lat:53.5,lon:-113.4,accuracy:12},reason:''}),JSON.stringify({site:R.siteB,checked:'2026-11-30T11:00:00Z',lines:[],gps:null,reason:'Denied'})])
  const supervisor=(await api('staff/records',{as:S.supervisor})).body as any[]
  expect([...new Set(supervisor.map(r=>r.kind))].sort()).toEqual(['check','site'])
  expect(supervisor.filter(r=>r.kind==='site').map(r=>r.id)).toEqual([R.siteA])
  expect(supervisor.filter(r=>r.kind==='check').every(r=>r.data.site===R.siteA&&!('gps' in r.data))).toBe(true)
  const approver=(await api('staff/records',{as:S.approver})).body as any[]
  expect([...new Set(approver.map(r=>r.kind))].sort()).toEqual(['employee','item','location','terms'])
  expect(approver.some(r=>r.kind==='terms'&&r.closed_at)).toBe(false)
  const gps=(await api('staff/records',{as:S.gps})).body as any[]
  expect(gps.some(r=>r.kind==='check'&&r.data.gps)).toBe(true)
 })
})

describe('uniform request → approval → handover',()=>{
 let request=''
 test('the public form needs Turnstile and only accepts requestable uniforms',async()=>{
  const form={name:'Jordan Avery',phone:'780-555-0142',signature:'Jordan Avery',token:'t',lines:[{item:R.shirt,quantity:3}]}
  turnstileOk=false
  expect(await api('public/requests',{body:form})).toMatchObject({status:400,body:{error:'Complete verification again'}})
  turnstileOk=true
  expect(await api('public/requests',{body:{...form,lines:[{item:R.boots,quantity:1}]}})).toMatchObject({status:400,body:{error:'Item is unavailable for requests'}})
  const created=await api('public/requests',{body:form})
  expect(created.status).toBe(201)
  request=created.body.id
  const catalogue=(await api('public/catalogue')).body as any[]
  expect(catalogue.map(c=>c.id)).toContain(R.shirt)
  expect(catalogue.map(c=>c.id)).not.toContain(R.boots)
  expect(Object.keys(catalogue[0]).sort()).toEqual(['id','name','size'])
 })
 test('approval needs a current employee and leaves stock untouched',async()=>{
  expect(await api('staff/requests/'+request,{as:S.approver,body:{status:'approved'}})).toMatchObject({status:400,body:{error:'Verify the employee first'}})
  expect(await api('staff/requests/'+request,{as:S.approver,body:{status:'approved',employee:R.ended}})).toMatchObject({status:409,body:{error:'This employee’s employment has ended. Choose a current employee.'}})
  expect(await api('staff/requests/'+request,{as:S.approver,body:{status:'approved',employee:R.jordan}})).toMatchObject({status:200})
  expect((await available()).available).toBe(5)
  expect(await api('staff/requests/'+request,{as:S.approver,body:{status:'declined'}})).toMatchObject({status:409,body:{error:'Request was already reviewed'}})
 })
 test('handover deducts stock, tracks partial issue and refuses over-issue or the wrong employee',async()=>{
  expect(await api('staff/movements',{as:S.issuer,body:issue({request,employee:R.lee})})).toMatchObject({status:409,body:{error:'Request cannot be issued'}})
  expect(await api('staff/movements',{as:S.issuer,body:issue({request,quantity:2})})).toMatchObject({status:200})
  expect((await available()).available).toBe(3)
  const [row]=await q('select data,closed_at from inventory.records where id=$1',[request])
  expect(row.data).toMatchObject({status:'partial',issued:{[R.shirt]:2}})
  expect(row.closed_at).toBeNull()
  expect(await api('staff/movements',{as:S.issuer,body:issue({request,quantity:2})})).toMatchObject({status:409,body:{error:'Quantity exceeds request'}})
  expect(await api('staff/movements',{as:S.issuer,body:issue({request,quantity:1})})).toMatchObject({status:200})
  const [done]=await q('select data,closed_at from inventory.records where id=$1',[request])
  expect(done.data.status).toBe('issued')
  expect(done.closed_at).not.toBeNull()
  expect((await available()).available).toBe(2)
 })
 test('issue needs the employee acknowledgement against the current terms',async()=>{
  expect(await api('staff/movements',{as:S.issuer,body:issue({accepted:false})})).toMatchObject({status:400,body:{error:'Employee acknowledgement is required'}})
  expect(await api('staff/movements',{as:S.issuer,body:issue({terms:R.oldTerms})})).toMatchObject({status:409,body:{error:'Reload current terms'}})
  expect((await available()).available).toBe(2)
 })
})

describe('stock integrity',()=>{
 test('a retried movement is applied once; reusing its id as someone else is refused',async()=>{
  await q('update inventory.stock set available=5,inspection=0 where item=$1 and location=$2',[R.shirt,R.loc])
  const once=issue({employee:R.lee})
  expect(await api('staff/movements',{as:S.issuer,body:once})).toMatchObject({status:200})
  expect(await api('staff/movements',{as:S.issuer,body:once})).toMatchObject({status:200})
  expect((await available()).available).toBe(4)
  expect(await api('staff/movements',{as:S.manager,body:once})).toMatchObject({status:409,body:{error:'Operation ID already in use'}})
  expect(Number((await q('select count(*) n from inventory.movements where id=$1',[once.id]))[0].n)).toBe(1)
 })
 // PGlite is a single Postgres session, so true parallel transactions (row-lock contention) need a real Postgres
 // staging check; here two competing issues for the same stock run back to back.
 test('stock never goes negative, including competing issues',async()=>{
  await q('update inventory.stock set available=5 where item=$1 and location=$2',[R.shirt,R.loc])
  expect(await api('staff/movements',{as:S.issuer,body:issue({quantity:6})})).toMatchObject({status:409,body:{error:'Insufficient stock'}})
  const results=[]
  for(const body of [issue({quantity:4}),issue({quantity:4,employee:R.lee})])results.push(await api('staff/movements',{as:S.issuer,body}))
  expect(results.map(r=>r.status).sort()).toEqual([200,409])
  expect((await available()).available).toBe(1)
  expect(Number((await q('select count(*) n from inventory.stock where available<0 or inspection<0'))[0].n)).toBe(0)
 })
 test('returns go to inspection, cannot exceed what is held, and re-enter stock only when cleared',async()=>{
  const ret={id:uuid(),kind:'return',item:R.shirt,location:R.loc,employee:R.lee,quantity:1,reason:'Replacement needed',condition:'Worn'}
  const heldByLee=(await api('staff/holdings',{as:S.issuer})).body.find((h:any)=>h.employee===R.lee&&h.item===R.shirt).quantity
  expect(await api('staff/movements',{as:S.issuer,body:{...ret,id:uuid(),quantity:heldByLee+1}})).toMatchObject({status:409,body:{error:'Quantity exceeds outstanding items'}})
  const before=await available()
  expect(await api('staff/movements',{as:S.issuer,body:ret})).toMatchObject({status:200})
  expect(await available()).toEqual({available:before.available,inspection:before.inspection+1})
  expect(await api('staff/movements',{as:S.issuer,body:{id:uuid(),kind:'clear',item:R.shirt,location:R.loc,quantity:1,reason:'Inspected'}})).toMatchObject({status:200})
  expect(await available()).toEqual({available:before.available+1,inspection:before.inspection})
 })
 test('holdings cover the full history (issued minus returned, lost and damaged), beyond the 500-movement list',async()=>{
  const lostId=uuid()
  const heldBefore=(await api('staff/holdings',{as:S.issuer})).body.find((h:any)=>h.employee===R.jordan)?.quantity??0
  expect(await api('staff/movements',{as:S.issuer,body:{id:lostId,kind:'lost',item:R.shirt,location:R.loc,employee:R.jordan,quantity:1,reason:'Lost on shift',condition:'Lost'}})).toMatchObject({status:200})
  const after=(await api('staff/holdings',{as:S.issuer})).body.find((h:any)=>h.employee===R.jordan)?.quantity??0
  expect(after).toBe(heldBefore-1)
  // Older movements than the 500 the list endpoint returns still count.
  await q(`insert into inventory.movements(id,item,location,employee,actor,kind,quantity,details,created_at) select gen_random_uuid(),$1,$2,null,$3,'receive',1,'{}'::jsonb,now() from generate_series(1,520)`,[R.shirt,R.loc,S.manager])
  expect(((await api('staff/movements',{as:S.issuer})).body as any[]).length).toBe(500)
  expect((await api('staff/holdings',{as:S.issuer})).body.find((h:any)=>h.employee===R.jordan)?.quantity??0).toBe(after)
 })
})

describe('site checks',()=>{
 const check=(site:string,extra:Record<string,unknown>={})=>({id:uuid(),site,version:'v1',checked:new Date().toISOString(),lines:[{name:'Radio',status:'present',notes:''}],gps:null,reason:'Indoors',...extra})
 test('a supervisor can sync only checks for assigned sites, once per report',async()=>{
  expect(await api('staff/checks',{as:S.supervisor,body:check(R.siteB)})).toMatchObject({status:403,body:{error:'Site access has changed'}})
  const report=check(R.siteA)
  expect(await api('staff/checks',{as:S.supervisor,body:report})).toMatchObject({status:200})
  expect(await api('staff/checks',{as:S.supervisor,body:report})).toMatchObject({status:200})
  expect(Number((await q(`select count(*) n from inventory.records where id=$1`,[report.id]))[0].n)).toBe(1)
  expect(await api('staff/checks',{as:S.supervisor,body:check(R.siteA,{reason:''})})).toMatchObject({status:400,body:{error:'Record why location is unavailable'}})
 })
})

describe('exports and retention',()=>{
 test('GPS exports need the gps permission; exports neutralise spreadsheet formulas and are audited',async()=>{
  expect(await api('staff/export',{as:S.exporter,body:{kind:'gps',expiryOnly:false,includeGps:false}})).toMatchObject({status:403})
  expect(await api('staff/export',{as:S.exporter,body:{kind:'check',expiryOnly:false,includeGps:true}})).toMatchObject({status:403})
  await q(`insert into inventory.records(kind,data) values('employee',$1)`,[JSON.stringify({name:'=HYPERLINK("http://x")',phone:'',number:'',group:'',ended:null})])
  const out=await api('staff/export',{as:S.exporter,body:{kind:'employee',expiryOnly:false,includeGps:false}})
  expect(out.status).toBe(200)
  expect(out.body.csv).not.toMatch(/(^|,)"=HYPERLINK/m)
  expect(Number((await q(`select count(*) n from inventory.audit where actor=$1 and action='export.employee'`,[S.exporter]))[0].n)).toBe(1)
 })
 test('open requests now expire one year after submission; closed requests one year after closure',async()=>{
  const [open]=await q<{id:string}>(`insert into inventory.records(kind,data,created_at) values('request',$1,'2025-02-01T12:00:00Z') returning id`,[JSON.stringify({name:'Old pending',phone:'780-555-0199',status:'pending',lines:[],issued:{}})])
  const [closed]=await q<{id:string}>(`insert into inventory.records(kind,data,created_at,closed_at) values('request',$1,'2025-01-01T12:00:00Z','2025-06-01T12:00:00Z') returning id`,[JSON.stringify({name:'Old issued',status:'issued',lines:[],issued:{}})])
  const expiry=async(rid:string)=>new Date((await q<{expires:string}>('select expires from inventory.expiry where id=$1',[rid]))[0].expires).toISOString()
  expect(await expiry(open.id)).toBe('2026-02-01T12:00:00.000Z')
  expect(await expiry(closed.id)).toBe('2026-06-01T12:00:00.000Z')
 })
})
