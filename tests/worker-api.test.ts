// Integration tests for the real API (src/worker.ts) against Postgres: PGlite loaded with supabase/initial-setup.sql,
// reached over the Postgres wire protocol exactly as the Worker connects through Hyperdrive.
// Only Supabase Auth (/auth/v1/user, used by getClaims for HS256 tokens) and Turnstile are stubbed, at the network edge.
import {afterAll,beforeAll,beforeEach,describe,expect,test,vi} from 'vitest'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'
import {PGLiteSocketServer} from '@electric-sql/pglite-socket'
import worker,{app} from '../src/worker'

const SUPABASE='https://test-project.supabase.co'
const id=(group:number,n:number)=>`${group}0000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const S={manager:id(1,1),approver:id(1,2),issuer:id(1,3),supervisor:id(1,4),exporter:id(1,5),gps:id(1,6),disabled:id(1,7),revoked:id(1,8),stranger:id(1,9),rejected:id(1,10)}
const R={loc:id(2,1),siteA:id(2,2),siteB:id(2,3),shirt:id(2,4),boots:id(2,5),jordan:id(2,6),ended:id(2,7),lee:id(2,8),terms:id(2,9),oldTerms:id(2,10)}
const now=()=>Math.floor(Date.now()/1000)
const b64=(v:unknown)=>Buffer.from(JSON.stringify(v)).toString('base64url')
/** Unsigned HS256 token; getClaims trusts it only after the (stubbed) Auth server accepts it. */
function token(sub:string,{aal='aal1',app_metadata={} as Record<string,unknown>,iat=now()}={}){
 return b64({alg:'HS256',typ:'JWT'})+'.'+b64({sub,aud:'authenticated',role:'authenticated',aal,iat,exp:iat+3600,app_metadata,amr:[{method:'password',timestamp:iat}],session_id:'s-'+sub})+'.c2ln'
}
let turnstileOk=true
let db:PGlite,server:PGLiteSocketServer,env:Record<string,unknown>
const realFetch=globalThis.fetch

async function api(path:string,{as,body,host='staff.guardiumsecurity.com'}:{as?:string;body?:unknown;host?:string}={}){
 const headers:Record<string,string>={}
 if(as)headers.authorization='Bearer '+(as.includes('.')?as:token(as))
 if(body!==undefined)headers['content-type']='application/json'
 const res=await worker.fetch(new Request(`https://${host}/api/${path}`,{method:body===undefined?'GET':'POST',headers,body:body===undefined?undefined:JSON.stringify(body)}),env as never)
 return {status:res.status,headers:res.headers,body:await res.json() as any}
}
const q=async<T=any>(text:string,params:unknown[]=[])=>(await db.query<T>(text,params)).rows
const available=async(item=R.shirt,location=R.loc)=>(await q<{available:number;inspection:number}>('select available,inspection from inventory.stock where item=$1 and location=$2',[item,location]))[0]
const uuid=()=>crypto.randomUUID()
const issue=(extra:Record<string,unknown>={})=>({id:uuid(),kind:'issue',item:R.shirt,location:R.loc,employee:R.jordan,quantity:1,reason:'Handover',terms:R.terms,accepted:true,signature:'Jordan Avery',...extra})

const covered=new Set<string>()
/** Calls a write route and asserts the newest audit row is the one it should have written (spec L2). Records the route so the final route guard (L6) can check every write route has a case. */
async function expectLogged<T extends {status:number}>(route:string,call:()=>Promise<T>,want:{action:string;actor:string|null;record:string|null}|((res:T)=>{action:string;actor:string|null;record:string|null}),status=200){
 const [{last}]=await q<{last:string}>('select coalesce(max(id),0)::text last from inventory.audit')
 const res=await call()
 expect(res.status,route).toBe(status)
 const [newest]=await q<{id:string;action:string;actor:string|null;record:string|null}>('select a.id::text id,a.action,a.actor,a.record from inventory.audit a order by a.id desc limit 1')
 expect(Number(newest.id),route+' wrote no entry').toBeGreaterThan(Number(last))
 expect(newest).toMatchObject(typeof want==='function'?want(res):want)
 covered.add(route)
 return res
}
/** Runs a refused call and asserts it wrote no audit entry. */
async function expectNotLogged<T extends {status:number}>(call:()=>Promise<T>,status:number){
 const total=async()=>(await q<{n:string}>('select count(*) n from inventory.audit'))[0].n
 const before=await total()
 expect((await call()).status).toBe(status)
 expect(await total()).toBe(before)
}
const tempUntil=()=>new Date(Date.now()+3600000).toISOString()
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
 env={SUPABASE_URL:SUPABASE,SUPABASE_PUBLISHABLE_KEY:'publishable',SUPABASE_SECRET_KEY:'secret',DATABASE_URL:`postgres://postgres:postgres@${server.getServerConn()}/postgres`,TURNSTILE_SITE_KEY:'site',TURNSTILE_SECRET:'turnstile-secret'}
 vi.stubGlobal('fetch',async(input:RequestInfo|URL,init?:RequestInit)=>{
  const url=input instanceof Request?input.url:String(input)
  if(url.startsWith(SUPABASE+'/auth/v1/user')){
   const auth=new Headers(init?.headers??(input instanceof Request?input.headers:undefined)).get('authorization')||''
   const claims=JSON.parse(Buffer.from(auth.replace(/^Bearer /,'').split('.')[1]||'e30','base64url').toString())
   if(!claims.sub||claims.sub===S.rejected)return Response.json({code:401,msg:'invalid JWT'},{status:401})
   return Response.json({id:claims.sub,aud:'authenticated',role:'authenticated',app_metadata:claims.app_metadata,user_metadata:{},created_at:'2026-11-30T00:00:00Z'})
  }
  if(url===SUPABASE+'/auth/v1/admin/users'&&init?.method==='POST'){
   const sent=JSON.parse(String(init.body))
   return Response.json({id:crypto.randomUUID(),email:sent.email,app_metadata:sent.app_metadata??{},user_metadata:{},aud:'authenticated',created_at:'2026-12-22T00:00:00Z'})
  }
  const adminUser=url.match(/^https:\/\/test-project\.supabase\.co\/auth\/v1\/admin\/users\/([0-9a-f-]{36})$/)
  if(adminUser){// getUserById and updateUserById: an account still on its temporary password
   const user={id:adminUser[1],email:adminUser[1]+'@example.test',app_metadata:{guardium_temporary_password_until:tempUntil()},user_metadata:{},aud:'authenticated',created_at:'2026-12-22T00:00:00Z'}
   return Response.json(user)
  }
  if(url===SUPABASE+'/auth/v1/token?grant_type=password'&&init?.method==='POST'){// signInWithPassword: only the right temporary password works
   const sent=JSON.parse(String(init.body))
   if(sent.password!=='Temporary-pass-1!')return Response.json({code:400,error_code:'invalid_credentials',msg:'Invalid login credentials'},{status:400})
   return Response.json({access_token:'a.b.c',token_type:'bearer',expires_in:3600,refresh_token:'r',user:{id:String(sent.email).split('@')[0],email:sent.email,app_metadata:{},user_metadata:{},aud:'authenticated',created_at:'2026-12-22T00:00:00Z'}})
  }
  if(url.startsWith('https://challenges.cloudflare.com/turnstile/'))return Response.json({success:turnstileOk,hostname:'staff.guardiumsecurity.com'})
  return realFetch(input as RequestInfo,init)
 })
},30000)
afterAll(async()=>{vi.unstubAllGlobals();await server?.stop();await db?.close()})
beforeEach(()=>{turnstileOk=true})

