import { Hono } from 'hono'
import { createClient } from '@supabase/supabase-js'
import postgres from 'postgres'
import { drizzle } from 'drizzle-orm/postgres-js'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { sendPush,subscriptionSchema,type BrowserSubscription,type Vapid } from './push'
import {completedPasswordMetadata, firstSignInState, newPassword, staffSessionAllowed, temporaryCredentials} from './onboarding'
import { toCsv } from './report-format'
import { describeAccess,describeChange,recordLabel,type Access } from './lib/activity'
import { normaliseCode,isLocationCode } from './lib/scan/codes'
import type { Conflict } from './lib/scan/count'
import { movementKinds,permissionNames,stockDelta } from './domain'
import { orderComplete,orderFigures,type OrderData } from './lib/orders'
import { shortId } from './lib/inventory'
type Env={SUPABASE_URL:string;SUPABASE_PUBLISHABLE_KEY:string;SUPABASE_SECRET_KEY:string;DATABASE_URL?:string;HYPERDRIVE?:{connectionString:string};TURNSTILE_SITE_KEY:string;TURNSTILE_SECRET:string;RETENTION_ENABLED?:string;VAPID_PUBLIC_KEY?:string;VAPID_PRIVATE_KEY?:string;VAPID_SUBJECT?:string;PUBLIC_REQUEST_LIMIT?:{limit(options:{key:string}):Promise<{success:boolean}>}}
type Staff={id:string;superadmin:boolean;permissions:string[];sites:string[]}
type Row={id:string;kind:string;data:Record<string,any>;created_at:string;updated_at:string;closed_at:string|null}
type Db=ReturnType<typeof drizzle>
type Tx=Parameters<Parameters<Db['transaction']>[0]>[0]
const app=new Hono<{Bindings:Env;Variables:{db:Db;staff:Staff}}>()
class Fault extends Error {constructor(message:string,readonly status:400|401|403|404|409|429|503=400,readonly extra:Record<string,unknown>={}){super(message)}}
const uuid=z.uuid(), short=z.string().trim().min(1).max(250), blank=z.string().max(250), qty=z.number().int().positive().max(1000000)
const line=z.object({item:uuid,quantity:qty})
const schemas={
 item:z.object({name:short,sku:short,size:blank,manufacturer:blank,category:z.enum(['uniform','office','it','site']),threshold:z.number().int().min(0),requestable:z.boolean(),serialized:z.boolean().default(false),barcodes:z.array(z.string().max(250)).max(50).optional()}),
 manufacturer:z.object({name:short}),location:z.object({name:short,type:z.enum(['room','shelf','bin']),code:z.string().max(40).optional()}),reason:z.object({name:short}),
 employee:z.object({name:short,phone:blank,number:blank,group:blank,ended:z.iso.date().nullable(),position:z.enum(['mobile','static','dispatcher']).optional(),started:z.iso.date().nullable().optional()}),
 site:z.object({name:short,checklist:z.array(short).min(1).max(100)}),
 supplier:z.object({name:short,email:blank,phone:blank,notes:blank}),
 order:z.object({supplier:uuid,lines:z.array(line).min(1).max(50)}),
 terms:z.object({body:z.string().min(20).max(10000)}),asset:z.object({tag:short,item:uuid,serial:blank})
}
const permissions={item:'inventory',manufacturer:'inventory',location:'inventory',reason:'inventory',asset:'inventory',employee:'people',site:'sites',supplier:'purchasing',order:'purchasing',terms:'admin',request:'approve',check:'check'} as const
const can=(s:Staff,...p:string[])=>s.superadmin||p.some(x=>s.permissions.includes(x))
function need(s:Staff,...p:string[]){if(!can(s,...p))throw new Fault('Permission required',403)}
const siteAccess=(s:Staff,id:string)=>can(s,'sites')||s.sites.includes(id)
const j=JSON.stringify
async function row(db:Db|Tx,id:string,kind:string,lock=false){
 const [r]=await db.execute<Row>(sql`select * from inventory.records where id=${id} and kind=${kind} ${lock?sql`for update`:sql``}`)
 if(!r)throw new Fault('Record not found',404)
 return r
}
async function add(db:Db|Tx,kind:string,data:unknown){
 const [r]=await db.execute<{id:string}>(sql`insert into inventory.records(kind,data) values(${kind},${j(data)}::jsonb) returning id`)
 return r.id
}
async function audit(db:Db|Tx,s:Staff|null,action:string,id:string|null=null,details?:unknown){
 await db.execute(sql`insert into inventory.audit(actor,action,record,details) values(${s?.id??null},${action},${id},${details===undefined?null:j(details)}::jsonb)`)
}
/** Every normalised code a record answers to: an item's SKU and barcodes, a location's code, an asset's tag. */
function codesOf(kind:string,data:Record<string,any>|null|undefined):Set<string>{
 const out=new Set<string>(),add=(v:unknown)=>{const n=typeof v==='string'?normaliseCode(v):null;if(n)out.add(n)}
 if(kind==='item'){add(data?.sku);if(Array.isArray(data?.barcodes))data.barcodes.forEach(add)}
 if(kind==='location')add(data?.code)
 if(kind==='asset')add(data?.tag)
 return out
}
/** 409 when another record already answers to one of these normalised values. Take pg_advisory_xact_lock(533) first. */
async function assertCodesFree(tx:Tx,id:string|null,values:string[],message:(v:string,label:string)=>string){
 if(!values.length)return
 const rows=await tx.execute<{id:string;kind:string;data:Record<string,any>}>(sql`select id,kind,data from inventory.records where kind in ('item','location','asset')`)
 for(const v of values)for(const r of rows)if(r.id!==id&&codesOf(r.kind,r.data).has(v)){const label=recordLabel(r.kind,r.id,r.data);throw new Fault(message(v,label),409,{owner:{kind:r.kind,id:r.id,label}})}
}
async function claim(tx:Tx,id:string,s:Staff,action:string){
 const r=await tx.execute(sql`insert into inventory.commands(id,actor,action) values(${id},${s.id},${action}) on conflict do nothing returning id`)
 if(r.length)return true
 const previous=await tx.execute(sql`select id from inventory.commands where id=${id} and actor=${s.id} and action=${action}`)
 if(!previous.length)throw new Fault('Operation ID already in use',409)
 return false
}
app.use('/api/*',async(c,next)=>{
 c.header('Cache-Control','no-store')
 c.header('X-Content-Type-Options','nosniff')
 c.header('Referrer-Policy','no-referrer')
 c.header('X-Frame-Options','DENY')
 c.header('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'")
 await next()
})
app.get('/api/config',c=>c.json({url:c.env.SUPABASE_URL,key:c.env.SUPABASE_PUBLISHABLE_KEY,turnstile:c.env.TURNSTILE_SITE_KEY}))
app.use('/api/*',async(c,next)=>{
 const databaseUrl=c.env.HYPERDRIVE?.connectionString||c.env.DATABASE_URL
 if(!databaseUrl)throw new Fault('Database is not configured',503)
 const client=postgres(databaseUrl,{prepare:false,max:1,connect_timeout:8,fetch_types:false})
 c.set('db',drizzle(client))
 try{await next()}finally{await client.end({timeout:1})}
})
app.get('/api/public/catalogue',async c=>c.json(await c.var.db.execute(sql`select id,data->>'name' name,data->>'size' size from inventory.records where kind='item' and data->>'requestable'='true' and data->>'category'='uniform' order by name,size`)))
app.post('/api/public/requests',async c=>{
 const limiter=c.env.PUBLIC_REQUEST_LIMIT
 if(limiter&&!(await limiter.limit({key:c.req.header('cf-connecting-ip')||'local'})).success)throw new Fault('Too many requests. Try again shortly.',429)
 const b=z.object({name:short,phone:z.string().regex(/^[+0-9(). -]{7,25}$/),signature:short,lines:z.array(line).min(1).max(25),token:z.string().min(1).max(2500)}).parse(await c.req.json())
 if(!c.env.TURNSTILE_SECRET)throw new Fault('Verification unavailable',503)
 const res=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',body:new URLSearchParams({secret:c.env.TURNSTILE_SECRET,response:b.token})})
 const verification=await res.json() as {success:boolean;hostname?:string}
 if(!verification.success||(new URL(c.req.url).hostname==='staff.guardiumsecurity.com'&&verification.hostname!=='staff.guardiumsecurity.com'))throw new Fault('Complete verification again')
 const {token,...data}=b
 const id=await c.var.db.transaction(async tx=>{
  if(new Set(b.lines.map(l=>l.item)).size!==b.lines.length)throw new Fault('Combine duplicate item lines')
  for(const l of b.lines){const r=await row(tx,l.item,'item');if(!r.data.requestable||r.data.category!=='uniform')throw new Fault('Item is unavailable for requests')}
  const record={...data,status:'pending',issued:{}},created=await add(tx,'request',record)
  await audit(tx,null,'request.submitted',created,{created:true,changes:describeChange('request',null,record)})
  return created
 })
 await notify(c.var.db,c.env,['approve']).catch(()=>undefined)
 return c.json({id},201)
})
app.post('/api/onboarding/password',async c=>{
 const token=c.req.header('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
 if(!token)throw new Fault('Sign in with your temporary password first',401)
 const authOptions={persistSession:false,autoRefreshToken:false}
 const proof=createClient(c.env.SUPABASE_URL,c.env.SUPABASE_PUBLISHABLE_KEY,{auth:authOptions})
 const {data:session,error:sessionError}=await proof.auth.getClaims(token)
 if(sessionError||!session?.claims.sub)throw new Fault('Sign in with your temporary password again',401)
 const id=session.claims.sub
 const limiter=c.env.PUBLIC_REQUEST_LIMIT
 if(limiter&&!(await limiter.limit({key:'setup:'+id})).success)throw new Fault('Too many attempts. Wait a minute and try again.',429)
 const input=newPassword.parse(await c.req.json())
 await c.var.db.transaction(async tx=>{
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${id},573))`)
  const active=await tx.execute(sql`select id from inventory.staff where id=${id} and active and auth_after<=${session.claims.iat||0}`)
  if(!active.length)throw new Fault('Staff access is unavailable',403)
  const admin=createClient(c.env.SUPABASE_URL,c.env.SUPABASE_SECRET_KEY,{auth:authOptions})
  const {data:found,error:lookupError}=await admin.auth.admin.getUserById(id)
  if(lookupError||!found.user?.email)throw new Fault('Password setup could not be verified',403)
  const user=found.user
  if(firstSignInState(user.app_metadata)!=='password'||firstSignInState(session.claims.app_metadata)!=='password')throw new Fault('Temporary password setup is no longer available. Contact your administrator.',403)
  const verified=await proof.auth.signInWithPassword({email:user.email!,password:input.current})
  if(verified.error||verified.data.user?.id!==id)throw new Fault('The temporary password did not match',401)
  try{
   const {error}=await admin.auth.admin.updateUserById(id,{password:input.password,app_metadata:{...user.app_metadata,...completedPasswordMetadata}})
   if(error)throw new Fault('Could not set that password. Check the password requirements and try again.',400)
  }finally{await proof.auth.signOut({scope:'local'}).catch(()=>undefined)}
  await audit(tx,{id,superadmin:false,permissions:[],sites:[]},'staff.initial_password').catch(()=>undefined)
 })
 return c.json({ok:true})
})

app.use('/api/staff/*',async(c,next)=>{
 const token=c.req.header('authorization')?.match(/^Bearer (\S+)$/i)?.[1]
 if(!token)throw new Fault('Sign in first',401)
 const client=createClient(c.env.SUPABASE_URL,c.env.SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:false}})
 const {data,error}=await client.auth.getClaims(token)
 if(error||!data?.claims.sub)throw new Fault('Sign in again',401)
 if(!staffSessionAllowed(data.claims.app_metadata))throw new Fault('Finish temporary password setup first',403)
 const [s]=await c.var.db.execute<Staff>(sql`select id,superadmin,permissions,sites from inventory.staff where id=${data.claims.sub} and active and auth_after<=${data.claims.iat||0}`)
 if(!s)throw new Fault('Staff access is unavailable',403)
 c.set('staff',s);await next()
})
app.get('/api/staff/me',c=>c.json(c.var.staff))
app.get('/api/staff/accounts',async c=>{if(!c.var.staff.superadmin)throw new Fault('Superadmin access is required',403);return c.json(await c.var.db.execute(sql`select * from inventory.staff order by email`))})
app.post('/api/staff/accounts',async c=>{
 if(!c.var.staff.superadmin)throw new Fault('Superadmin access is required',403)
 const b=z.object({id:uuid.optional(),email:z.email(),active:z.boolean(),permissions:z.array(z.enum(permissionNames)),sites:z.array(uuid),name:z.string().trim().max(80).optional()}).parse(await c.req.json())
 if(b.id===c.var.staff.id||(!c.var.staff.superadmin&&b.permissions.includes('admin')))throw new Fault('Account change is restricted',403)
 let id=b.id
 const initial=b.id?null:temporaryCredentials()
 if(!id&&initial){
  const client=createClient(c.env.SUPABASE_URL,c.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}})
  const created=await client.auth.admin.createUser({email:b.email,password:initial.password,email_confirm:true,app_metadata:initial.metadata})
  if(created.error)throw new Fault('Could not create staff account. Check whether that email already exists.',409)
  id=created.data.user.id
 }
 await c.var.db.transaction(async tx=>{
  const [previous]=await tx.execute<Access>(sql`select active,permissions,sites,name from inventory.staff where id=${id} for update`)
  const named=b.name!==undefined
  const [next]=await tx.execute<Access>(sql`insert into inventory.staff(id,email,active,permissions,sites,name) values(${id},${b.email},${b.active},array(select jsonb_array_elements_text(${j(b.permissions)}::jsonb)),array(select jsonb_array_elements_text(${j(b.sites)}::jsonb)::uuid),${b.name||null}) on conflict(id) do update set active=excluded.active,permissions=excluded.permissions,sites=excluded.sites,name=case when ${named} then excluded.name else inventory.staff.name end where not inventory.staff.superadmin returning active,permissions,sites,name`)
  if(next)await audit(tx,c.var.staff,'staff.access',id,{created:!previous,changes:describeAccess(previous??null,next)})
 })
 return c.json(initial?{id,temporaryPassword:initial.password,expiresAt:initial.metadata.guardium_temporary_password_until}:{id})
})
app.post('/api/staff/accounts/:id/temporary-password',async c=>{
 const staff=c.var.staff
 if(!staff.superadmin)throw new Fault('Superadmin access is required',403)
 const id=uuid.parse(c.req.param('id'))
 if(id===staff.id)throw new Fault('Use the first administrator recovery procedure',403)
 const admin=createClient(c.env.SUPABASE_URL,c.env.SUPABASE_SECRET_KEY,{auth:{persistSession:false}})
 const replacement=await c.var.db.transaction(async tx=>{
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${id},573))`)
  const [target]=await tx.execute<{superadmin:boolean}>(sql`select superadmin from inventory.staff where id=${id} and active for update`)
  if(!target||target.superadmin)throw new Fault('Select an active staff account',409)
  const {data,error}=await admin.auth.admin.getUserById(id)
  if(error||!data.user||firstSignInState(data.user.app_metadata)==='ready')throw new Fault('Use password recovery for an account that has finished setup',409)
  const issued=temporaryCredentials()
  const updated=await admin.auth.admin.updateUserById(id,{password:issued.password,app_metadata:{...data.user.app_metadata,...issued.metadata}})
  if(updated.error)throw new Fault('Could not issue a replacement temporary password',409)
  await tx.execute(sql`update inventory.staff set auth_after=floor(extract(epoch from now()))::int+1 where id=${id}`)
  await audit(tx,staff,'staff.temporary_password_reissued',id)
  return issued
 })
 return c.json({temporaryPassword:replacement.password,expiresAt:replacement.metadata.guardium_temporary_password_until})
})

