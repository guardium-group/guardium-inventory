import {execFileSync} from 'node:child_process'
import {createClient} from '@supabase/supabase-js'
import {configureDatabase,runtimeInputs} from './supabase-runtime.mjs'
import {cloudflareAccount,readDeploymentSettings} from './deployment-settings.mjs'
import {readFile,readdir} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {join,extname} from 'node:path'
const worker='guardium-inventory'
const deployment=await readDeploymentSettings()
const account=cloudflareAccount(deployment)
const input=[]
for await(const chunk of process.stdin)input.push(chunk)
let settings
try{settings=runtimeInputs(JSON.parse(Buffer.concat(input).toString('utf8').trim()),deployment.supabaseProjectRef)}
catch(error){console.error(error instanceof SyntaxError?'Could not read the setup prompts. Run configure-supabase.ps1 again.':error.message);process.exit(1)}
const auth=JSON.parse(execFileSync(process.execPath,['node_modules/wrangler/bin/wrangler.js','auth','token','--json'],{encoding:'utf8'}))
if(!auth.token)throw new Error('Wrangler login required')
const base='https://api.cloudflare.com/client/v4'
const accountPath='/accounts/'+account
async function api(path,{method='GET',body,token=auth.token}={}){
 const form=body instanceof FormData
 const r=await fetch(base+path,{method,headers:{authorization:'Bearer '+token,...(!form&&body?{'Content-Type':'application/json'}:{})},body:form?body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(45000)})
 const json=await r.json()
 if(!r.ok||json.success===false)throw new Error(method+' '+path+' failed: HTTP '+r.status+' '+(json.errors||[]).map(e=>e.code).join(','))
 return json.result
}
const zones=await api('/zones?name=guardiumsecurity.com&account.id='+account)
if(!zones.some(z=>z.name==='guardiumsecurity.com'&&z.status==='active'))throw new Error('Expected Cloudflare zone is not active in the chosen account')
const current=await api(accountPath+'/workers/workers/'+worker)
if(current.name!==worker||current.subdomain?.enabled||current.subdomain?.previews_enabled)throw new Error('Expected a private Guardium Inventory Worker')
const deployments=await api(accountPath+'/workers/scripts/'+worker+'/deployments')
if(deployments?.deployments?.length||Array.isArray(deployments)&&deployments.length)throw new Error('Expected no current Worker deployments')
const listed=await api(accountPath+'/workers/workers/'+current.id+'/versions')
const recent=(Array.isArray(listed)?listed:listed?.items||[])[0]
if(recent){
 const latest=await api(accountPath+'/workers/workers/'+current.id+'/versions/'+recent.id)
 if(latest.bindings?.some(x=>x.name==='DATABASE_URL'))throw new Error('The latest Worker already has database bindings. No credentials were changed.')
}
const projectUrl=`https://${deployment.supabaseProjectRef}.supabase.co`
const publicAuth=createClient(projectUrl,settings.publishable,{auth:{persistSession:false,autoRefreshToken:false}})
const serviceAuth=createClient(projectUrl,settings.secret,{auth:{persistSession:false,autoRefreshToken:false}})
const {error:publicError}=await publicAuth.auth.getSession()
const authSettings=await fetch(projectUrl+'/auth/v1/settings',{headers:{apikey:settings.publishable},signal:AbortSignal.timeout(12000)})
const adminProbe=await serviceAuth.auth.admin.listUsers({page:1,perPage:1})
if(publicError||!authSettings.ok||adminProbe.error)throw new Error('Supabase rejected one of the API keys for this project.')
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
const host='staff.guardiumsecurity.com'
const widgets=accountPath+'/challenges/widgets'
const exact=(await api(widgets+'?per_page=100')).filter(widget=>widget.domains?.includes(host))
if(exact.length!==1||exact.some(widget=>widget.mode!=='managed'||widget.domains.length!==1))throw new Error('Expected the existing Managed widget for this hostname. No changes made.')
const widget=await api(widgets+'/'+exact[0].sitekey)
if(!widget.sitekey||!widget.secret)throw new Error('Turnstile credentials are unavailable')
console.log('Verified the existing Managed Turnstile widget.')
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
const databaseUrl=await configureDatabase(settings)
console.log('Verified Supabase schema, first superadmin and restricted database login.')
const version=await api(accountPath+'/workers/workers/'+created.id+'/versions',{method:'POST',body:{
 main_module:'index.js',compatibility_date:cfg.compatibility_date,compatibility_flags:cfg.compatibility_flags,modules,
 bindings:[...cfg.ratelimits.map(binding=>({...binding,type:'ratelimit'})),{name:'SUPABASE_URL',type:'plain_text',text:projectUrl},{name:'TURNSTILE_SITE_KEY',type:'plain_text',text:widget.sitekey},{name:'TURNSTILE_SECRET',type:'secret_text',text:widget.secret},{name:'SUPABASE_PUBLISHABLE_KEY',type:'plain_text',text:settings.publishable},{name:'SUPABASE_SECRET_KEY',type:'secret_text',text:settings.secret},{name:'DATABASE_URL',type:'secret_text',text:databaseUrl}],
 assets:{jwt:completion,config:{not_found_handling:'single-page-application',run_worker_first:['/api/*']}}
}})
const verifiedVersion=await api(accountPath+'/workers/workers/'+created.id+'/versions/'+version.id)
for(const key of ['TURNSTILE_SITE_KEY','TURNSTILE_SECRET','SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY','SUPABASE_SECRET_KEY','DATABASE_URL'])if(!verifiedVersion.bindings.some(binding=>binding.name===key))throw new Error('Missing binding '+key)
const verifiedWorker=await api(accountPath+'/workers/workers/'+created.id)
if(verifiedWorker.subdomain?.enabled||verifiedWorker.subdomain?.previews_enabled||version.urls?.length)throw new Error('Unexpected public URL in the resulting Worker version')
console.log(JSON.stringify({worker:worker,assets:Object.keys(manifest).length,modules:modules.length,version:version.id,urls:version.urls||[]}))