describe('authentication and session rules',()=>{
 test('rejects missing, rejected and unfinished-setup sessions; a password-only session is enough',async()=>{
  expect(await api('me')).toMatchObject({status:404})// no /api/me route: staff routes live under /api/staff
  expect(await api('staff/me')).toMatchObject({status:401,body:{error:'Sign in first'}})
  expect(await api('staff/me',{as:S.rejected})).toMatchObject({status:401,body:{error:'Sign in again'}})
  expect(await api('staff/me',{as:token(S.manager,{aal:'aal1'})})).toMatchObject({status:200,body:{id:S.manager}})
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
  await expectLogged('POST /api/staff/requests/:id',()=>api('staff/requests/'+request,{as:S.approver,body:{status:'approved',employee:R.jordan}}),{action:'request.approved',actor:S.approver,record:request})
  await expectNotLogged(()=>api('staff/requests/'+request,{as:S.approver,body:{status:'approved',employee:R.jordan}}),409)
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

describe('activity log: records and accounts',()=>{
 const boots=(threshold:number)=>({name:'Test boots',sku:'TEST-BOOTS',size:'10',manufacturer:'',category:'site',threshold,requestable:false,serialized:false})
 const auditRows=(record:string,action:string)=>q<{actor:string|null;details:any}>('select actor,details from inventory.audit where record=$1 and action=$2 order by id',[record,action])
 const count=async(action:string)=>Number((await q('select count(*) n from inventory.audit where action=$1',[action]))[0].n)
 test('an item edit is logged with its field changes',async()=>{
  expect((await api('staff/records/item',{as:S.issuer,body:{id:R.boots,data:boots(0)}})).status).toBe(200)
  const before=(await auditRows(R.boots,'item.save')).length
  await expectLogged('POST /api/staff/records/:kind',()=>api('staff/records/item',{as:S.issuer,body:{id:R.boots,data:boots(3)}}),{action:'item.save',actor:S.issuer,record:R.boots})
  const rows=await auditRows(R.boots,'item.save')
  expect(rows).toHaveLength(before+1)
  expect(rows[before]).toMatchObject({actor:S.issuer,details:{created:false,changes:[{field:'threshold',before:0,after:3}]}})
 })
 test('a new employee logs field names only',async()=>{
  const res=await api('staff/records/employee',{as:S.manager,body:{data:{name:'Zed Unique',phone:'780-555-0177',number:'T7777',group:'Static guards',ended:null}}})
  expect(res.status).toBe(200)
  const [created]=await q<{id:string}>(`select id from inventory.records where kind='employee' and data->>'number'='T7777'`)
  const [log]=await auditRows(created.id,'employee.save')
  expect(log.details.created).toBe(true)
  expect(log.details.changes.length).toBeGreaterThan(0)
  for(const change of log.details.changes)expect(Object.keys(change)).toEqual(['field'])
  expect(JSON.stringify(log.details)).not.toContain('Zed Unique')
 })
 test('a refused save writes nothing',async()=>{
  const before=await count('item.save')
  expect((await api('staff/records/item',{as:S.approver,body:{id:R.boots,data:boots(5)}})).status).toBe(403)
  expect(await count('item.save')).toBe(before)
 })
 test('a failing log insert rolls the save back',async()=>{
  const before=await count('item.save')
  await q(`alter table inventory.audit add constraint test_no_item_save check (action <> 'item.save') not valid`)
  try{
   expect((await api('staff/records/item',{as:S.issuer,body:{id:R.boots,data:boots(9)}})).status).toBe(500)
  }finally{await q('alter table inventory.audit drop constraint test_no_item_save')}
  expect((await q('select data from inventory.records where id=$1',[R.boots]))[0].data.threshold).toBe(3)
  expect(await count('item.save')).toBe(before)
 })
 test('account changes are logged without the email, and a missing name keeps the stored one',async()=>{
  const email='new@example.test'
  const made=await expectLogged('POST /api/staff/accounts',()=>api('staff/accounts',{as:S.manager,body:{email,active:true,permissions:['issue'],sites:[],name:'K. Osei'}}),res=>({action:'staff.access',actor:S.manager,record:res.body.id}))
  const [first]=await auditRows(made.body.id,'staff.access')
  expect(first.details).toEqual({created:true,changes:[{field:'active',after:true},{field:'permissions',added:['issue'],removed:[]},{field:'name'}]})
  expect(JSON.stringify(first.details)).not.toContain(email)
  expect((await api('staff/accounts',{as:S.manager,body:{id:made.body.id,email,active:true,permissions:['issue','inventory'],sites:[]}})).status).toBe(200)
  const rows=await auditRows(made.body.id,'staff.access')
  expect(rows[1].details).toEqual({created:false,changes:[{field:'permissions',added:['inventory'],removed:[]}]})
  const list=await api('staff/accounts',{as:S.manager})
  expect(list.body.find((a:any)=>a.id===made.body.id)).toMatchObject({name:'K. Osei'})
 })
 test('name rules: blank becomes null, 81 characters is refused',async()=>{
  const made=await api('staff/accounts',{as:S.manager,body:{email:'blank@example.test',active:true,permissions:[],sites:[],name:'  '}})
  expect(made.status).toBe(200)
  const list=await api('staff/accounts',{as:S.manager})
  expect(list.body.find((a:any)=>a.id===made.body.id).name).toBeNull()
  expect((await api('staff/accounts',{as:S.manager,body:{email:'long@example.test',active:true,permissions:[],sites:[],name:'x'.repeat(81)}})).status).toBe(400)
 })
 test('app is a named export',()=>{
  expect(app.routes.some(r=>r.method==='POST'&&r.path==='/api/staff/records/:kind')).toBe(true)
 })
})

describe('activity log: every write',()=>{
 const entries=(action:string,where='true',params:unknown[]=[])=>q<{actor:string|null;record:string|null;details:any}>(`select actor,record,details from inventory.audit where action=$1 and ${where} order by id`,[action,...params])
 const count=async(action:string)=>Number((await q('select count(*) n from inventory.audit where action=$1',[action]))[0].n)
 test('a public request is logged with a null actor and field names only',async()=>{
  turnstileOk=true
  const created=await expectLogged('POST /api/public/requests',()=>api('public/requests',{body:{name:'Quincy Logged',phone:'780-555-0188',signature:'Quincy Logged',token:'t',lines:[{item:R.shirt,quantity:1}]}}),res=>({action:'request.submitted',actor:null,record:res.body.id}),201)
  const [log]=await entries('request.submitted','record=$2',[created.body.id])
  expect(log.actor).toBeNull()
  expect(log.details.created).toBe(true)
  expect(log.details.changes.length).toBeGreaterThan(0)
  for(const change of log.details.changes)expect(Object.keys(change)).toEqual(['field'])
  expect(JSON.stringify(log)).not.toContain('Quincy')
 })
 test('an issue is logged without the employee, and a replay adds nothing',async()=>{
  await q('update inventory.stock set available=5 where item=$1 and location=$2',[R.shirt,R.loc])
  const body=issue()
  await expectLogged('POST /api/staff/movements',()=>api('staff/movements',{as:S.issuer,body}),{action:'stock.issue',actor:S.issuer,record:body.id})
  const [log]=await entries('stock.issue','record=$2',[body.id])
  expect(log.actor).toBe(S.issuer)
  expect(log.details).toEqual({item:R.shirt,location:R.loc,quantity:1})
  expect(JSON.stringify(log.details)).not.toContain(R.jordan)
  expect((await api('staff/movements',{as:S.issuer,body})).status).toBe(200)
  expect(await entries('stock.issue','record=$2',[body.id])).toHaveLength(1)
 })
 describe('push',()=>{
  const sub=(n:string)=>({endpoint:'https://fcm.googleapis.com/fcm/send/'+n,keys:{p256dh:'A'.repeat(87),auth:'B'.repeat(22)}})
  const vapid=['VAPID_PUBLIC_KEY','VAPID_PRIVATE_KEY','VAPID_SUBJECT']
  test('subscribe and unsubscribe are logged without the endpoint; an unknown endpoint logs nothing',async()=>{
   for(const k of vapid)env[k]='dummy'
   try{
    const on=await count('notifications.on'),off=await count('notifications.off')
    const mine=sub('abc')
    await expectLogged('POST /api/staff/push/subscribe',()=>api('staff/push/subscribe',{as:S.supervisor,body:mine}),{action:'notifications.on',actor:S.supervisor,record:null})
    expect(await count('notifications.on')).toBe(on+1)
    const [log]=(await entries('notifications.on','actor=$2',[S.supervisor])).slice(-1)
    expect(log).toMatchObject({actor:S.supervisor,record:null,details:null})
    expect((await api('staff/push/unsubscribe',{as:S.supervisor,body:{endpoint:sub('unknown').endpoint}})).status).toBe(200)
    expect(await count('notifications.off')).toBe(off)
    await expectLogged('POST /api/staff/push/unsubscribe',()=>api('staff/push/unsubscribe',{as:S.supervisor,body:{endpoint:mine.endpoint}}),{action:'notifications.off',actor:S.supervisor,record:null})
    expect(await count('notifications.off')).toBe(off+1)
    expect(JSON.stringify(await q('select * from inventory.audit where action like $1',['notifications.%']))).not.toContain('fcm.googleapis.com')
   }finally{for(const k of vapid)delete env[k]}
  })
 })
 test('hold, export and import carry their details',async()=>{
  await expectLogged('POST /api/staff/retention/hold',()=>api('staff/retention/hold',{as:S.manager,body:{kind:'employee',id:R.lee,hold:true}}),{action:'retention.hold',actor:S.manager,record:R.lee})
  expect((await entries('retention.hold','record=$2',[R.lee])).slice(-1)[0].details).toEqual({kind:'employee',id:R.lee})
  const out=await expectLogged('POST /api/staff/export',()=>api('staff/export',{as:S.exporter,body:{kind:'employee',expiryOnly:false,includeGps:false}}),{action:'export.employee',actor:S.exporter,record:null})
  const rows=out.body.csv.trim().split('\n').length-1
  expect((await entries('export.employee','actor=$2',[S.exporter])).slice(-1)[0].details).toEqual({expiryOnly:false,includeGps:false,record:null,rows})
  const batch='a'.repeat(64)
  const imported=await expectLogged('POST /api/staff/import/employees',()=>api('staff/import/employees',{as:S.manager,body:{batch,entries:[{row:1,name:'Imported One',phone:'',section:'Static guards'},{row:2,name:'Imported Two',phone:'',section:'Static guards'}]}}),{action:'import.employees',actor:S.manager,record:null})
  expect(imported.body).toEqual({count:2})
  expect((await entries('import.employees')).slice(-1)[0].details).toEqual({rows:2})
 })
 test('a declined request is logged, and a second review is refused without an entry',async()=>{
  const created=await api('public/requests',{body:{name:'Dana Declined',phone:'780-555-0190',signature:'Dana Declined',token:'t',lines:[{item:R.shirt,quantity:1}]}})
  expect(created.status).toBe(201)
  const rid=created.body.id
  await expectNotLogged(()=>api('staff/requests/'+rid,{as:S.issuer,body:{status:'declined'}}),403)
  await expectLogged('POST /api/staff/requests/:id',()=>api('staff/requests/'+rid,{as:S.approver,body:{status:'declined'}}),{action:'request.declined',actor:S.approver,record:rid})
  await expectNotLogged(()=>api('staff/requests/'+rid,{as:S.approver,body:{status:'declined'}}),409)
  await expectNotLogged(()=>api('staff/requests/'+rid,{as:S.approver,body:{status:'approved',employee:R.jordan}}),409)
 })
 test('cancelling an order is logged, and a closed order is refused without an entry',async()=>{
  const supplier=await api('staff/records/supplier',{as:S.manager,body:{data:{name:'Cancel Supply',email:'',phone:'',notes:''}}})
  const order=await api('staff/records/order',{as:S.manager,body:{data:{supplier:supplier.body.id,lines:[{item:R.shirt,quantity:2}]}}})
  expect(order.status).toBe(200)
  await expectNotLogged(()=>api(`staff/orders/${order.body.id}/cancel`,{as:S.approver,body:{}}),403)
  await expectLogged('POST /api/staff/orders/:id/cancel',()=>api(`staff/orders/${order.body.id}/cancel`,{as:S.manager,body:{}}),{action:'order.cancel',actor:S.manager,record:order.body.id})
  await expectNotLogged(()=>api(`staff/orders/${order.body.id}/cancel`,{as:S.manager,body:{}}),409)
 })
 test('a site check is logged once, and one for an unassigned site is refused without an entry',async()=>{
  const report={id:uuid(),site:R.siteA,version:'v1',checked:new Date().toISOString(),lines:[{name:'Radio',status:'present',notes:''}],gps:null,reason:'Indoors'}
  await expectNotLogged(()=>api('staff/checks',{as:S.supervisor,body:{...report,id:uuid(),site:R.siteB}}),403)
  await expectLogged('POST /api/staff/checks',()=>api('staff/checks',{as:S.supervisor,body:report}),{action:'site.check',actor:S.supervisor,record:report.id})
  await expectNotLogged(()=>api('staff/checks',{as:S.supervisor,body:report}),200)// a replay logs nothing
 })
 test('reissuing a temporary password is logged; a superadmin target is refused without an entry',async()=>{
  const made=await api('staff/accounts',{as:S.manager,body:{email:'reissue@example.test',active:true,permissions:['issue'],sites:[]}})
  expect(made.status).toBe(200)
  await expectNotLogged(()=>api(`staff/accounts/${S.manager}/temporary-password`,{as:S.manager,body:{}}),403)
  await expectNotLogged(()=>api(`staff/accounts/${made.body.id}/temporary-password`,{as:S.issuer,body:{}}),403)
  const res=await expectLogged('POST /api/staff/accounts/:id/temporary-password',()=>api(`staff/accounts/${made.body.id}/temporary-password`,{as:S.manager,body:{}}),{action:'staff.temporary_password_reissued',actor:S.manager,record:made.body.id})
  expect(JSON.stringify(await q(`select details from inventory.audit where action='staff.temporary_password_reissued'`))).not.toContain(res.body.temporaryPassword)
 })
 test('releasing a hold is logged with the same details as placing it',async()=>{
  await api('staff/retention/hold',{as:S.manager,body:{kind:'employee',id:R.ended,hold:true}})
  await expectLogged('POST /api/staff/retention/hold',()=>api('staff/retention/hold',{as:S.manager,body:{kind:'employee',id:R.ended,hold:false}}),{action:'retention.release',actor:S.manager,record:R.ended})
  expect((await entries('retention.release','record=$2',[R.ended])).slice(-1)[0].details).toEqual({kind:'employee',id:R.ended})
  await expectNotLogged(()=>api('staff/retention/hold',{as:S.approver,body:{kind:'employee',id:R.ended,hold:false}}),403)
 })
 test('finishing the temporary password is logged under the account itself; a wrong temporary password writes nothing',async()=>{
  const as=token(S.gps,{app_metadata:{guardium_temporary_password_until:tempUntil()}})
  const body={current:'Temporary-pass-1!',password:'Brand-new-pass-2!'}
  await expectNotLogged(()=>api('onboarding/password',{as,body:{...body,current:'Wrong-password-0!'}}),401)
  await expectLogged('POST /api/onboarding/password',()=>api('onboarding/password',{as,body}),{action:'staff.initial_password',actor:S.gps,record:null})
  expect((await entries('staff.initial_password','actor=$2',[S.gps])).slice(-1)[0]).toMatchObject({record:null,details:null})
 })
 test('stock details store ids in lower case, so History and the record filter find them',async()=>{
  const hexItem='abcdefab-cdef-4abc-8def-abcdefabcdef',hexLoc='fedcbafe-dcba-4fed-8cba-fedcbafedcba'
  await q(`insert into inventory.records(id,kind,data) values($1,'item',$2),($3,'location',$4)`,[hexItem,JSON.stringify({name:'Hex item',sku:'HEX-1',size:'',category:'uniform',threshold:0,requestable:false,serialized:false}),hexLoc,JSON.stringify({name:'Hex shelf',type:'shelf'})])
  await q('insert into inventory.stock values($1,$2,5,0)',[hexItem,hexLoc])
  const body=issue({item:hexItem.toUpperCase(),location:hexLoc.toUpperCase()})
  expect((await api('staff/movements',{as:S.issuer,body})).status).toBe(200)
  const [log]=await entries('stock.issue','record=$2',[body.id])
  expect(log.details).toMatchObject({item:hexItem,location:hexLoc})
 })
 test('a failing log insert rolls the movement back',async()=>{
  await q('update inventory.stock set available=5 where item=$1 and location=$2',[R.shirt,R.loc])
  await q(`alter table inventory.audit add constraint test_no_issue check (action <> 'stock.issue') not valid`)
  try{
   expect((await api('staff/movements',{as:S.issuer,body:issue()})).status).toBe(500)
  }finally{await q('alter table inventory.audit drop constraint test_no_issue')}
  expect((await available()).available).toBe(5)
 })
})

describe('activity endpoint',()=>{
 const tag=crypto.randomUUID().slice(0,6)
 const widget={name:'Zorbo '+tag,sku:'ZB-'+tag,size:'XL',manufacturer:'',category:'uniform',threshold:1,requestable:false,serialized:false}
 const names={manager:'Max Manager '+tag,issuer:'Ivy Issuer '+tag}
 let item='',movement='',removed=uuid()
 const list=async(params='',as=S.manager)=>api('staff/activity'+(params?'?'+params:''),{as})
 const ids=(r:{body:{entries:{id:string}[]}})=>r.body.entries.map(e=>e.id)
 const actions=(r:{body:{entries:{action:string}[]}})=>[...new Set(r.body.entries.map(e=>e.action))]
 beforeAll(async()=>{
  await q('update inventory.staff set name=$1 where id=$2',[names.manager,S.manager])
  await q('update inventory.staff set name=$1 where id=$2',[names.issuer,S.issuer])
  item=(await api('staff/records/item',{as:S.manager,body:{data:widget}})).body.id
  await q('insert into inventory.stock values($1,$2,5,0)',[item,R.loc])
  movement=issue({item}).id
  expect((await api('staff/movements',{as:S.issuer,body:{...issue({item}),id:movement}})).status).toBe(200)
  await api('staff/records/employee',{as:S.manager,body:{id:R.jordan,data:{name:'Jordan Avery',phone:'780-555-0142',number:'T1042',group:'Mobile guards',ended:null}}})
  await q(`insert into inventory.audit(actor,action,record) values($1,'item.save',$2)`,[S.manager,removed])
  await q(`insert into inventory.audit(actor,action,record) values($1,'stock.issue',$2)`,[S.issuer,movement])
  await q(`insert into inventory.audit(actor,action) values(null,'retention.run')`)
  await q(`insert into inventory.audit(actor,action,record,details) values(null,'request.submitted',$1,null)`,[uuid()])
 },30000)
 test('newest first, with the actor, record label and the day it can be removed',async()=>{
  const res=await list('person='+S.manager)
  expect(res.status).toBe(200)
  const nums=ids(res).map(Number)
  expect(nums).toEqual([...nums].sort((a,b)=>b-a))
  const save=res.body.entries.find((e:any)=>e.action==='item.save'&&e.record?.id===item)
  expect(save).toMatchObject({actor:{id:S.manager,name:names.manager,email:S.manager+'@example.test'},record:{kind:'item',label:`Zorbo ${tag} · XL`},hold:false,details:{created:true}})
  const [{due}]=await q<{due:Date}>(`select created_at+interval '1 year' due from inventory.audit where id=$1`,[save.id])// Postgres decides, as the day-of-deletion rule does
  expect(save.removableFrom).toBe(due.toISOString())
 })
 test('View all on an asset finds its stock entry, whatever case the asset id was sent in',async()=>{
  const sku='SER-'+tag,it=(await api('staff/records/item',{as:S.manager,body:{data:{...widget,name:'Serial '+tag,sku,serialized:true}}})).body.id
  const asset=(await api('staff/records/asset',{as:S.manager,body:{data:{tag:'AT-'+tag,item:it,serial:'SN'+tag}}})).body.id
  const res=await api('staff/movements',{as:S.manager,body:{id:uuid(),kind:'receive',item:it,location:R.loc,quantity:1,reason:'Delivery',asset:asset.toUpperCase()}})
  expect(res.status).toBe(200)
  const found=await list('record='+asset)
  expect(found.status).toBe(200)
  expect(actions(found)).toContain('stock.receive')
 })
 test('an entry made on 29 February can be removed on 28 February a year on',async()=>{
  const [leap]=await q<{id:string}>(`insert into inventory.audit(actor,action,created_at) values($1,'labels.leap_day','2028-02-29T12:00:00Z') returning id::text`,[S.revoked])
  expect((await list('type=labels&person='+S.revoked)).body.entries.find((e:any)=>e.id===leap.id).removableFrom).toBe('2029-02-28T12:00:00.000Z')
 })
 test('paging with before repeats nothing and covers the same entries',async()=>{
  const all=ids(await list('person='+S.manager+'&limit=200'))
  expect(all.length).toBeGreaterThan(2)
  const seen:string[]=[]
  let before='',pages=0
  for(;;){
   const page=await list('person='+S.manager+'&limit=2'+(before?'&before='+before:''))
   expect(page.status).toBe(200)
   seen.push(...ids(page));pages++
   if(page.body.next===null)break
   expect(page.body.next).toBe(ids(page).at(-1))
   before=page.body.next
  }
  expect(new Set(seen).size).toBe(seen.length)
  expect(seen).toEqual(all)
  expect(pages).toBeGreaterThan(1)
 })
 test('entries are ordered by id even when created_at disagrees',async()=>{
  const [first]=await q<{id:string}>(`insert into inventory.audit(actor,action,created_at) values($1,'labels.order_test','2031-01-02T00:00:00Z') returning id::text`,[S.gps])
  const [second]=await q<{id:string}>(`insert into inventory.audit(actor,action,created_at) values($1,'labels.order_test','2031-01-01T00:00:00Z') returning id::text`,[S.gps])
  expect(ids(await list('type=labels&person='+S.gps))).toEqual([second.id,first.id])
 })
 test('each type returns only its own actions',async()=>{
  const want:Record<string,RegExp>={records:/^(.+\.save|item\.barcode_add)$/,stock:/^(stock\..+|count\.post)$/,requests:/^request\./,orders:/^order\./,access:/^staff\./,exports:/^(export|import)\./,retention:/^retention\./,labels:/^labels\./,notifications:/^notifications\./,checks:/^site\.check$/}
  for(const [type,re] of Object.entries(want)){
   const res=await list('type='+type+'&limit=200')
   expect(res.status).toBe(200)
   for(const a of actions(res))expect(a,type).toMatch(re)
  }
  expect(actions(await list('type=records&limit=200'))).toContain('item.save')
  expect(actions(await list('type=stock&limit=200'))).toContain('stock.issue')
  expect(actions(await list('type=requests&limit=200'))).toContain('request.submitted')
  expect(actions(await list('type=retention&limit=200'))).toContain('retention.run')
 })
 test('person filters by staff member, the public and the system',async()=>{
  const mine=await list('person='+S.issuer+'&limit=200')
  expect(mine.body.entries.length).toBeGreaterThan(0)
  for(const e of mine.body.entries)expect(e.actor.id).toBe(S.issuer)
  const pub=await list('person=public&limit=200')
  expect(pub.body.entries.length).toBeGreaterThan(0)
  for(const e of pub.body.entries)expect(e).toMatchObject({action:'request.submitted',actor:{kind:'public'}})
  const sys=await list('person=system&limit=200')
  expect(sys.body.entries.length).toBeGreaterThan(0)
  for(const e of sys.body.entries)expect(e).toMatchObject({action:'retention.run',actor:{kind:'system'}})
 })
 test('record returns the item\'s saves and its stock entries, old and new',async()=>{
  const res=await list('record='+item)
  expect(actions(res).sort()).toEqual(['item.save','stock.issue'])
  const stock=res.body.entries.filter((e:any)=>e.action==='stock.issue')
  expect(stock).toHaveLength(2)
  expect(stock.map((e:any)=>e.details===null)).toContain(true)
  for(const e of stock)expect(e.record).toMatchObject({id:item,kind:'item',label:`Zorbo ${tag} · XL`})
  expect((await list('record='+R.loc)).body.entries.some((e:any)=>e.action==='stock.issue')).toBe(true)
 })
 test('q matches record labels and staff names, never employee data',async()=>{
  expect((await list('q=jordan')).body.entries).toEqual([])
  expect((await list('q=avery')).body.entries).toEqual([])
  const byName=await list('q='+encodeURIComponent(names.issuer.toUpperCase()))
  expect(byName.body.entries.length).toBeGreaterThan(0)
  for(const e of byName.body.entries)expect(e.actor.id).toBe(S.issuer)
  const bySku=await list('q=zb-'+tag.toUpperCase())
  expect(bySku.body.entries.length).toBeGreaterThan(0)
  for(const e of bySku.body.entries)expect(e.record.id).toBe(item)
  expect((await list('q=100%25')).body.entries).toEqual([])
  const byEmail=await list('q='+S.issuer)
  expect(byEmail.body.entries.length).toBeGreaterThan(0)
  expect((await list('q='+S.issuer+'&record='+item,S.issuer)).body.entries).toEqual([])
 })
 test('employees get a short label without their name; removed records say so',async()=>{
  const res=await list('record='+R.jordan)
  expect(res.body.entries.length).toBeGreaterThan(0)
  expect(res.body.entries[0].record).toMatchObject({id:R.jordan,kind:'employee'})
  expect(res.body.entries[0].record.label).toMatch(/^Employee E-[0-9A-F]{4}$/)
  expect(JSON.stringify(res.body)).not.toMatch(/jordan|avery/i)
  const gone=await list('record='+removed)
  expect(gone.body.entries[0].record).toEqual({id:removed,kind:null,label:'Removed record'})
  expect((await list('person=system')).body.entries[0].record).toBeNull()
 })
 test('staff entries name the account they changed: the name, else the email for an admin, else "Removed account"',async()=>{
  const named=await api('staff/accounts',{as:S.manager,body:{email:`named-${tag}@example.test`,active:true,permissions:[],sites:[],name:'Nia Named '+tag}})
  const bare=await api('staff/accounts',{as:S.manager,body:{email:`bare-${tag}@example.test`,active:true,permissions:[],sites:[]}})
  const label=async(id:string)=>(await list('type=access&record='+id)).body.entries.find((e:any)=>e.record?.id===id)?.record
  expect(await label(named.body.id)).toEqual({id:named.body.id,kind:'staff',label:'Nia Named '+tag})
  expect(await label(bare.body.id)).toEqual({id:bare.body.id,kind:'staff',label:`bare-${tag}@example.test`})
  const gone=uuid()
  await q(`insert into inventory.audit(actor,action,record) values($1,'staff.access',$2)`,[S.manager,gone])
  expect((await list('type=access&limit=200')).body.entries.find((e:any)=>e.record?.id===gone).record).toEqual({id:gone,kind:null,label:'Removed account'})
 })
 test('only admins and inventory staff looking at one stock record may read it',async()=>{
  expect((await list('',S.issuer)).status).toBe(403)
  expect((await list('record='+R.jordan,S.issuer)).status).toBe(403)
  expect((await list('record='+uuid(),S.issuer)).status).toBe(403)
  expect((await list('',S.approver)).status).toBe(403)
  expect((await list('record='+item,S.approver)).status).toBe(403)
  expect((await api('staff/activity')).status).toBe(401)
  const ok=await list('record='+item,S.issuer)
  expect(ok.status).toBe(200)
  expect(ok.body.entries.length).toBeGreaterThan(0)
  for(const e of ok.body.entries){
   expect(Object.keys(e.actor).sort()).toEqual(['id','name'])
   expect(e.actor).not.toHaveProperty('email')
  }
  expect((await list('record='+R.loc,S.issuer)).status).toBe(200)
  const manager=await list('record='+item)
  expect(manager.status).toBe(200)
  expect(manager.body.entries[0].actor.email).toContain('@example.test')
 })
 test('bad parameters give 400 and unknown ones are ignored',async()=>{
  for(const bad of ['person=nobody','type=bogus','record=not-a-uuid','q='+'x'.repeat(101),'from=yesterday','to=2026-01-01','before=abc','before=-1','limit=0','limit=201','limit=abc'])
   expect(await list(bad),bad).toMatchObject({status:400})
  expect((await list('colour=red&from=2020-01-01T00:00:00Z&to=2999-01-01T00:00:00.000%2B00:00&limit=3')).status).toBe(200)
  expect((await list('from=2999-01-01T00:00:00Z')).body).toEqual({entries:[],next:null})
 })
 test('movements show who made them',async()=>{
  const res=await api('staff/movements',{as:S.issuer})
  expect(res.status).toBe(200)
  expect(res.body.find((m:any)=>m.id===movement)).toMatchObject({actor:S.issuer,actor_name:names.issuer})
 })
 test('an audit export carries the details, and formulas in them stay inert',async()=>{
  const [e]=await q<{id:string}>(`insert into inventory.audit(actor,action,details) values($1,'labels.export_test',$2) returning id::text`,[S.manager,JSON.stringify({note:'=HYPERLINK("http://x")'})])
  const out=await api('staff/export',{as:S.manager,body:{kind:'audit',expiryOnly:false,includeGps:false}})
  expect(out.status).toBe(200)
  const line=out.body.csv.split('\r\n').find((l:string)=>l.startsWith(`"${e.id}","audit"`))
  expect(line).toContain('""details"":{""note"":""=HYPERLINK(\\""http://x\\"")""}')
  expect(line).toMatch(/,"\{/)
  expect(out.body.csv).not.toMatch(/(^|,)"=HYPERLINK/m)
 })
})

describe('barcodes, location codes and one owner per code',()=>{
 const tag=crypto.randomUUID().slice(0,6).toUpperCase()
 const itemBody=(sku:string,extra:Record<string,unknown>={})=>({name:'Coded '+sku,sku,size:'',manufacturer:'',category:'office',threshold:1,requestable:false,serialized:false,...extra})
 const save=(kind:string,data:Record<string,unknown>,rid?:string)=>api('staff/records/'+kind,{as:S.manager,body:{...(rid?{id:rid}:{}),data}})
 const stored=async(rid:string)=>(await api('staff/records',{as:S.manager})).body.find((r:any)=>r.id===rid).data
 const newItem=async(sku:string,extra:Record<string,unknown>={})=>(await save('item',itemBody(sku,extra))).body.id as string
 const newLoc=async(code:string)=>(await save('location',{name:'Loc '+code,type:'bin',code})).body.id as string
 test('codes are saved in normalised form',async()=>{
  const loc=await save('location',{name:'Aisle',type:'shelf',code:`a-03${tag} `})
  expect(loc.status).toBe(200)
  expect((await stored(loc.body.id)).code).toBe(`A-03${tag}`)
  const it=await newItem('NORM-'+tag)
  expect((await save('item',itemBody('NORM-'+tag,{barcodes:['036000291452','0036000291452']}),it)).status).toBe(200)
  expect((await stored(it)).barcodes).toEqual(['0036000291452'])
 })
 test('a new location needs a valid code',async()=>{
  const none=await save('location',{name:'No code',type:'bin'})
  expect(none.status).toBe(400);expect(none.body.error).toBe('Add a location code')
  expect((await save('location',{name:'Blank',type:'bin',code:'  '})).body.error).toBe('Add a location code')
  const bad=await save('location',{name:'Bad code',type:'bin',code:'A_03'})
  expect(bad.status).toBe(400);expect(bad.body.error).toBe('Location codes use 1–20 letters, numbers or dashes')
 })
 test('an edit that leaves a key out keeps it; an empty value clears it',async()=>{
  const it=await newItem('KEEP-'+tag,{barcodes:['KB'+tag]})
  expect((await save('item',itemBody('KEEP-'+tag,{threshold:5}),it)).status).toBe(200)
  expect((await stored(it)).barcodes).toEqual(['KB'+tag])
  expect((await save('item',itemBody('KEEP-'+tag,{barcodes:[]}),it)).status).toBe(200)
  expect(await stored(it)).not.toHaveProperty('barcodes')
  const loc=await newLoc('KP'+tag)
  expect((await save('location',{name:'Renamed',type:'bin'},loc)).status).toBe(200)
  expect(await stored(loc)).toMatchObject({name:'Renamed',code:'KP'+tag})
 })
 test('saving a location with an empty code clears it',async()=>{
  const loc=await newLoc('CLR'+tag)
  expect((await save('location',{name:'Cleared',type:'bin',code:''},loc)).status).toBe(200)
  expect(await stored(loc)).not.toHaveProperty('code')
 })
 test('a save that leaves the keys out logs no barcode or code change',async()=>{
  const it=await newItem('QUIET-'+tag,{barcodes:['QB'+tag]})
  await save('item',itemBody('QUIET-'+tag,{threshold:7}),it)
  const rows=await q<{details:any}>("select details from inventory.audit where record=$1 and action='item.save' order by id",[it])
  expect(rows.at(-1)!.details.changes).toEqual([{field:'threshold',before:1,after:7}])
 })
 test('one owner across SKUs, barcodes, location codes and asset tags',async()=>{
  const a=await newItem('OWN-A-'+tag,{barcodes:['BC'+tag]})
  const dup=await save('item',itemBody('BC'+tag))
  expect(dup.status).toBe(409)
  expect(dup.body).toEqual({error:`BC${tag} is already used by Coded OWN-A-${tag}`,owner:{kind:'item',id:a,label:'Coded OWN-A-'+tag}})
  const lowerSku=await save('location',{name:'Clash',type:'bin',code:`own-a-${tag}`.toLowerCase()})
  expect(lowerSku.status).toBe(409);expect(lowerSku.body.owner).toMatchObject({kind:'item',id:a})
  const loc=await newLoc('TG'+tag)
  const serial=await newItem('SER-'+tag,{serialized:true})
  const asset=await save('asset',{tag:'tg'+tag,item:serial,serial:''})
  expect(asset.status).toBe(409)
  expect(asset.body.owner).toEqual({kind:'location',id:loc,label:`Loc TG${tag} (TG${tag})`})
  const other=await newItem('OWN-B-'+tag)
  const taken=await save('item',itemBody('OWN-B-'+tag,{barcodes:['BC'+tag]}),other)
  expect(taken.status).toBe(409);expect(taken.body.owner.id).toBe(a)
 })
 test('existing clashes do not block unrelated edits',async()=>{
  const x=await newItem('CL-X-'+tag),y=await newItem('CL-Y-'+tag)
  for(const rid of [x,y])await q("update inventory.records set data=data||$2::jsonb where id=$1",[rid,JSON.stringify({barcodes:['CLASH'+tag]})])
  expect((await save('item',itemBody('CL-X-'+tag,{threshold:9}),x)).status).toBe(200)
 })
 test('the log records a barcode change',async()=>{
  const it=await newItem('LOG-'+tag,{barcodes:['L1'+tag]})
  await expectLogged('POST /api/staff/records/:kind',()=>save('item',itemBody('LOG-'+tag,{barcodes:['L2'+tag]}),it),{action:'item.save',actor:S.manager,record:it})
  const rows=await q<{details:any}>("select details from inventory.audit where record=$1 and action='item.save' order by id",[it])
  expect(rows.at(-1)!.details.changes).toEqual([{field:'barcodes',added:['L2'+tag],removed:['L1'+tag]}])
 })
 test('an item holds at most 10 barcodes',async()=>{
  const res=await save('item',itemBody('LIM-'+tag,{barcodes:Array.from({length:11},(_,i)=>`LB${i}${tag}`)}))
  expect(res.status).toBe(400);expect(res.body.error).toBe('An item can have at most 10 barcodes')
  const dups=await save('item',itemBody('LIM2-'+tag,{barcodes:Array.from({length:10},(_,i)=>`LC${i}${tag}`).concat(['LC0'+tag.toLowerCase()])}))
  expect(dups.status).toBe(200)
  expect((await stored(dups.body.id)).barcodes).toHaveLength(10)
 })
 describe('linking one barcode to an item',()=>{
  const link=(rid:string,code:unknown,as=S.issuer)=>api(`staff/items/${rid}/barcodes`,{as,body:{code}})
  test('a link is logged, normalised, and touches no other field',async()=>{
   const it=await newItem('ADD-'+tag)
   await q("update inventory.records set data=jsonb_set(data,'{name}','\"Edited elsewhere\"') where id=$1",[it])
   const res=await expectLogged('POST /api/staff/items/:id/barcodes',()=>link(it,' ab'+tag.toLowerCase()+' '),{action:'item.barcode_add',actor:S.issuer,record:it})
   expect(res.body).toEqual({ok:true,code:'AB'+tag})
   const data=await stored(it)
   expect(data.name).toBe('Edited elsewhere');expect(data.barcodes).toEqual(['AB'+tag])
   const [{details}]=await q<{details:any}>("select details from inventory.audit where record=$1 and action='item.barcode_add'",[it])
   expect(details).toEqual({created:false,changes:[{field:'barcodes',added:['AB'+tag],removed:[]}]})
  })
  test('a code on another item names its owner',async()=>{
   const a=await newItem('OWNA-'+tag,{barcodes:['OB'+tag]}),b=await newItem('OWNB-'+tag)
   await expectNotLogged(()=>link(b,'ob'+tag),409)
   const res=await link(b,'OB'+tag)
   expect(res.body.error).toBe('Already linked to Coded OWNA-'+tag);expect(res.body.owner.id).toBe(a)
  })
  test('adding twice, or adding its own SKU, is harmless and logs nothing',async()=>{
   const it=await newItem('TWICE-'+tag)
   expect((await link(it,'0012345678905')).status).toBe(200)
   await expectNotLogged(()=>link(it,'012345678905'),200)
   await expectNotLogged(()=>link(it,'twice-'+tag),200)
   expect((await stored(it)).barcodes).toEqual(['0012345678905'])
  })
  test('needs inventory, a known item, a real code, and room',async()=>{
   const it=await newItem('REF-'+tag)
   await expectNotLogged(()=>link(it,'RF'+tag,S.approver),403)
   await expectNotLogged(()=>link(uuid(),'RF'+tag),404)
   await expectNotLogged(()=>link(it,'  '),400)
   expect((await link(it,'  ')).body.error).toBe('Enter a barcode')
   const full=await newItem('FULL-'+tag,{barcodes:Array.from({length:10},(_,i)=>`FB${i}${tag}`)})
   await expectNotLogged(()=>link(full,'FB10'+tag),400)
   expect((await link(full,'FB10'+tag)).body.error).toBe('An item can have at most 10 barcodes')
  })
 })
})

describe('label print log',()=>{
 const label=(kind:string,id:string=uuid(),value='SKU-'+id.slice(0,4))=>({kind,id,value})
 const print=(as:string,labels:ReturnType<typeof label>[],id=uuid())=>({id,printed:new Date().toISOString(),labels})
 test('a one-label print is logged against that record, with the ids lowercased',async()=>{
  const l=label('item',R.shirt.toUpperCase(),'SHIRT-M'),body=print(S.issuer,[l])
  await expectLogged('POST /api/staff/labels/printed',()=>api('staff/labels/printed',{as:S.issuer,body}),{action:'labels.printed',actor:S.issuer,record:R.shirt.toLowerCase()})
  const [{details}]=await q<{details:any}>("select details from inventory.audit where action='labels.printed' order by id desc limit 1")
  expect(details).toEqual({count:1,printed:body.printed,labels:[{kind:'item',id:R.shirt.toLowerCase(),value:'SHIRT-M'}]})
 })
 test('a several-label print logs no single record, with the count',async()=>{
  const body=print(S.issuer,[label('item'),label('location'),label('asset')])
  await expectLogged('POST /api/staff/labels/printed',()=>api('staff/labels/printed',{as:S.issuer,body}),{action:'labels.printed',actor:S.issuer,record:null})
  const [{details}]=await q<{details:any}>("select details from inventory.audit where action='labels.printed' order by id desc limit 1")
  expect(details.count).toBe(3)
 })
 test('a replay writes no second entry, and the id used by another person is refused',async()=>{
  const body=print(S.issuer,[label('item')])
  await expectLogged('POST /api/staff/labels/printed',()=>api('staff/labels/printed',{as:S.issuer,body}),{action:'labels.printed',actor:S.issuer,record:body.labels[0].id})
  await expectNotLogged(()=>api('staff/labels/printed',{as:S.issuer,body}),200)
  await expectNotLogged(()=>api('staff/labels/printed',{as:S.manager,body}),409)
 })
 test('staff without stock permissions get 403, and bad label lists get 400, with no entry',async()=>{
  await expectNotLogged(()=>api('staff/labels/printed',{as:S.approver,body:print(S.approver,[label('item')])}),403)
  await expectNotLogged(()=>api('staff/labels/printed',{as:S.issuer,body:print(S.issuer,[])}),400)
  await expectNotLogged(()=>api('staff/labels/printed',{as:S.issuer,body:print(S.issuer,Array.from({length:501},()=>label('item')))}),400)
  await expectNotLogged(()=>api('staff/labels/printed',{as:S.issuer,body:print(S.issuer,[label('item',uuid(),'')])}),400)
 })
})

describe('count batch (test point 12)',()=>{
 const C={bin:id(3,1),p:id(3,2),r:id(3,3),t:id(3,4),radio:id(3,5),u:id(3,6)}
 const auditRows=async()=>Number((await q('select count(*) n from inventory.audit'))[0].n)
 const route='POST /api/staff/movements/batch'
 const startedAt='2026-12-23T09:00:00-07:00'
 const line=(item:string,counted:number,expected:number)=>({id:uuid(),item,counted,expected})
 const count=(lines:ReturnType<typeof line>[],extra:Record<string,unknown>={})=>({id:uuid(),kind:'count',location:C.bin,startedAt,lines,...extra})
 const stock=async(item:string)=>(await available(item,C.bin))?.available
 const movementsFor=async(item:string)=>q<any>('select kind,quantity,details from inventory.movements where item=$1 and location=$2 order by created_at,id',[item,C.bin])
 const total=async()=>Number((await q('select count(*) n from inventory.movements'))[0].n)
 const audits=async()=>Number((await q("select count(*) n from inventory.audit where action='count.post'"))[0].n)
 beforeAll(async()=>{
  const rec=(rid:string,kind:string,data:unknown)=>q('insert into inventory.records(id,kind,data) values($1,$2,$3)',[rid,kind,JSON.stringify(data)])
  await rec(C.bin,'location',{name:'Count bin',type:'bin',code:'CB-01'})
  for(const [item,name] of [[C.p,'Count P'],[C.r,'Count R'],[C.t,'Count T']])await rec(item,'item',{name,sku:name.toUpperCase().replace(' ','-'),category:'site',threshold:0,requestable:false,serialized:false})
  await rec(C.radio,'item',{name:'Count radio',sku:'COUNT-RADIO',category:'site',threshold:0,requestable:false,serialized:true})
  await q('insert into inventory.stock values($1,$2,10,0)',[C.p,C.bin])
  const res=await api('staff/movements',{as:S.issuer,body:{id:uuid(),kind:'increase',item:C.r,location:C.bin,quantity:3,reason:'Opening'}})
  expect(res.status).toBe(200)
 })
 test('increases and decreases carry the reason and the details',async()=>{
  const body=count([line(C.p,11,10),line(C.r,1,3),line(C.t,6,0)])
  const auditsBefore=await auditRows()
  const res=await expectLogged(route,()=>api('staff/movements/batch',{as:S.issuer,body}),{action:'count.post',actor:S.issuer,record:C.bin})
  expect(await auditRows()).toBe(auditsBefore+1)
  expect(res.body).toMatchObject({ok:true,unchanged:0})
  expect(res.body.posted).toEqual([
   {id:body.lines[0].id,item:C.p,kind:'increase',quantity:1,reason:'Opening count',before:10,counted:11},
   {id:body.lines[1].id,item:C.r,kind:'decrease',quantity:2,reason:'Stock count',before:3,counted:1},
   {id:body.lines[2].id,item:C.t,kind:'increase',quantity:6,reason:'Opening count',before:0,counted:6},
  ])
  expect([await stock(C.p),await stock(C.r),await stock(C.t)]).toEqual([11,1,6])
  const [mp]=await movementsFor(C.p)
  expect(mp).toMatchObject({kind:'increase',quantity:1,details:{reason:'Opening count',before:10,counted:11,list:body.id}})
  const mr=(await movementsFor(C.r)).find(m=>m.kind==='decrease')
  expect(mr).toMatchObject({quantity:2,details:{reason:'Stock count',before:3,counted:1,list:body.id}})
 })
 test('posting the same list twice changes nothing',async()=>{
  const body=count([line(C.p,12,11),line(C.t,7,6)])
  const first=await api('staff/movements/batch',{as:S.issuer,body})
  expect(first.status).toBe(200)
  const [m,a,stocks]=[await total(),await audits(),[await stock(C.p),await stock(C.t)]]
  const again=await api('staff/movements/batch',{as:S.issuer,body})
  expect(again.status).toBe(200)
  expect(again.body).toEqual({replayed:true,posted:first.body.posted,unchanged:0})
  expect([await total(),await audits(),[await stock(C.p),await stock(C.t)]]).toEqual([m,a,stocks])
 })
 test('a replay with an upper-cased list id is still a replay',async()=>{
  const p=(await stock(C.p))!
  const body=count([line(C.p,p+1,p)])
  const first=await api('staff/movements/batch',{as:S.issuer,body})
  expect(first.status).toBe(200)
  const [m,a]=[await total(),await audits()]
  const again=await api('staff/movements/batch',{as:S.issuer,body:{...body,id:body.id.toUpperCase()}})
  expect(again.status).toBe(200)
  expect(again.body).toEqual({replayed:true,posted:first.body.posted,unchanged:0})
  expect([await total(),await audits()]).toEqual([m,a])
 })
 test('a stock change during the count is refused and nothing is posted',async()=>{
  const p=(await stock(C.p))!,r=(await stock(C.r))!
  const body=count([line(C.p,p+2,p),line(C.r,r+1,r)])
  const out=await api('staff/movements',{as:S.issuer,body:issue({item:C.p,location:C.bin})})
  expect(out.status).toBe(200)
  const [m,stocks]=[await total(),[await stock(C.p),await stock(C.r)]]
  await expectNotLogged(async()=>{
   const res=await api('staff/movements/batch',{as:S.issuer,body})
   expect(res.body.conflicts).toEqual([{line:body.lines[0].id,item:C.p,expected:p,now:p-1,last:{kind:'issue',quantity:1,at:expect.any(String)}}])
   return res
  },409)
  expect([await total(),[await stock(C.p),await stock(C.r)]]).toEqual([m,stocks])
  const fixed={...body,lines:[{...body.lines[0],expected:p-1,counted:p+1},body.lines[1]]}
  const retry=await api('staff/movements/batch',{as:S.issuer,body:fixed})
  expect(retry.status).toBe(200)
  expect(retry.body.replayed).toBeUndefined()
  expect(await stock(C.p)).toBe(p+1)
 })
 test('a line that matches the stock writes no movement and counts as unchanged',async()=>{
  const r=(await stock(C.r))!,t=(await stock(C.t))!
  const body=count([line(C.r,r,r),line(C.t,t+1,t)])
  const before=await total()
  const res=await api('staff/movements/batch',{as:S.issuer,body})
  expect(res.status).toBe(200)
  expect(res.body.unchanged).toBe(1)
  expect(res.body.posted.map((x:any)=>x.item)).toEqual([C.t])
  expect(await total()).toBe(before+1)
  const [entry]=await q("select details from inventory.audit where action='count.post' order by id desc limit 1")
  expect(entry.details).toMatchObject({list:body.id,increases:1,decreases:0,unchanged:1,lines:[{item:C.r,before:r,counted:r},{item:C.t,before:t,counted:t+1}]})
 })
 test('count needs the inventory permission',async()=>{
  const before=await total()
  await expectNotLogged(()=>api('staff/movements/batch',{as:S.approver,body:count([line(C.p,1,0)])}),403)
  expect(await total()).toBe(before)
 })
 test('sites, asset-tracked items and repeated items are refused',async()=>{
  const p=(await stock(C.p))!
  await expectNotLogged(()=>api('staff/movements/batch',{as:S.issuer,body:count([line(C.p,p+1,p)],{location:R.siteA})}),400)
  await expectNotLogged(()=>api('staff/movements/batch',{as:S.issuer,body:count([line(C.radio,1,0)])}),400)
  const dup=await api('staff/movements/batch',{as:S.issuer,body:count([line(C.p,p+1,p),line(C.p,p+2,p)])})
  expect(dup.status).toBe(400)
  expect(dup.body.error).toBe('Each item can appear once in a count')
  await expectNotLogged(()=>api('staff/movements/batch',{as:S.issuer,body:count([line(C.p,p+1,p),line(C.p,p+2,p)])}),400)
  expect(await stock(C.p)).toBe(p)
 })
 test('a transfer into the bin makes a later count a Stock count',async()=>{
  await q("insert into inventory.records(id,kind,data) values($1,'item',$2)",[C.u,JSON.stringify({name:'Count U',sku:'COUNT-U',category:'site',threshold:0,requestable:false,serialized:false})])
  await q('insert into inventory.stock values($1,$2,5,0)',[C.u,R.loc])
  const moved=await api('staff/movements',{as:S.issuer,body:{id:uuid(),kind:'transfer',item:C.u,location:R.loc,destination:C.bin,quantity:2,reason:'Restock'}})
  expect(moved.status).toBe(200)
  expect(await stock(C.u)).toBe(2)
  const res=await api('staff/movements/batch',{as:S.issuer,body:count([line(C.u,3,2)])})
  expect(res.status).toBe(200)
  expect(res.body.posted).toMatchObject([{item:C.u,kind:'increase',quantity:1,reason:'Stock count'}])
 })
 test('a record that is not a location and an unknown item are 404 and write nothing',async()=>{
  const before=await total()
  await expectNotLogged(()=>api('staff/movements/batch',{as:S.issuer,body:count([line(C.p,1,0)],{location:R.shirt})}),404)
  await expectNotLogged(()=>api('staff/movements/batch',{as:S.issuer,body:count([line(uuid(),1,0)])}),404)
  expect(await total()).toBe(before)
 })
})

describe('receive batch (Release 3)',()=>{
 const V={buyer:id(4,1),bin:id(4,2),shelf:id(4,3),a:id(4,4),b:id(4,5),c:id(4,6),radio:id(4,7),supplier:id(4,8)}
 const route='POST /api/staff/movements/batch'
 const po=(oid:string)=>'PO-'+oid.replace(/-/g,'').slice(-4).toUpperCase()
 const line=(item:string,location:string,quantity:number)=>({id:uuid(),item,location,quantity})
 const receive=(lines:ReturnType<typeof line>[],extra:Record<string,unknown>={})=>({id:uuid(),kind:'receive',lines,...extra})
 const stockOf=async(item:string,location:string)=>(await available(item,location))?.available??0
 const moves=async()=>Number((await q('select count(*) n from inventory.movements'))[0].n)
 const posts=async()=>Number((await q("select count(*) n from inventory.audit where action='receive.post'"))[0].n)
 const orderRow=async(oid:string)=>(await q<{data:any;closed_at:string|null}>('select data,closed_at from inventory.records where id=$1',[oid]))[0]
 /** A new open order from the manager, through the API. */
 const newOrder=async(lines:{item:string;quantity:number}[])=>{
  const r=await api('staff/records/order',{as:S.manager,body:{data:{supplier:V.supplier,lines}}})
  expect(r.status).toBe(200)
  return r.body.id as string
 }
 const single=(as:string,oid:string,item:string,quantity:number)=>api('staff/movements',{as,body:{id:uuid(),kind:'receive',item,location:V.bin,quantity,reason:'Delivery',order:oid}})
 beforeAll(async()=>{
  await q('insert into inventory.staff(id,email,superadmin,permissions,sites,active,auth_after) values($1,$2,false,$3,$4,true,0)',[V.buyer,V.buyer+'@example.test',['purchasing'],[]])
  const rec=(rid:string,kind:string,data:unknown)=>q('insert into inventory.records(id,kind,data) values($1,$2,$3)',[rid,kind,JSON.stringify(data)])
  await rec(V.bin,'location',{name:'Receive bin',type:'bin',code:'RB-01'})
  await rec(V.shelf,'location',{name:'Receive shelf',type:'shelf',code:'RS-01'})
  for(const [item,name] of [[V.a,'Receive A'],[V.b,'Receive B'],[V.c,'Receive C']])await rec(item,'item',{name,sku:name.toUpperCase().replace(' ','-'),category:'site',threshold:0,requestable:false,serialized:false})
  await rec(V.radio,'item',{name:'Receive radio',sku:'RECEIVE-RADIO',category:'site',threshold:0,requestable:false,serialized:true})
  await rec(V.supplier,'supplier',{name:'Receive Supply',email:'buy@receive.example',phone:'780-555-0111',notes:''})
 })
 test('inventory staff receive a delivery without an order into two bins',async()=>{
  const [a0,b0]=[await stockOf(V.a,V.bin),await stockOf(V.b,V.shelf)]
  const body=receive([line(V.a,V.bin,4),line(V.b,V.shelf,2)],{reference:'  PS-5531 '})
  const res=await expectLogged(route,()=>api('staff/movements/batch',{as:S.issuer,body}),{action:'receive.post',actor:S.issuer,record:null})
  expect(res.body).toEqual({ok:true,posted:body.lines.map(l=>({id:l.id,item:l.item,location:l.location,quantity:l.quantity}))})
  expect([await stockOf(V.a,V.bin),await stockOf(V.b,V.shelf)]).toEqual([a0+4,b0+2])
  const [m]=await q<any>('select kind,quantity,details from inventory.movements where id=$1',[body.lines[0].id])
  expect(m).toEqual({kind:'receive',quantity:4,details:{reason:'Delivery received',reference:'PS-5531',list:body.id}})
  const [entry]=await q<any>("select details from inventory.audit where action='receive.post' order by id desc limit 1")
  expect(entry.details).toEqual({list:body.id,reference:'PS-5531',units:6,bins:2,lines:[{item:V.a,location:V.bin,quantity:4},{item:V.b,location:V.shelf,quantity:2}]})
 })
 test('a blank reference is left out, and one over 40 characters is refused',async()=>{
  const blank=receive([line(V.a,V.bin,1)],{reference:'   '})
  expect((await api('staff/movements/batch',{as:S.issuer,body:blank})).status).toBe(200)
  const [m]=await q<any>('select details from inventory.movements where id=$1',[blank.lines[0].id])
  expect(m.details).toEqual({reason:'Delivery received',list:blank.id})
  await expectNotLogged(()=>api('staff/movements/batch',{as:S.issuer,body:receive([line(V.a,V.bin,1)],{reference:'x'.repeat(41)})}),400)
 })
 test('partial then full receipt against an order updates its figures and closes it',async()=>{
  const oid=await newOrder([{item:V.a,quantity:5},{item:V.b,quantity:3}])
  const first=receive([line(V.a,V.bin,2)],{order:oid})
  const res=await expectLogged(route,()=>api('staff/movements/batch',{as:V.buyer,body:first}),{action:'receive.post',actor:V.buyer,record:oid})
  expect(res.body.order).toEqual({id:oid,status:'partial',received:{[V.a]:2}})
  expect(await orderRow(oid)).toMatchObject({data:{status:'partial',received:{[V.a]:2}},closed_at:null})
  const [m]=await q<any>('select details from inventory.movements where id=$1',[first.lines[0].id])
  expect(m.details).toEqual({reason:po(oid),list:first.id,order:oid})
  const rest=receive([line(V.a,V.bin,1),line(V.a,V.shelf,2),line(V.b,V.shelf,3)],{order:oid})
  const done=await api('staff/movements/batch',{as:S.issuer,body:rest})
  expect(done.status).toBe(200)
  expect(done.body.order).toEqual({id:oid,status:'received',received:{[V.a]:5,[V.b]:3}})
  const row=await orderRow(oid)
  expect(row.data).toMatchObject({status:'received',received:{[V.a]:5,[V.b]:3}})
  expect(row.closed_at).not.toBeNull()
 })
 test('more than is still to come is refused with the current figures, and nothing is written',async()=>{
  const oid=await newOrder([{item:V.a,quantity:5}])
  expect((await single(S.manager,oid,V.a,3)).status).toBe(200)
  const [s0,m0,p0]=[await stockOf(V.a,V.bin),await moves(),await posts()]
  const res=await api('staff/movements/batch',{as:S.issuer,body:receive([line(V.a,V.bin,2),line(V.a,V.shelf,1)],{order:oid})})
  expect(res.status).toBe(409)
  expect(res.body).toMatchObject({error:`More than is still to come on ${po(oid)}. Nothing was posted.`,code:'over_receipt',received:{[V.a]:3}})
  expect([await stockOf(V.a,V.bin),await moves(),await posts()]).toEqual([s0,m0,p0])
  expect((await orderRow(oid)).data.received).toEqual({[V.a]:3})
  expect((await api('staff/movements/batch',{as:S.issuer,body:receive([line(V.a,V.bin,2)],{order:oid})})).status).toBe(200)
 })
 test('an item not on the order is refused',async()=>{
  const oid=await newOrder([{item:V.a,quantity:5}])
  await expectNotLogged(async()=>{
   const r=await api('staff/movements/batch',{as:S.issuer,body:receive([line(V.a,V.bin,1),line(V.b,V.bin,1)],{order:oid})})
   expect(r.body.error).toBe(`Receive B isn't on ${po(oid)}`)
   return r
  },400)
 })
 test('a closed order is refused with order_closed',async()=>{
  const oid=await newOrder([{item:V.a,quantity:5}])
  expect((await api(`staff/orders/${oid}/cancel`,{as:S.manager,body:{}})).status).toBe(200)
  const res=await api('staff/movements/batch',{as:S.issuer,body:receive([line(V.a,V.bin,1)],{order:oid})})
  expect(res.status).toBe(409)
  expect(res.body).toMatchObject({error:`${po(oid)} is closed. Nothing was posted.`,code:'order_closed'})
 })
 test('an order listing an item twice stays partly received until the total arrives, through either route',async()=>{
  const oid=await newOrder([{item:V.c,quantity:2},{item:V.c,quantity:3}])
  expect((await api('staff/movements/batch',{as:S.issuer,body:receive([line(V.c,V.bin,2)],{order:oid})})).body.order.status).toBe('partial')
  expect((await single(S.manager,oid,V.c,2)).status).toBe(200)
  expect(await orderRow(oid)).toMatchObject({data:{status:'partial',received:{[V.c]:4}},closed_at:null})
  expect((await api('staff/movements/batch',{as:S.issuer,body:receive([line(V.c,V.bin,1)],{order:oid})})).body.order.status).toBe('received')
 })
 test('purchasing-only staff need an order; staff with neither permission are refused before the body is read',async()=>{
  const oid=await newOrder([{item:V.a,quantity:5}])
  expect(await api('staff/movements/batch',{as:V.buyer,body:receive([line(V.a,V.bin,1)])})).toMatchObject({status:403,body:{error:'Receiving without a purchase order needs the inventory permission'}})
  expect((await api('staff/movements/batch',{as:V.buyer,body:receive([line(V.a,V.bin,1)],{order:oid})})).status).toBe(200)
  await expectNotLogged(()=>api('staff/movements/batch',{as:S.approver,body:{}}),403)
  await expectNotLogged(()=>api('staff/movements/batch',{as:V.buyer,body:{id:uuid(),kind:'count',location:V.bin,startedAt:'2026-12-23T16:00:00Z',lines:[{id:uuid(),item:V.a,counted:1,expected:0}]}}),403)
 })
 test('asset-tracked items, sites and records that are not locations are refused',async()=>{
  await expectNotLogged(async()=>{
   const r=await api('staff/movements/batch',{as:S.issuer,body:receive([line(V.radio,V.bin,1)])})
   expect(r.body.error).toBe("Receive radio is tracked as individual assets, so it can't be received here")
   return r
  },400)
  await expectNotLogged(async()=>{
   const r=await api('staff/movements/batch',{as:S.issuer,body:receive([line(V.a,R.siteA,1)])})
   expect(r.body.error).toBe('Deliveries to a site are recorded with the movement form')
   return r
  },400)
  await expectNotLogged(()=>api('staff/movements/batch',{as:S.issuer,body:receive([line(V.a,V.b,1)])}),404)
 })
 test('the same item twice in one bin, or a line id used twice, is refused',async()=>{
  await expectNotLogged(async()=>{
   const r=await api('staff/movements/batch',{as:S.issuer,body:receive([line(V.a,V.bin,1),line(V.a,V.bin,2)])})
   expect(r.body.error).toBe('Each item can appear once per bin')
   return r
  },400)
  const l=line(V.a,V.bin,1)
  await expectNotLogged(()=>api('staff/movements/batch',{as:S.issuer,body:receive([l,{...l,location:V.shelf}])}),400)
 })
 test('a retry replays the first post, also with an upper-cased list id',async()=>{
  const oid=await newOrder([{item:V.b,quantity:9}])
  const body=receive([line(V.b,V.shelf,2),line(V.b,V.bin,1)],{order:oid,reference:'DN-7'})
  const first=await api('staff/movements/batch',{as:S.issuer,body})
  expect(first.status).toBe(200)
  const [m,p,s]=[await moves(),await posts(),await stockOf(V.b,V.shelf)]
  for(const listId of [body.id,body.id.toUpperCase()]){
   const again=await api('staff/movements/batch',{as:S.issuer,body:{...body,id:listId}})
   expect(again.status).toBe(200)
   expect(again.body).toEqual({replayed:true,posted:first.body.posted,order:{id:oid,status:'partial',received:{[V.b]:3}}})
  }
  expect([await moves(),await posts(),await stockOf(V.b,V.shelf)]).toEqual([m,p,s])
 })
 test('Activity finds a delivery by its reference, by a bin it went into, and by an item',async()=>{
  const body=receive([line(V.c,V.shelf,1)],{reference:'Slip-9931'})
  expect((await api('staff/movements/batch',{as:S.issuer,body})).status).toBe(200)
  const [{id:entry}]=await q<{id:string}>("select id::text id from inventory.audit where action='receive.post' order by id::bigint desc limit 1")
  for(const params of ['q=slip-9931','record='+V.shelf,'record='+V.c,'type=stock&q=SLIP']){
   const res=await api('staff/activity?'+params,{as:S.manager})
   expect(res.status,params).toBe(200)
   expect(res.body.entries.map((e:{id:string})=>e.id),params).toContain(entry)
  }
 })
 test('inventory staff read orders and suppliers but still cannot change them',async()=>{
  const kinds=new Set(((await api('staff/records',{as:S.issuer})).body as {kind:string}[]).map(r=>r.kind))
  expect([kinds.has('order'),kinds.has('supplier')]).toEqual([true,true])
  const approver=new Set(((await api('staff/records',{as:S.approver})).body as {kind:string}[]).map(r=>r.kind))
  expect([approver.has('order'),approver.has('supplier')]).toEqual([false,false])
  await expectNotLogged(()=>api('staff/records/supplier',{as:S.issuer,body:{data:{name:'Nope',email:'',phone:'',notes:''}}}),403)
  await expectNotLogged(()=>api('staff/records/order',{as:S.issuer,body:{data:{supplier:V.supplier,lines:[{item:V.a,quantity:1}]}}}),403)
 })
 test('Record a movement: inventory staff can receive against an order too',async()=>{
  const oid=await newOrder([{item:V.a,quantity:2}])
  expect((await single(S.issuer,oid,V.a,2)).status).toBe(200)
  expect(await orderRow(oid)).toMatchObject({data:{status:'received',received:{[V.a]:2}}})
 })
 test('a retry after the first post closed the order replays it, not order_closed',async()=>{
  const oid=await newOrder([{item:V.c,quantity:2}])
  const body=receive([line(V.c,V.bin,2)],{order:oid})
  const first=await api('staff/movements/batch',{as:S.issuer,body})
  expect(first.body.order).toEqual({id:oid,status:'received',received:{[V.c]:2}})
  const [m,p]=[await moves(),await posts()]
  const again=await api('staff/movements/batch',{as:S.issuer,body})
  expect(again.status).toBe(200)
  expect(again.body).toEqual({replayed:true,posted:first.body.posted,order:{id:oid,status:'received',received:{[V.c]:2}}})
  expect([await moves(),await posts()]).toEqual([m,p])
 })
 test('an order stored with upper-case item ids is read per item',async()=>{
  // Test ids are all digits, so this item needs letters for case to matter.
  const item='4abcdef0-0000-4000-8000-00000000000a',oid=id(4,10)
  await q('insert into inventory.records(id,kind,data) values($1,$2,$3)',[item,'item',JSON.stringify({name:'Receive lettered',sku:'RECEIVE-LETTERED',category:'site',threshold:0,requestable:false,serialized:false})])
  await q('insert into inventory.records(id,kind,data) values($1,$2,$3)',[oid,'order',JSON.stringify({supplier:V.supplier,status:'partial',lines:[{item:item.toUpperCase(),quantity:3}],received:{[item.toUpperCase()]:1}})])
  const over=await api('staff/movements/batch',{as:S.issuer,body:receive([line(item,V.bin,3)],{order:oid})})
  expect(over.status).toBe(409)
  expect(over.body).toMatchObject({code:'over_receipt',received:{[item]:1}})
  const ok=await api('staff/movements/batch',{as:S.issuer,body:receive([line(item,V.bin,2)],{order:oid})})
  expect(ok.status).toBe(200)
  expect(ok.body.order).toEqual({id:oid,status:'received',received:{[item]:3}})
 })
 test('supplier notes are for purchasing staff only',async()=>{
  const sid=id(4,9)
  await q('insert into inventory.records(id,kind,data) values($1,$2,$3)',[sid,'supplier',JSON.stringify({name:'Noted Supply',email:'',phone:'',notes:'Account 4471'})])
  const supplier=async(as:string)=>((await api('staff/records',{as})).body as {id:string;data:Record<string,unknown>}[]).find(r=>r.id===sid)!.data
  expect(await supplier(S.issuer)).toEqual({name:'Noted Supply',email:'',phone:''})
  expect((await supplier(V.buyer)).notes).toBe('Account 4471')
  expect((await supplier(S.manager)).notes).toBe('Account 4471')
 })
})

describe('employee job position and start date',()=>{
 const saves=(record:string)=>q<{details:any}>('select details from inventory.audit where record=$1 and action=$2 order by id',[record,'employee.save'])
 const employee=async(number:string)=>(await q<{id:string;data:Record<string,unknown>}>(`select id,data from inventory.records where kind='employee' and data->>'number'=$1`,[number]))[0]
 test('saved, kept when an older copy of the app leaves them out, and the start date cleared with null',async()=>{
  const base={name:'Riley Position',phone:'',number:'T8801',group:'Static guards',ended:null}
  expect((await api('staff/records/employee',{as:S.manager,body:{data:{...base,position:'static',started:'2026-01-05'}}})).status).toBe(200)
  const {id,data}=await employee('T8801')
  expect(data).toMatchObject({position:'static',started:'2026-01-05'})
  // An app opened before the deploy sends the employee without the new fields.
  expect((await api('staff/records/employee',{as:S.manager,body:{id,data:{...base,group:'Mobile guards'}}})).status).toBe(200)
  expect((await employee('T8801')).data).toMatchObject({group:'Mobile guards',position:'static',started:'2026-01-05'})
  expect((await api('staff/records/employee',{as:S.manager,body:{id,data:{...base,group:'Mobile guards',position:'dispatcher',started:null}}})).status).toBe(200)
  const after=(await employee('T8801')).data
  expect(after.position).toBe('dispatcher')
  expect(after).not.toHaveProperty('started')
  // Activity logs the field names only, never the values.
  const logs=await saves(id)
  // The add lists every field; the older copy's save changed only the group; clearing the date and changing the position logs both.
  expect(logs.map(l=>l.details.changes.map((c:{field:string})=>c.field))).toEqual([['name','phone','number','group','ended','position','started'],['group'],['position','started']])
  for(const l of logs)for(const c of l.details.changes)expect(Object.keys(c)).toEqual(['field'])
 })
 test('a job position outside the three, and a start date after the end date, are refused and write nothing',async()=>{
  const base={name:'Riley Refused',phone:'',number:'T8802',group:'',ended:null}
  expect((await api('staff/records/employee',{as:S.manager,body:{data:{...base,position:'manager'}}})).status).toBe(400)
  const late=await api('staff/records/employee',{as:S.manager,body:{data:{...base,position:'mobile',started:'2026-06-01',ended:'2026-05-01'}}})
  expect(late.status).toBe(400)
  expect(late.body.error).toBe('The employment start date must be on or before the end date.')
  expect(await employee('T8802')).toBeUndefined()
 })
 test('an older copy of the app sending an end date before the kept start date is refused, and the record is unchanged',async()=>{
  const base={name:'Riley Kept',phone:'',number:'T8803',group:'',ended:null}
  expect((await api('staff/records/employee',{as:S.manager,body:{data:{...base,position:'mobile',started:'2026-06-01'}}})).status).toBe(200)
  const {id,data}=await employee('T8803')
  const res=await api('staff/records/employee',{as:S.manager,body:{id,data:{...base,ended:'2026-05-01'}}})
  expect(res.status).toBe(400)
  expect(res.body.error).toBe('The employment start date must be on or before the end date.')
  expect((await employee('T8803')).data).toEqual(data)
  expect(await saves(id)).toHaveLength(1)
 })
})

// L6. This must stay the file's last test: it reads `covered`, which the L2 cases above fill as they run. A focused run (-t) leaves `covered` incomplete and fails it.
describe('route guard',()=>{
 // Write routes that intentionally write no activity entry. None today; add one here with its reason rather than skipping the check.
 const noEntry:string[]=[]
 test('every write route is known and has an L2 case that checked its audit entry',()=>{
  const writes=[...new Set(app.routes.filter(r=>['POST','PUT','PATCH','DELETE'].includes(r.method)).map(r=>r.method+' '+r.path))].sort()
  // Every write route must log to the activity log (spec §3.2). Adding a route? Log it, add an expectLogged case above, then add it here.
  expect(writes).toEqual(['POST /api/onboarding/password','POST /api/public/requests','POST /api/staff/accounts','POST /api/staff/accounts/:id/temporary-password','POST /api/staff/checks','POST /api/staff/export','POST /api/staff/import/employees','POST /api/staff/items/:id/barcodes','POST /api/staff/labels/printed','POST /api/staff/movements','POST /api/staff/movements/batch','POST /api/staff/orders/:id/cancel','POST /api/staff/push/subscribe','POST /api/staff/push/unsubscribe','POST /api/staff/records/:kind','POST /api/staff/requests/:id','POST /api/staff/retention/hold'])
  expect(writes.filter(w=>!covered.has(w)&&!noEntry.includes(w))).toEqual([])
 })
})
