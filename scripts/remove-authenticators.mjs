// One-off: removes every authenticator-app (MFA) factor from this project's Supabase Auth users.
// Staff now sign in with email and password only. Supabase refuses a password change from a reset link while an account
// still has a verified authenticator, so existing factors must go. Run only AFTER the password-only build is deployed:
// against the older build, staff without a factor are sent to "Set up authenticator".
// Dry run by default (counts only); pass apply:true to delete. Input is JSON on stdin, as remove-authenticators.ps1 sends it.
import {createClient} from '@supabase/supabase-js'
import {readDeploymentSettings} from './deployment-settings.mjs'
const buffers=[]
for await(const chunk of process.stdin)buffers.push(chunk)
async function run(){
 const input=JSON.parse(Buffer.concat(buffers).toString('utf8'))
 const secret=String(input.secret||'').trim(),apply=input.apply===true
 if(!/^sb_secret_[A-Za-z0-9_-]+$/.test(secret))throw new Error('Use this project’s secret API key (sb_secret_…).')
 const {supabaseProjectRef}=await readDeploymentSettings()
 const supabase=createClient(`https://${supabaseProjectRef}.supabase.co`,secret,{auth:{persistSession:false,autoRefreshToken:false}})
 let users=0,withFactors=0,factors=0,removed=0,failed=0
 for(let page=1;;page++){
  const {data,error}=await supabase.auth.admin.listUsers({page,perPage:100})
  if(error)throw new Error('Could not list Supabase Auth users. Check the secret key.')
  for(const user of data.users){
   users++
   const listed=await supabase.auth.admin.mfa.listFactors({userId:user.id})
   if(listed.error){failed++;continue}
   if(listed.data.factors.length)withFactors++
   for(const factor of listed.data.factors){
    factors++
    if(!apply)continue
    const result=await supabase.auth.admin.mfa.deleteFactor({userId:user.id,id:factor.id})
    if(result.error)failed++;else removed++
   }
  }
  if(data.users.length<100)break
 }
 console.log(`Project ${supabaseProjectRef}: ${users} users, ${withFactors} with authenticators, ${factors} factors.`)
 console.log(apply?`Removed ${removed} factors.`:'Dry run: nothing was removed. Run again and choose to apply.')
 if(failed){console.error(`${failed} lookups or deletions failed. Run again to retry.`);process.exitCode=1}
}
try{await run()}catch(error){
 console.error(error instanceof SyntaxError?'Could not read the input.':error.message)
 process.exitCode=1
}
