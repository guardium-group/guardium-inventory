import test from 'node:test'
import assert from 'node:assert/strict'
import {runtimeInputs,runtimeConnection} from '../supabase-runtime.mjs'
const project='syntheticprojectref01'
const template=`postgresql://postgres.${project}:[YOUR-DATABASE-PASSWORD]@aws-0-ca-central-1.pooler.supabase.com:5432/postgres`
const sample={owner:template,password:'Example#@:/?% space é',admin:' Admin@Example.test ',publishable:'sb_publishable_sample',secret:'sb_secret_sample'}
test('combines the session template and raw password without corrupting reserved characters',()=>{
 const {owner,admin}=runtimeInputs({...sample,owner:'  "'+template+'"  '},project)
 assert.equal(decodeURIComponent(owner.password),sample.password)
 assert.equal(owner.searchParams.get('sslmode'),'require')
 assert.equal(admin,'admin@example.test')
})
test('rejects wrong projects, transaction mode and blank passwords without echoing credentials',()=>{
 for(const input of [{...sample,owner:template.replace(project,'incorrect')},{...sample,owner:template.replace('5432','6543')},{...sample,password:''}]){
  assert.throws(()=>runtimeInputs(input,project),error=>!error.message.includes(sample.password)&&/Session pooler|database password/.test(error.message))
 }
})

test('the Hyperdrive origin uses the direct database and restricted role',()=>{
 const {owner}=runtimeInputs(sample,project)
 const direct=runtimeConnection(owner,'new-password','hyperdrive')
 assert.equal(direct.hostname,`db.${project}.supabase.co`)
 assert.equal(direct.username,'guardium_worker')
 assert.equal(direct.port,'5432')
 assert.equal(direct.searchParams.get('sslmode'),'require')
 const pooled=runtimeConnection(owner,'new-password','session-pooler')
 assert.equal(pooled.hostname,owner.hostname)
 assert.equal(pooled.username,`guardium_worker.${project}`)
})