app.get('/api/staff/records',async c=>{
 const s=c.var.staff
 const kinds=Object.entries(permissions).filter(([k,p])=>can(s,p)||(['item','location','terms'].includes(k)&&can(s,'issue','approve','purchasing','sites'))||(k==='employee'&&can(s,'approve','issue'))||(k==='request'&&can(s,'issue'))||(['site','check'].includes(k)&&can(s,'check','sites'))||(['order','supplier'].includes(k)&&can(s,'inventory'))).map(([k])=>k)
 const records=await c.var.db.execute<Row>(sql`select * from inventory.records where kind in (select jsonb_array_elements_text(${j(kinds)}::jsonb)) order by updated_at desc`)
 return c.json(records.filter(r=>r.kind==='site'?siteAccess(s,r.id):r.kind==='check'?siteAccess(s,r.data.site):r.kind==='terms'&&!can(s,'admin')?r.closed_at===null:true).map(r=>{
  if(r.kind==='check'&&!can(s,'gps')){const {gps,...data}=r.data;return {...r,data}}
  if(r.kind==='supplier'&&!can(s,'purchasing')){const {notes,...data}=r.data;return {...r,data}}
  return r
 }))
})
app.post('/api/staff/records/:kind',async c=>{
 const kind=c.req.param('kind') as keyof typeof schemas
 if(!Object.hasOwn(schemas,kind))throw new Fault('Unknown record type')
 need(c.var.staff,permissions[kind])
 const b=z.object({id:uuid.optional(),data:z.unknown()}).parse(await c.req.json())
 const data=schemas[kind].parse(b.data) as Record<string,any>
 let barcodes:string[]|undefined,code:string|undefined
 if(kind==='item'&&data.barcodes!==undefined){
  const seen=new Set<string>()
  for(const raw of data.barcodes){const n=normaliseCode(raw);if(!n)throw new Fault(`Barcode "${raw}" isn't valid`);seen.add(n)}
  if(seen.size>10)throw new Fault('An item can have at most 10 barcodes')
  barcodes=[...seen]
 }
 if(kind==='location'){
  if(data.code!==undefined){code=normaliseCode(data.code)??'';if(code&&!isLocationCode(code))throw new Fault('Location codes use 1–20 letters, numbers or dashes')}
  if(!b.id&&!code)throw new Fault('Add a location code')
 }
 // Edits keep a stored value when the key is missing: older app copies still send records without it.
 const finish=(old?:Record<string,any>)=>{
  const out:Record<string,any>={...data};delete out.barcodes;delete out.code
  const bc=barcodes??old?.barcodes,cd=code??old?.code
  if(kind==='item'&&bc?.length)out.barcodes=bc
  if(kind==='location'&&cd)out.code=cd
  if(kind==='employee'){
   // Left out keeps what's stored: a copy of the app opened before these fields existed sends employees without them. started:null clears the date.
   const position=data.position??old?.position,started=data.started===undefined?old?.started:data.started
   delete out.position;delete out.started
   if(position)out.position=position
   if(started)out.started=started
   if(out.started&&out.ended&&out.started>out.ended)throw new Fault('The employment start date must be on or before the end date.')
  }
  return out
 }
 const free=(v:string,label:string)=>`${v} is already used by ${label}`
 const id=await c.var.db.transaction(async tx=>{
  if(['item','location','asset'].includes(kind))await tx.execute(sql`select pg_advisory_xact_lock(533)`)
  if(kind==='terms'){await tx.execute(sql`select pg_advisory_xact_lock(511)`);await tx.execute(sql`update inventory.records set closed_at=now() where kind='terms' and closed_at is null`)}
  if(kind==='order'){const order=schemas.order.parse(data);await row(tx,order.supplier,'supplier');for(const l of order.lines)await row(tx,l.item,'item')}
  if(kind==='asset'){const asset=schemas.asset.parse(data);if(!(await row(tx,asset.item,'item',true)).data.serialized)throw new Fault('Select a SKU configured for individual asset tracking')}
  if(!b.id){const next=finish();await assertCodesFree(tx,null,[...codesOf(kind,next)],free);const created=await add(tx,kind,next);await audit(tx,c.var.staff,kind+'.save',created,{created:true,changes:describeChange(kind,null,next)});return created}
  if(['terms','asset','order'].includes(kind))throw new Fault('This record cannot be edited directly')
  const current=await row(tx,b.id,kind,true)
  if(kind==='item'&&Boolean(current.data.serialized)!==schemas.item.parse(data).serialized){
   const used=await tx.execute(sql`select 1 from inventory.stock where item=${b.id} union all select 1 from inventory.records where kind='asset' and data->>'item'=${b.id} limit 1`)
   if(used.length)throw new Fault('Create a separate SKU to change tracking after stock or asset records exist',409)
  }
  const next=finish(current.data),before=codesOf(kind,current.data)
  await assertCodesFree(tx,b.id,[...codesOf(kind,next)].filter(v=>!before.has(v)),free)
  await tx.execute(sql`update inventory.records set data=${j(next)}::jsonb,updated_at=now() where id=${b.id}`)
  await audit(tx,c.var.staff,kind+'.save',b.id,{created:false,changes:describeChange(kind,current.data,next)})
  return b.id
 })
 return c.json({id})
})
app.post('/api/staff/items/:id/barcodes',async c=>{
 need(c.var.staff,'inventory')
 const id=uuid.parse(c.req.param('id')),b=z.object({code:z.string().max(250)}).parse(await c.req.json())
 const code=normaliseCode(b.code)
 if(!code)throw new Fault('Enter a barcode')
 await c.var.db.transaction(async tx=>{
  await tx.execute(sql`select pg_advisory_xact_lock(533)`)
  const item=await row(tx,id,'item',true)
  if(codesOf('item',item.data).has(code))return
  await assertCodesFree(tx,id,[code],(v,label)=>'Already linked to '+label)
  if((item.data.barcodes??[]).length>=10)throw new Fault('An item can have at most 10 barcodes')
  await tx.execute(sql`update inventory.records set data=jsonb_set(data,'{barcodes}',coalesce(data->'barcodes','[]'::jsonb)||${j([code])}::jsonb),updated_at=now() where id=${id}`)
  await audit(tx,c.var.staff,'item.barcode_add',id,{created:false,changes:[{field:'barcodes',added:[code],removed:[]}]})
 })
 return c.json({ok:true,code})
})
app.post('/api/staff/labels/printed',async c=>{
 const s=c.var.staff
 need(s,'inventory','issue','purchasing','sites')
 const b=z.object({id:uuid,printed:z.iso.datetime({offset:true}),labels:z.array(z.object({kind:z.enum(['item','location','asset']),id:uuid,value:short})).min(1).max(500)}).parse(await c.req.json())
 await c.var.db.transaction(async tx=>{
  if(!await claim(tx,b.id,s,'labels'))return
  const labels=b.labels.map(l=>({kind:l.kind,id:l.id.toLowerCase(),value:l.value}))
  await audit(tx,s,'labels.printed',labels.length===1?labels[0].id:null,{count:labels.length,printed:b.printed,labels})
 })
 return c.json({ok:true})
})
app.post('/api/staff/requests/:id',async c=>{
 need(c.var.staff,'approve')
 const id=uuid.parse(c.req.param('id')),b=z.object({status:z.enum(['approved','declined']),employee:uuid.optional()}).parse(await c.req.json())
 await c.var.db.transaction(async tx=>{
  if((await row(tx,id,'request',true)).data.status!=='pending')throw new Fault('Request was already reviewed',409)
  if(b.status==='approved'){
   if(!b.employee)throw new Fault('Verify the employee first')
   const employee=await row(tx,b.employee,'employee')
   if(employee.data.ended&&String(employee.data.ended)<new Intl.DateTimeFormat('en-CA',{timeZone:'America/Edmonton'}).format(new Date()) /* today in Alberta, YYYY-MM-DD */)throw new Fault('This employee’s employment has ended. Choose a current employee.',409)
  }
  await tx.execute(sql`update inventory.records set data=data||${j(b)}::jsonb,closed_at=case when ${b.status}='declined' then now() else null end where id=${id}`)
  await audit(tx,c.var.staff,'request.'+b.status,id)
 })
 return c.json({ok:true})
})
async function updateBalance(tx:Tx,item:string,at:string,a:number,i:number){
 const loc=await tx.execute(sql`select id from inventory.records where id=${at} and kind in ('location','site')`)
 if(!loc.length)throw new Fault('Invalid stock location')
 await tx.execute(sql`insert into inventory.stock values(${item},${at},0,0) on conflict do nothing`)
 const changed=await tx.execute(sql`update inventory.stock set available=available+${a},inspection=inspection+${i} where item=${item} and location=${at} and available+${a}>=0 and inspection+${i}>=0 returning item`)
 if(!changed.length)throw new Fault('Insufficient stock',409)
}
const movement=z.object({id:uuid,item:uuid,location:uuid,destination:uuid.optional(),employee:uuid.optional(),request:uuid.optional(),order:uuid.optional(),asset:uuid.optional(),kind:z.enum(movementKinds),quantity:qty,reason:short,condition:blank.optional(),signature:short.optional(),terms:uuid.optional(),accepted:z.boolean().optional()})
app.get('/api/staff/stock',async c=>{need(c.var.staff,'inventory','issue','purchasing','sites');return c.json(await c.var.db.execute(sql`select * from inventory.stock`))})
app.get('/api/staff/movements',async c=>{need(c.var.staff,'inventory','issue');return c.json(await c.var.db.execute(sql`select m.*, s.name actor_name from inventory.movements m left join inventory.staff s on s.id=m.actor order by m.created_at desc limit 500`))})
const activityTypes={records:['%.save','item.barcode_add'],stock:['stock.%','count.post','receive.post'],requests:['request.%'],orders:['order.%'],access:['staff.%'],exports:['export.%','import.%'],retention:['retention.%'],labels:['labels.%'],notifications:['notifications.%'],checks:['site.check']}
const activityQuery=z.object({person:z.union([uuid,z.enum(['public','system'])]).optional(),type:z.enum(Object.keys(activityTypes) as [keyof typeof activityTypes,...(keyof typeof activityTypes)[]]).optional(),record:uuid.optional(),q:z.string().max(100).optional(),from:z.iso.datetime({offset:true}).optional(),to:z.iso.datetime({offset:true}).optional(),before:z.string().regex(/^\d{1,18}$/).optional(),limit:z.coerce.number().int().min(1).max(200).default(50)})
const uuidText='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
// The record an entry labels: a stock entry's item, else the record itself, else (old entries, holds) a movement's item. Only ever matches against labels, never employee or request data.
function activityFilter(p:z.infer<typeof activityQuery>,admin:boolean){
 const w=[sql`true`],pat=(x:string)=>x.includes('%')?sql`a.action like ${x}`:sql`a.action=${x}`
 if(p.person==='public')w.push(sql`a.actor is null and a.action='request.submitted'`)
 else if(p.person==='system')w.push(sql`a.actor is null and a.action='retention.run'`)
 else if(p.person)w.push(sql`a.actor=${p.person}`)
 if(p.type)w.push(sql`(${sql.join(activityTypes[p.type].map(pat),sql` or `)})`)
 if(p.record){const r=p.record.toLowerCase();w.push(sql`(a.record=${r} or a.details->>'item'=${r} or a.details->>'location'=${r} or a.details->>'destination'=${r} or lower(a.details->>'asset')=${r} or a.details->'lines' @> jsonb_build_array(jsonb_build_object('item',${r}::text)) or a.details->'lines' @> jsonb_build_array(jsonb_build_object('location',${r}::text)) or (a.details is null and a.action like 'stock.%' and (m.item=${r} or m.location=${r} or m.destination=${r})))`)}
 if(p.q){const x=p.q.toLowerCase(),has=(e:ReturnType<typeof sql>)=>sql`strpos(lower(${e}),${x})>0`
  const hit=[has(sql`s.name`),has(sql`case t.kind when 'item' then concat_ws(' ',t.data->>'name',t.data->>'sku',t.data->>'size') when 'location' then concat_ws(' ',t.data->>'name',t.data->>'code') when 'asset' then t.data->>'tag' when 'request' then 'R-'||upper(right(replace(t.id::text,'-',''),4)) when 'order' then 'PO-'||upper(right(replace(t.id::text,'-',''),4)) end`)]
  hit.push(has(sql`a.details->>'reference'`));if(admin)hit.push(has(sql`s.email`))
  w.push(sql`(${sql.join(hit,sql` or `)})`)}
 if(p.from)w.push(sql`a.created_at>=${p.from}::timestamptz`)
 if(p.to)w.push(sql`a.created_at<${p.to}::timestamptz`)
 if(p.before)w.push(sql`a.id<${p.before}::bigint`)
 return sql.join(w,sql` and `)
}
app.get('/api/staff/activity',async c=>{
 const s=c.var.staff,db=c.var.db,p=activityQuery.parse(c.req.query()),admin=can(s,'admin')
 if(!admin){
  const [r]=p.record&&can(s,'inventory')?await db.execute<{kind:string}>(sql`select kind from inventory.records where id=${p.record}`):[]
  if(!r||!['item','location','asset'].includes(r.kind))throw new Fault('Permission required',403)
 }
 type A={id:string;created_at:string;removable_from:string;actor:string|null;actor_name:string|null;actor_email:string|null;action:string;record:string|null;details:any;hold:boolean;mitem:string|null;tid:string|null;tkind:string|null;tdata:Record<string,unknown>|null;tsid:string|null;tsname:string|null;tsemail:string|null}
 const rows=await db.execute<A>(sql`select a.id::text id,a.created_at,a.created_at+interval '1 year' removable_from,a.actor,s.name actor_name,s.email actor_email,a.action,a.record,a.details,a.hold,m.item mitem,t.id tid,t.kind tkind,t.data tdata,ts.id tsid,ts.name tsname,ts.email tsemail
  from inventory.audit a left join inventory.staff s on s.id=a.actor left join inventory.movements m on m.id=a.record left join inventory.staff ts on a.action like 'staff.%' and ts.id=a.record
  left join inventory.records t on t.id=case when a.action like 'stock.%' then coalesce(case when a.details->>'item'~*${uuidText} then (a.details->>'item')::uuid end,m.item) when m.id is not null then m.item else a.record end
  where ${activityFilter(p,admin)} order by a.id desc limit ${p.limit}`)
 const entries=rows.map(r=>{
  const stock=r.action.startsWith('stock.'),item=stock?(typeof r.details?.item==='string'&&new RegExp(uuidText,'i').test(r.details.item)?r.details.item:r.mitem):null
  // A staff.* entry's record is a staff account: its name, else (admins only) its email. Only admins can reach these entries.
  const staffed=r.action.startsWith('staff.')&&r.record
  const record=r.tid?{id:r.tid,kind:r.tkind,label:recordLabel(r.tkind,r.tid,r.tdata)}:staffed?(r.tsid?{id:r.tsid,kind:'staff',label:r.tsname||(admin&&r.tsemail)||'Staff account'}:{id:r.record as string,kind:null,label:'Removed account'}):item||r.record?{id:(item??r.record) as string,kind:null,label:recordLabel(null,'',null)}:null
  const actor=r.actor?{id:r.actor,name:r.actor_name,...(admin&&{email:r.actor_email})}:{kind:r.action==='request.submitted'?'public':'system'}
  return {id:r.id,at:new Date(r.created_at).toISOString(),actor,action:r.action,record,details:r.details,hold:r.hold,removableFrom:new Date(r.removable_from).toISOString()}
 })
 return c.json({entries,next:entries.length===p.limit?entries[entries.length-1].id:null})
})
// What each employee currently holds, over the full history: issued minus returned, lost and damaged.
app.get('/api/staff/holdings',async c=>{need(c.var.staff,'inventory','issue');return c.json(await c.var.db.execute(sql`select employee,item,sum(case when kind='issue' then quantity else -quantity end)::int quantity,min(created_at) filter (where kind='issue') since from inventory.movements where employee is not null and kind in ('issue','return','lost','damaged') group by employee,item having sum(case when kind='issue' then quantity else -quantity end)>0 order by employee,item`))})
app.post('/api/staff/movements',async c=>{
 const b=movement.parse(await c.req.json()),s=c.var.staff
 if(b.order&&b.kind!=='receive')throw new Fault('Purchase orders only accept receipts')
 const employeeKinds=['issue','return','lost','damaged']
 need(s,...(b.order?['purchasing','inventory']:[employeeKinds.includes(b.kind)?'issue':'inventory']))
 await c.var.db.transaction(async tx=>{
  if(!await claim(tx,b.id,s,'movement'))return
  const sku=await row(tx,b.item,'item',true)
  if(Boolean(sku.data.serialized)!==Boolean(b.asset))throw new Fault(sku.data.serialized?'Select a serialized asset for this SKU':'This SKU is tracked by quantity')
  if(employeeKinds.includes(b.kind)&&!b.employee)throw new Fault('Select an employee')
  if(b.employee)await row(tx,b.employee,'employee',true)
  if(b.kind==='issue'){
   if(!b.accepted||!b.signature||!b.terms)throw new Fault('Employee acknowledgement is required')
   if((await row(tx,b.terms,'terms',true)).closed_at)throw new Fault('Reload current terms',409)
  }
  if(['return','lost','damaged'].includes(b.kind)){
   if(!b.condition)throw new Fault('Record the condition')
   const [r]=await tx.execute<{outstanding:number}>(sql`select coalesce(sum(case when kind='issue' then quantity else -quantity end),0)::int outstanding from inventory.movements where employee=${b.employee} and item=${b.item} and kind in ('issue','return','lost','damaged')`)
   if(r.outstanding<b.quantity)throw new Fault('Quantity exceeds outstanding items',409)
  }
  if(b.request){
   const r=await row(tx,b.request,'request',true)
   if(b.kind!=='issue'||!['approved','partial'].includes(r.data.status)||r.data.employee!==b.employee)throw new Fault('Request cannot be issued',409)
   const issued={...r.data.issued,[b.item]:(r.data.issued?.[b.item]??0)+b.quantity}
   if(!r.data.lines.some((l:z.infer<typeof line>)=>l.item===b.item&&issued[b.item]<=l.quantity))throw new Fault('Quantity exceeds request',409)
   const done=r.data.lines.every((l:z.infer<typeof line>)=>issued[l.item]===l.quantity)
   await tx.execute(sql`update inventory.records set data=data||${j({issued,status:done?'issued':'partial'})}::jsonb,closed_at=case when ${done} then now() else null end where id=${b.request}`)
  }
  if(b.order){
   const r=await row(tx,b.order,'order',true)
   if(b.kind!=='receive'||r.closed_at)throw new Fault('Order cannot be received',409)
   // Per item, ids lower-cased: an item listed on two lines is complete only when its total has arrived.
   const {ordered,received}=orderFigures(r.data as OrderData),item=b.item.toLowerCase()
   received[item]=(received[item]??0)+b.quantity
   if(received[item]>(ordered[item]??0))throw new Fault('Quantity exceeds order',409)
   const done=orderComplete(ordered,received)
   await tx.execute(sql`update inventory.records set data=data||${j({received,status:done?'received':'partial'})}::jsonb,closed_at=case when ${done} then now() else null end where id=${b.order}`)
  }
  if(b.asset){
   const asset=await row(tx,b.asset,'asset',true)
   const status=({receive:'available',issue:'assigned',return:'inspection',clear:'available',discard:'disposed',lost:'lost',damaged:'damaged',transfer:'available'} as Record<string,string>)[b.kind]
   if(!status||asset.data.item!==b.item||b.quantity!==1)throw new Fault('Invalid asset movement')
   const old=asset.data.status
   const valid=b.kind==='receive'?!old:['issue','transfer'].includes(b.kind)?old==='available'&&asset.data.location===b.location:['clear','discard'].includes(b.kind)?old==='inspection'&&asset.data.location===b.location:old==='assigned'&&asset.data.employee===b.employee
   if(!valid)throw new Fault('Asset is unavailable for this action',409)
   await tx.execute(sql`update inventory.records set data=data||${j({status,location:b.kind==='transfer'?b.destination:b.location,employee:b.kind==='issue'?b.employee:null})}::jsonb where id=${b.asset}`)
  }
  const [a,i]=stockDelta(b.kind,b.quantity)
  if(b.kind==='transfer'){
   if(!b.destination||b.destination===b.location)throw new Fault('Choose a different destination')
   for(const at of [b.location,b.destination].sort())await updateBalance(tx,b.item,at,at===b.location?a:-a,0)
  }else await updateBalance(tx,b.item,b.location,a,i)
  await tx.execute(sql`insert into inventory.movements(id,item,location,destination,employee,actor,kind,quantity,details) values(${b.id},${b.item},${b.location},${b.destination??null},${b.employee??null},${s.id},${b.kind},${b.quantity},${j({reason:b.reason,condition:b.condition,terms:b.terms,signature:b.signature,accepted:b.accepted,order:b.order,request:b.request,asset:b.asset})}::jsonb)`)
  await audit(tx,s,'stock.'+b.kind,b.id,{item:b.item.toLowerCase(),location:b.location.toLowerCase(),destination:b.destination?.toLowerCase(),quantity:b.quantity,request:b.request,order:b.order,asset:b.asset?.toLowerCase()})
 })
 return c.json({ok:true})
})
const lowerUuid=uuid.transform(s=>s.toLowerCase())
const countBatch=z.object({id:lowerUuid,kind:z.literal('count'),location:lowerUuid,startedAt:z.iso.datetime({offset:true}),lines:z.array(z.object({id:lowerUuid,item:lowerUuid,counted:z.number().int().min(0).max(1000000),expected:z.number().int().min(0).max(1000000)})).min(1).max(500)})
const receiveBatch=z.object({id:lowerUuid,kind:z.literal('receive'),order:lowerUuid.optional(),reference:z.string().trim().max(40).optional(),lines:z.array(z.object({id:lowerUuid,item:lowerUuid,location:lowerUuid,quantity:z.number().int().min(1).max(1000000)})).min(1).max(500)})
const batch=z.discriminatedUnion('kind',[countBatch,receiveBatch])
type Posted={id:string;item:string;kind:string;quantity:number;reason:string;before:number;counted:number}
/** Posts a whole list: a stock count at one location, or a delivery into one or more bins. */
app.post('/api/staff/movements/batch',async c=>{
 const s=c.var.staff
 need(s,'inventory','purchasing')
 const b=batch.parse(await c.req.json())
 return c.json(b.kind==='count'?await postCount(c.var.db,s,b):await postReceive(c.var.db,s,b))
})
/** A whole stock count at one location. Refused with 409 (nothing written, claim released) if any line's expected figure no longer matches the stock. */
async function postCount(db:Db,s:Staff,b:z.infer<typeof countBatch>){
 need(s,'inventory')
 if(new Set(b.lines.map(l=>l.item.toLowerCase())).size<b.lines.length||new Set(b.lines.map(l=>l.id.toLowerCase())).size<b.lines.length)throw new Fault('Each item can appear once in a count')
 return db.transaction(async tx=>{
  if(!await claim(tx,b.id,s,'count')){
   const [entry]=await tx.execute<{details:{unchanged?:number;lines?:{item:string}[]}}>(sql`select details from inventory.audit where action='count.post' and details->>'list'=${b.id} order by id desc limit 1`)
   const rows=await tx.execute<{id:string;item:string;kind:string;quantity:number;details:{reason:string;before:number;counted:number}}>(sql`select id,item,kind,quantity,details from inventory.movements where details->>'list'=${b.id}`)
   const order=(entry?.details.lines??[]).map(l=>l.item)
   const posted:Posted[]=rows.map(m=>({id:m.id,item:m.item,kind:m.kind,quantity:m.quantity,reason:m.details.reason,before:m.details.before,counted:m.details.counted})).sort((x,y)=>order.indexOf(x.item)-order.indexOf(y.item))
   return {replayed:true,posted,unchanged:entry?.details.unchanged??0}
  }
  const [place]=await tx.execute<{kind:string}>(sql`select kind from inventory.records where id=${b.location}`)
  if(place?.kind==='site')throw new Fault('Sites are counted with the movement form')
  if(place?.kind!=='location')throw new Fault('Record not found',404)
  const items=new Map<string,Row>()
  for(const l of [...b.lines].sort((x,y)=>x.item<y.item?-1:x.item>y.item?1:0)){
   const sku=await row(tx,l.item,'item',true)
   if(sku.data.serialized)throw new Fault(`${sku.data.name} is tracked as individual assets, so it can't be counted here`)
   items.set(l.item,sku)
  }
  const conflicts:Conflict[]=[]
  for(const l of b.lines){
   const [st]=await tx.execute<{available:number}>(sql`select available from inventory.stock where item=${l.item} and location=${b.location}`)
   const now=st?.available??0
   if(now===l.expected)continue
   const [last]=await tx.execute<{kind:string;quantity:number;at:string}>(sql`select kind,quantity,created_at at from inventory.movements where item=${l.item} and (location=${b.location} or destination=${b.location}) order by created_at desc,id desc limit 1`)
   conflicts.push({line:l.id,item:l.item,expected:l.expected,now,...(last?{last:{kind:last.kind,quantity:last.quantity,at:new Date(last.at).toISOString()}}:{})})
  }
  if(conflicts.length)throw new Fault('Stock changed while you were counting. Nothing was posted.',409,{conflicts})
  const posted:Posted[]=[]
  for(const l of b.lines){
   const diff=l.counted-l.expected
   if(!diff)continue
   const kind=diff>0?'increase':'decrease',quantity=Math.abs(diff)
   const [seen]=await tx.execute(sql`select 1 from inventory.movements where item=${l.item} and (location=${b.location} or destination=${b.location}) limit 1`)
   const reason=seen?'Stock count':'Opening count'
   await updateBalance(tx,l.item,b.location,...stockDelta(kind,quantity))
   await tx.execute(sql`insert into inventory.movements(id,item,location,actor,kind,quantity,details) values(${l.id},${l.item},${b.location},${s.id},${kind},${quantity},${j({reason,list:b.id,before:l.expected,counted:l.counted})}::jsonb)`)
   posted.push({id:l.id,item:l.item.toLowerCase(),kind,quantity,reason,before:l.expected,counted:l.counted})
  }
  const unchanged=b.lines.length-posted.length
  await audit(tx,s,'count.post',b.location,{list:b.id,location:b.location.toLowerCase(),startedAt:b.startedAt,increases:posted.filter(p=>p.kind==='increase').length,decreases:posted.filter(p=>p.kind==='decrease').length,unchanged,lines:b.lines.map(l=>({item:l.item.toLowerCase(),before:l.expected,counted:l.counted}))})
  return {ok:true,posted,unchanged}
 })
}
type Received={id:string;item:string;location:string;quantity:number}
type OrderState={id:string;status:string;received:Record<string,number>}
const byItemThenPlace=(x:{item:string;location:string},y:{item:string;location:string})=>x.item<y.item?-1:x.item>y.item?1:x.location<y.location?-1:x.location>y.location?1:0
async function orderState(tx:Tx,id:string):Promise<OrderState>{
 const [r]=await tx.execute<Row>(sql`select * from inventory.records where id=${id} and kind='order'`)
 return {id,status:String(r?.data.status??'open'),received:orderFigures((r?.data??{lines:[]}) as OrderData).received}
}
/**
 * A delivery: stock into each bin, the order's received figures and status, one activity entry. All or nothing.
 * Locks the items in sorted id order, then the order, the same order the single-movement route uses.
 */
