import {supabaseOwner,configureDatabase} from './supabase-runtime.mjs'
import {cloudflareAccount,readDeploymentSettings} from './deployment-settings.mjs'
import {execFileSync} from 'node:child_process'
import {readFile,readdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {join,extname} from 'node:path'
const worker='guardium-inventory'
const deployment=await readDeploymentSettings()
const account=cloudflareAccount(deployment)
const {supabaseProjectRef:projectRef,bootstrapVersionId}=deployment
if(!bootstrapVersionId)throw new Error('Set the expected bootstrapVersionId in guardium-deployment.local.json.')
const input=[]
for await(const chunk of process.stdin)input.push(chunk)
let owner
try{owner=supabaseOwner(JSON.parse(Buffer.concat(input).toString('utf8').trim()),projectRef)}
catch(error){console.error(error instanceof SyntaxError?'Could not read the setup prompts.':error.message);process.exit(1)}
const auth=JSON.parse(execFileSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','auth','token','--json'],{encoding:'utf8'}))
if(!auth.token)throw new Error('Wrangler login required')
const base='https://api.cloudflare.com/client/v4'
const accountPath='/accounts/'+account
async function api(path,{method='GET',body,token=auth.token}={}){
 const form=body instanceof FormData
 const r=await fetch(base+path,{method,headers:{authorization:'Bearer '+token,...(!form&&body?{'Content-Type':'application/json'}:{})},body:form?body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(45000)})
 const json=await r.json()
 if(!r.ok||json.success===false)throw new Error(method+' '+path+' failed: HTTP '+r.status+' '+(json.errors||[]).map(e=>e.code).join(', '))
 return json.result
}
const zones=await api('/zones?name=guardiumsecurity.com&account.id='+account)
if(!zones.some(z=>z.name==='guardiumsecurity.com'&&z.status==='active'))throw new Error('Expected Cloudflare zone is not active in the chosen account')
const current=await api(accountPath+'/workers/workers/'+worker)
if(current.name!==worker||current.subdomain?.enabled||current.subdomain?.previews_enabled)throw new Error('Expected a private Guardium Inventory Worker')
const depPath=accountPath+'/workers/scripts/'+worker+'/deployments'
const deployments=await api(depPath)
const active=(deployments.deployments||deployments)[0]
const baseVersion=active?.versions?.find(x=>x.percentage===100)?.version_id
if(baseVersion!==bootstrapVersionId)throw Error('Unexpected active version; no changes made.')
const currentVersion=await api(accountPath+'/workers/workers/'+current.id+'/versions/'+baseVersion)
if(!['DATABASE_URL','SUPABASE_SECRET_KEY','TURNSTILE_SECRET'].every(name=>currentVersion.bindings.some(x=>x.name===name&&x.type==='secret_text')))throw Error('Required bindings missing from active version.')
const hyperdrivePath=accountPath+'/hyperdrive/configs'
const configs=await api(hyperdrivePath)
const existingConfig=configs.find(item=>item.name==='guardium-inventory-db')
const directHost='db.'+projectRef+'.supabase.co'
if(existingConfig&&(existingConfig.origin?.host!==directHost||existingConfig.origin?.user!=='guardium_worker'))throw Error('Unexpected Hyperdrive configuration. No credentials changed.')
const root='dist/client', bundle='dist/guardium_inventory'
const cfg=JSON.parse(await readFile(join(bundle,'wrangler.bootstrap.json'),'utf8'))
if(cfg.name!==worker||cfg.routes.length||cfg.workers_dev!==false||cfg.preview_urls!==false||cfg.triggers.crons.length)throw new Error('Bootstrap configuration is expected to have no public routing')
const files=await readdir(root,{recursive:true,withFileTypes:true})
const mime={'.js':'text/javascript','.css':'text/css','.html':'text/html','.png':'image/png','.webmanifest':'application/manifest+json'}
const manifest={}, byHash=new Map()
for(const f of files.filter(f=>f.isFile()&&!f.name.startsWith('.'))){
 const relative=join(f.parentPath,f.name).slice(root.length+1).replaceAll('\u005c','/')
 const type=mime[extname(relative)]
 if(!type)throw new Error('Unexpected asset extension: '+extname(relative))
 const content=await readFile(join(f.parentPath,f.name))
 const hash=createHash('sha256').update(content.toString('base64')+extname(relative).slice(1)).digest('hex').slice(0,32)
 manifest['/'+relative]={hash,size:content.length}
 byHash.set(hash,{type,content})
}
if(!manifest['/index.html']||!manifest['/sw.js']||!manifest['/manifest.webmanifest'])throw new Error('Missing required built assets')
const modules=[]
for(const f of await readdir(bundle,{recursive:true,withFileTypes:true})){
 if(!f.isFile()||!f.name.endsWith('.js'))continue
 const absolute=join(f.parentPath,f.name)
 modules.push({name:absolute.slice(bundle.length+1).replaceAll('\u005c','/'),content_type:'application/javascript+module',content_base64:(await readFile(absolute)).toString('base64')})
}
if(!modules.some(x=>x.name==='index.js'))throw new Error('Missing built Worker entry point')
const created=current
const session=await api(accountPath+'/workers/scripts/'+worker+'/assets-upload-session',{method:'POST',body:{manifest}})
let completion=session.buckets?.length?null:session.jwt
for(const bucket of session.buckets||[]){
 const form=new FormData()
 for(const hash of bucket){
  const file=byHash.get(hash)
  if(!file)throw new Error('The asset session asked for an unknown file')
  form.append(hash,new Blob([file.content.toString('base64')],{type:file.type}),hash)
 }
 const response=await api(accountPath+'/workers/assets/upload?base64=true',{method:'POST',body:form,token:session.jwt})
 if(response?.jwt)completion=response.jwt
}
if(!completion)throw new Error('Cloudflare did not complete the asset upload')
const runtime=new URL(await configureDatabase({owner,target:'hyperdrive'}))
const hyperdrive=await api(hyperdrivePath+(existingConfig?'/'+existingConfig.id:''),{
 method:existingConfig?'PUT':'POST',
 body:{name:'guardium-inventory-db',origin:{scheme:'postgresql',host:runtime.hostname,port:Number(runtime.port),database:runtime.pathname.slice(1),user:runtime.username,password:decodeURIComponent(runtime.password)},mtls:{sslmode:'require'},caching:{disabled:true}}
})
if(!hyperdrive.id||hyperdrive.caching?.disabled!==true)throw Error('Could not verify the Hyperdrive database connection settings.')
console.log('Configured Hyperdrive with an encrypted origin connection and query caching disabled.')
const version=await api(accountPath+'/workers/workers/'+created.id+'/versions',{method:'POST',body:{
 main_module:'index.js',compatibility_date:cfg.compatibility_date,compatibility_flags:cfg.compatibility_flags,modules,
 bindings:[...currentVersion.bindings.filter(binding=>binding.name!=='DATABASE_URL').map(({name})=>({name,type:'inherit',version_id:baseVersion})),{name:'HYPERDRIVE',type:'hyperdrive',id:hyperdrive.id}],
 assets:{jwt:completion,config:{not_found_handling:'single-page-application',run_worker_first:['/api/*']}}
}})
const verifiedVersion=await api(accountPath+'/workers/workers/'+created.id+'/versions/'+version.id)
for(const key of ['TURNSTILE_SITE_KEY','TURNSTILE_SECRET','SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY','SUPABASE_SECRET_KEY','HYPERDRIVE'])if(!verifiedVersion.bindings.some(binding=>binding.name===key))throw new Error('Missing binding '+key)
const settings=await api(accountPath+'/workers/workers/'+created.id)
if(settings.subdomain?.enabled||settings.subdomain?.previews_enabled||version.urls?.length)throw new Error('Unexpected public URL in the resulting Worker version')
console.log(JSON.stringify({worker,version:version.id,urls:version.urls||[],hyperdriveReady:true}))
