import postgres from 'postgres'
import {randomBytes,createHmac,createHash,pbkdf2Sync} from 'node:crypto'
export function supabaseOwner(values,project) {
 const template=String(values.owner??'').trim().replace(/^(['"])(.*)\1$/,'$2')
 const pattern=/^postgres(?:ql)?:\/\/postgres\.([a-z0-9]+):\[(?:YOUR-DATABASE-PASSWORD|YOUR-PASSWORD)\]@([a-z0-9-]+\.pooler\.supabase\.com):5432\/postgres(?:\?[^#\s]*)?$/i
 const match=template.match(pattern)
 if(!match||match[1]!==project)throw new Error('Copy the Session pooler URI for this project from Supabase Connect. Leave the password placeholder unchanged.')
 if(typeof values.password!=='string'||!values.password.length)throw new Error('Enter your actual Supabase database password at the separate password prompt.')
 const owner=new URL('postgresql://postgres.'+project+'@'+match[2]+':5432/postgres')
 owner.password=encodeURIComponent(values.password)
 owner.searchParams.set('sslmode','require')
 return owner
}
export function runtimeInputs(values,project) {
 const owner=supabaseOwner(values,project)
 const publishable=String(values.publishable??'').trim()
 const secret=String(values.secret??'').trim()
 const admin=String(values.admin??'').trim().toLowerCase()
 if(!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishable)||!/^sb_secret_[A-Za-z0-9_-]+$/.test(secret))throw new Error('Provide the publishable and secret API keys from this project.')
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(admin))throw new Error('Enter the first administrator’s work email.')
 return {owner,admin,publishable,secret}
}
export function scramVerifier(password,salt=randomBytes(16)){
 const iterations=4096
 const salted=pbkdf2Sync(password,salt,iterations,32,'sha256')
 const hmac=(message)=>createHmac('sha256',salted).update(message).digest()
 const stored=createHash('sha256').update(hmac('Client Key')).digest('base64')
 return 'SCRAM-SHA-256$'+iterations+':'+salt.toString('base64')+'$'+stored+':'+hmac('Server Key').toString('base64')
}
export function runtimeConnection(owner,password,target){
 const uri=new URL(owner.href)
 const project=owner.username.slice('postgres.'.length)
 uri.password=password
 if(target==='hyperdrive'){
  uri.hostname='db.'+project+'.supabase.co'
  uri.username='guardium_worker'
 }else if(target==='session-pooler'){
  uri.username='guardium_worker.'+project
 }else throw new Error('Unsupported runtime database target.')
 return uri
}
export async function configureDatabase({owner,admin,target='session-pooler'}){
 const client=postgres(owner.href,{prepare:false,max:1,connect_timeout:12,fetch_types:false})
 const password=randomBytes(32).toString('base64url')
 const runtime=runtimeConnection(owner,password,target)
 const check=target==='session-pooler'?postgres(runtime.href,{prepare:false,max:1,connect_timeout:12,fetch_types:false}):null
 let stage='verify the existing schema and Auth user'
 try{
  await client.begin(async sql=>{
   const [settings]=await sql`select count(*)::int as tables from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='inventory' and c.relkind='r' and c.relrowsecurity`
   if(settings.tables!==8)throw new Error('Expected eight RLS-enabled inventory tables.')
   const [user]=admin?await sql`select id,email from auth.users where lower(email)=${admin} and email_confirmed_at is not null and deleted_at is null`:await sql`select u.id,u.email from auth.users u join inventory.staff s on s.id=u.id where s.superadmin and s.active and u.email_confirmed_at is not null and u.deleted_at is null`
   if(!user)throw new Error('Create and confirm the first administrator in Supabase Authentication → Users.')
   const [existing]=await sql`select id,active from inventory.staff where superadmin`
   if(existing&&(existing.id!==user.id||!existing.active))throw new Error('A different or disabled superadmin already exists.')
   const [staff]=await sql`select superadmin from inventory.staff where id=${user.id}`
   if(staff&&!staff.superadmin)throw new Error('That user is already registered as staff. Review the existing account before promoting it.')
   stage='configure the restricted role and first administrator'
   await sql.unsafe("alter role guardium_worker password '"+scramVerifier(password)+"'")
   await sql`insert into inventory.staff(id,email,active,superadmin) values(${user.id},${user.email},true,true) on conflict(id) do nothing`
  })
  // Hyperdrive validates its direct origin during create or update. Checking the
  // same freshly rotated login through Supavisor can use a stale verifier.
  if(!check)return runtime.href
  stage='verify the restricted database login'
  const [identity]=await check`select current_user as role, (select count(*)::int from inventory.records where kind='item' and data->>'category'='uniform') as uniform_skus`
  if(identity.role!=='guardium_worker'||identity.uniform_skus<30)throw new Error('Unexpected runtime database identity or seed count.')
  return runtime.href
 }catch(error){
  const approved=['Expected eight RLS-enabled inventory tables.','Create and confirm the first administrator in Supabase Authentication → Users.','A different or disabled superadmin already exists.','That user is already registered as staff. Review the existing account before promoting it.','Unexpected runtime database identity or seed count.']
  if(approved.includes(error.message))throw error
  throw new Error('Could not '+stage+' ('+(error.code||error.name)+'). No credentials were printed.')
 }finally{await Promise.allSettled([check?.end({timeout:1}),client.end({timeout:1})])}
}