async function postReceive(db:Db,s:Staff,b:z.infer<typeof receiveBatch>){
 if(!b.order&&!can(s,'inventory'))throw new Fault('Receiving without a purchase order needs the inventory permission',403)
 if(new Set(b.lines.map(l=>l.id)).size<b.lines.length||new Set(b.lines.map(l=>l.item+' '+l.location)).size<b.lines.length)throw new Fault('Each item can appear once per bin')
 const reference=b.reference||undefined
 return db.transaction(async tx=>{
  if(!await claim(tx,b.id,s,'receive')){
   const [entry]=await tx.execute<{details:{lines?:{item:string;location:string}[]}}>(sql`select details from inventory.audit where action='receive.post' and details->>'list'=${b.id} order by id desc limit 1`)
   const rows=await tx.execute<Received>(sql`select id,item,location,quantity from inventory.movements where details->>'list'=${b.id}`)
   const at=(entry?.details.lines??[]).map(l=>l.item+' '+l.location)
   const posted=rows.map(m=>({id:m.id,item:m.item,location:m.location,quantity:m.quantity})).sort((x,y)=>at.indexOf(x.item+' '+x.location)-at.indexOf(y.item+' '+y.location))
   return {replayed:true,posted,...(b.order?{order:await orderState(tx,b.order)}:{})}
  }
  for(const place of new Set(b.lines.map(l=>l.location))){
   const [r]=await tx.execute<{kind:string}>(sql`select kind from inventory.records where id=${place}`)
   if(r?.kind==='site')throw new Fault('Deliveries to a site are recorded with the movement form')
   if(r?.kind!=='location')throw new Fault('Record not found',404)
  }
  const names=new Map<string,string>()
  for(const item of [...new Set(b.lines.map(l=>l.item))].sort()){
   const sku=await row(tx,item,'item',true)
   if(sku.data.serialized)throw new Fault(`${sku.data.name} is tracked as individual assets, so it can't be received here`)
   names.set(item,String(sku.data.name))
  }
  let reason='Delivery received',order:OrderState|undefined
  if(b.order){
   const r=await row(tx,b.order,'order',true),number=shortId('PO',r.id)
   if(r.closed_at)throw new Fault(`${number} is closed. Nothing was posted.`,409,{code:'order_closed'})
   const {ordered,received}=orderFigures(r.data as OrderData)
   for(const [item,name] of names)if(!ordered[item])throw new Fault(`${name} isn't on ${number}`)
   const next={...received}
   for(const l of b.lines)next[l.item]=(next[l.item]??0)+l.quantity
   if([...names.keys()].some(item=>next[item]>ordered[item]))throw new Fault(`More than is still to come on ${number}. Nothing was posted.`,409,{code:'over_receipt',received})
   const done=orderComplete(ordered,next),status=done?'received':'partial'
   await tx.execute(sql`update inventory.records set data=data||${j({received:next,status})}::jsonb,closed_at=case when ${done} then now() else null end where id=${b.order}`)
   reason=number;order={id:b.order,status,received:next}
  }
  for(const l of [...b.lines].sort(byItemThenPlace)){
   await updateBalance(tx,l.item,l.location,...stockDelta('receive',l.quantity))
   await tx.execute(sql`insert into inventory.movements(id,item,location,actor,kind,quantity,details) values(${l.id},${l.item},${l.location},${s.id},'receive',${l.quantity},${j({reason,...(reference?{reference}:{}),list:b.id,...(b.order?{order:b.order}:{})})}::jsonb)`)
  }
  await audit(tx,s,'receive.post',b.order??null,{list:b.id,...(b.order?{order:b.order}:{}),...(reference?{reference}:{}),units:b.lines.reduce((n,l)=>n+l.quantity,0),bins:new Set(b.lines.map(l=>l.location)).size,lines:b.lines.map(l=>({item:l.item,location:l.location,quantity:l.quantity}))})
  return {ok:true,posted:b.lines.map(l=>({id:l.id,item:l.item,location:l.location,quantity:l.quantity})),...(order?{order}:{})}
 })
}
app.post('/api/staff/orders/:id/cancel',async c=>{
 need(c.var.staff,'purchasing')
 const id=uuid.parse(c.req.param('id'))
 await c.var.db.transaction(async tx=>{
  if((await row(tx,id,'order',true)).closed_at)throw new Fault('Order is closed',409)
  await tx.execute(sql`update inventory.records set data=data||'{"status":"cancelled"}'::jsonb,closed_at=now() where id=${id}`)
  await audit(tx,c.var.staff,'order.cancel',id)
 })
 return c.json({ok:true})
})
app.post('/api/staff/checks',async c=>{
 const s=c.var.staff;need(s,'check','sites')
 const b=z.object({id:uuid,site:uuid,version:short,checked:z.iso.datetime(),lines:z.array(z.object({name:short,status:z.enum(['present','missing','damaged']),quantity:z.number().int().min(0).optional(),notes:blank})).min(1).max(100),gps:z.object({lat:z.number().min(-90).max(90),lon:z.number().min(-180).max(180),accuracy:z.number().nonnegative()}).nullable(),reason:blank}).parse(await c.req.json())
 if(!siteAccess(s,b.site))throw new Fault('Site access has changed',403)
 if(!b.gps&&!b.reason.trim())throw new Fault('Record why location is unavailable')
 await c.var.db.transaction(async tx=>{
  if(!await claim(tx,b.id,s,'check'))return
  await row(tx,b.site,'site')
  await tx.execute(sql`insert into inventory.records(id,kind,data) values(${b.id},'check',${j({...b,supervisor:s.id})}::jsonb)`)
  await audit(tx,s,'site.check',b.id)
 })
 if(b.lines.some(l=>l.status!=='present'))await notify(c.var.db,c.env,['sites','check'],b.site).catch(()=>undefined)
 return c.json({ok:true})
})
function pushSettings(env:Env):Vapid|undefined{
 return env.VAPID_PUBLIC_KEY&&env.VAPID_PRIVATE_KEY&&env.VAPID_SUBJECT?{publicKey:env.VAPID_PUBLIC_KEY,privateKey:env.VAPID_PRIVATE_KEY,subject:env.VAPID_SUBJECT}:undefined
}
async function notify(db:Db,env:Env,permissions:string[],site?:string){
 const vapid=pushSettings(env)
 if(!vapid)return
 const targets=await db.execute<{endpoint:string;subscription:BrowserSubscription}>(sql`select p.endpoint,p.subscription from inventory.push_subscriptions p join inventory.staff s on s.id=p.staff_id
  where s.active and (s.superadmin or s.permissions && array(select jsonb_array_elements_text(${j(permissions)}::jsonb)))
  and (${site??null}::uuid is null or s.superadmin or 'sites'=any(s.permissions) or ${site??null}::uuid=any(s.sites)) limit 100`)
 for(let offset=0;offset<targets.length;offset+=5){
  await Promise.allSettled(targets.slice(offset,offset+5).map(async target=>{
   const status=await sendPush(subscriptionSchema.parse(target.subscription),vapid)
   if(status===404||status===410)await db.execute(sql`delete from inventory.push_subscriptions where endpoint=${target.endpoint}`)
  }))
 }
}
app.get('/api/staff/push/key',c=>c.json({publicKey:pushSettings(c.env)?.publicKey}))
app.post('/api/staff/push/subscribe',async c=>{
 if(!pushSettings(c.env))throw new Fault('Browser notifications are not configured',503)
 const sub=subscriptionSchema.parse(await c.req.json()),s=c.var.staff
 await c.var.db.transaction(async tx=>{
  await tx.execute(sql`insert into inventory.push_subscriptions(endpoint,staff_id,subscription) values(${sub.endpoint},${s.id},${j(sub)}::jsonb)
  on conflict(endpoint) do update set staff_id=excluded.staff_id,subscription=excluded.subscription`)
  await audit(tx,s,'notifications.on')
 })
 return c.json({ok:true})
})
app.post('/api/staff/push/unsubscribe',async c=>{
 const b=z.object({endpoint:z.url()}).parse(await c.req.json())
 await c.var.db.transaction(async tx=>{
  const removed=await tx.execute(sql`delete from inventory.push_subscriptions where endpoint=${b.endpoint} and staff_id=${c.var.staff.id} returning endpoint`)
  if(removed.length)await audit(tx,c.var.staff,'notifications.off')
 })
 return c.json({ok:true})
})

type ExpiryKind=z.infer<typeof expiryKind>
const expiryKind=z.enum(['employee','request','check','gps','movement','audit'])
function exportAllowed(s:Staff,k:ExpiryKind){
 const mapping={employee:['people'],request:['approve'],check:['check','sites'],gps:['gps'],movement:['inventory','issue'],audit:['admin']}
 if(k==='gps')return can(s,'gps')&&can(s,'check','sites')
 return can(s,...mapping[k])
}
app.get('/api/staff/expiry',async c=>{
 need(c.var.staff,'retention')
 const items=await c.var.db.execute<{id:string;kind:ExpiryKind;expires:string;hold:boolean}>(sql`select * from inventory.expiry where expires<=now()+interval '30 days' order by expires limit 2000`)
 const visible=[]
 for(const e of items){
  if(!exportAllowed(c.var.staff,e.kind))continue
  if(e.kind==='check'||e.kind==='gps'){const report=await row(c.var.db,e.id,'check');if(!siteAccess(c.var.staff,report.data.site))continue}
  visible.push(e)
 }
 return c.json(visible)
})
app.post('/api/staff/retention/hold',async c=>{
 const s=c.var.staff;need(s,'retention')
 const b=z.object({id:z.string().regex(/^[a-f0-9-]{1,40}$/i),kind:expiryKind,hold:z.boolean()}).parse(await c.req.json())
 if(!exportAllowed(s,b.kind))throw new Fault('Permission required',403)
 await c.var.db.transaction(async tx=>{
  if(b.kind==='check'||b.kind==='gps'){const report=await row(tx,b.id,'check');if(!siteAccess(s,report.data.site))throw new Fault('Site access required',403)}
  if(b.kind==='movement')await tx.execute(sql`update inventory.movements set hold=${b.hold} where id=${uuid.parse(b.id)}`)
  else if(b.kind==='audit')await tx.execute(sql`update inventory.audit set hold=${b.hold} where id::text=${b.id}`)
  else await tx.execute(sql`update inventory.records set hold=${b.hold} where id=${uuid.parse(b.id)} and kind=${b.kind==='gps'?'check':b.kind}`)
  await audit(tx,s,b.hold?'retention.hold':'retention.release',b.kind==='audit'?null:b.id,{kind:b.kind,id:b.id})
 })
 return c.json({ok:true})
})
app.post('/api/staff/export',async c=>{
 const s=c.var.staff;need(s,'export')
 const b=z.object({kind:expiryKind,expiryOnly:z.boolean(),id:uuid.optional(),includeGps:z.boolean()}).parse(await c.req.json())
 if(!exportAllowed(s,b.kind))throw new Fault('Permission required',403)
 if(b.expiryOnly)need(s,'retention')
 if(b.includeGps)need(s,'gps')
 type ExportRow={id:string;kind:string;created_at:string;data:Record<string,any>}
 const filter=b.expiryOnly?sql` and exists(select from inventory.expiry e where e.id=r.id::text and e.kind=${b.kind} and e.expires<=now()+interval '30 days')`:sql``
 let data:ExportRow[]
 if(b.kind==='movement')data=await c.var.db.execute<ExportRow>(sql`select r.id,'movement' kind,created_at,to_jsonb(r)-'hold' data from inventory.movements r where true ${filter} order by created_at desc limit 10000`)
 else if(b.kind==='audit')data=await c.var.db.execute<ExportRow>(sql`select r.id::text,'audit' kind,created_at,to_jsonb(r)-'hold' data from inventory.audit r where true ${filter} order by created_at desc limit 10000`)
 else data=await c.var.db.execute<ExportRow>(sql`select id,kind,created_at,data from inventory.records r where r.kind=${b.kind==='gps'?'check':b.kind} ${b.id?sql`and r.id=${b.id}`:sql``} ${filter} order by created_at desc limit 10000`)
 if(b.kind==='check'||b.kind==='gps')data=data.filter(r=>siteAccess(s,r.data.site)).flatMap(r=>{
  const {gps,...report}=r.data
  if(b.kind==='gps')return gps?[{...r,kind:'gps',data:{site:report.site,checked:report.checked,gps}}]:[]
  return [{...r,data:b.includeGps?{...report,gps}:report}]
 })
 await audit(c.var.db,s,'export.'+b.kind,b.id??null,{expiryOnly:b.expiryOnly,includeGps:b.includeGps,record:b.id??null,rows:data.length})
 return c.json({filename:'guardium-'+b.kind+'.csv',csv:toCsv(data),records:b.id?data:undefined})
})
app.post('/api/staff/import/employees',async c=>{
 const s=c.var.staff;need(s,'import','admin')
 const b=z.object({batch:z.string().regex(/^[a-f0-9]{64}$/),entries:z.array(z.object({row:z.number().int().positive(),name:short,phone:blank,section:short})).min(1).max(250)}).parse(await c.req.json())
 const count=await c.var.db.transaction(async tx=>{
  await tx.execute(sql`select pg_advisory_xact_lock(522)`)
  let count=0
  for(const e of b.entries){
   const claimed=await tx.execute(sql`insert into inventory.import_rows(batch,row_number) values(${b.batch},${e.row}) on conflict do nothing returning row_number`)
   if(!claimed.length)continue
   const existing=await tx.execute(sql`select id from inventory.records where kind='employee' and (lower(data->>'name')=lower(${e.name}) or (${e.phone}<>'' and regexp_replace(data->>'phone','[^0-9]','','g')=regexp_replace(${e.phone},'[^0-9]','','g'))) limit 1`)
   if(existing.length)throw new Fault('Resolve possible employee duplicate on row '+e.row,409)
   const id=await add(tx,'employee',{name:e.name,phone:e.phone,number:'',group:e.section,ended:null})
   await tx.execute(sql`update inventory.import_rows set employee=${id} where batch=${b.batch} and row_number=${e.row}`)
   count++
  }
  await audit(tx,s,'import.employees',null,{rows:count})
  return count
 })
 return c.json({count})
})
async function expire(env:Env){
 if(env.RETENTION_ENABLED!=='true')return
 const databaseUrl=env.HYPERDRIVE?.connectionString||env.DATABASE_URL
 if(!databaseUrl)throw new Error('Retention requires a database connection')
 const client=postgres(databaseUrl,{prepare:false,max:1,fetch_types:false})
 try{
  await drizzle(client).transaction(async tx=>{
   const gpsPurged=await tx.execute(sql`update inventory.records r set data=data-'gps',gps_purged_at=now() from inventory.expiry e where e.kind='gps' and e.expires<=now() and not e.hold and r.id::text=e.id returning r.id`)
   const records=await tx.execute<{kind:string}>(sql`delete from inventory.records r using inventory.expiry e where e.kind in ('check','request') and e.expires<=now() and not e.hold and r.id::text=e.id returning r.kind`)
   const movements=await tx.execute(sql`delete from inventory.movements r using inventory.expiry e where e.kind='movement' and e.expires<=now() and not e.hold and r.id::text=e.id returning r.id`)
   const audits=await tx.execute(sql`delete from inventory.audit r using inventory.expiry e where e.kind='audit' and e.expires<=now() and not e.hold and r.id::text=e.id returning r.id`)
   const employeeMovements=await tx.execute(sql`delete from inventory.movements m using inventory.expiry e where e.kind='employee' and e.expires<=now() and not e.hold and m.employee::text=e.id and not exists(select from inventory.movements held where held.employee=m.employee and held.hold) returning m.id`)
   const employees=await tx.execute(sql`delete from inventory.records r using inventory.expiry e where e.kind='employee' and e.expires<=now() and not e.hold and r.id::text=e.id and not exists(select from inventory.movements m where m.employee=r.id) returning r.id`)
   await audit(tx,null,'retention.run',null,{requests:records.filter(r=>r.kind==='request').length,checks:records.filter(r=>r.kind==='check').length,movements:movements.length+employeeMovements.length,employees:employees.length,audit:audits.length,gpsPurged:gpsPurged.length})
  })
 }finally{await client.end({timeout:1})}
}

app.onError((e,c)=>{
 if(e instanceof Fault)return c.json({error:e.message,...e.extra},e.status)
 if(e instanceof z.ZodError)return c.json({error:e.issues.map(x=>x.path.join('.')+': '+x.message).join('; ')},400)
 if((e as {code?:string}).code==='23505')return c.json({error:'Record already exists'},409)
 const causes=[]
 let error:unknown=e
 for(let depth=0;depth<3&&error instanceof Error;depth++){
  const details=error as Error & {code?:unknown;cause?:unknown}
  const safe=(value:unknown)=>typeof value==='string'&&/^[A-Za-z0-9_]{1,55}$/.test(value)?value:undefined
  causes.push({name:safe(error.name),code:safe(details.code)})
  error=details.cause
 }
 console.error(JSON.stringify({event:'inventory_api_failure',route:c.req.routePath,causes}))
 return c.json({error:'Operation could not be completed'},500)
})
app.notFound(c=>c.json({error:'Endpoint not found'},404))
export {app}
export default {fetch:app.fetch,scheduled:(_event:unknown,env:Env,context:{waitUntil(promise:Promise<unknown>):void})=>context.waitUntil(expire(env))}
