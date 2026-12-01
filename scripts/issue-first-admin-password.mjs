import {randomBytes} from 'node:crypto'
import {createClient} from '@supabase/supabase-js'
import {readDeploymentSettings} from './deployment-settings.mjs'
const buffers=[]
for await(const chunk of process.stdin)buffers.push(chunk)
async function run(){
 const input=JSON.parse(Buffer.concat(buffers).toString('utf8'))
 const userId=String(input.userId||'').trim(),email=String(input.email||'').trim().toLowerCase(),secret=String(input.secret||'').trim()
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(userId)||!/^sb_secret_[A-Za-z0-9_-]+$/.test(secret)||!email.includes('@'))throw new Error('Use the existing Supabase Auth user UUID, work email and project secret key.')
 const {supabaseProjectRef}=await readDeploymentSettings()
 const supabase=createClient(`https://${supabaseProjectRef}.supabase.co`,secret,{auth:{persistSession:false,autoRefreshToken:false}})
 const {data,error}=await supabase.auth.admin.getUserById(userId)
 if(error||!data.user?.email_confirmed_at||data.user.email?.toLowerCase()!==email)throw new Error('The confirmed Supabase Auth user could not be matched. Check the UUID and email.')
 const prior=data.user.app_metadata.guardium_temporary_password_until
 if(data.user.last_sign_in_at&&prior==null)throw new Error('This account has signed in before. Use normal password recovery to avoid overwriting an active staff credential.')
 if(typeof prior==='string'&&Date.parse(prior)>Date.now())throw new Error('An unexpired temporary password already exists. Use the password already issued.')
 const password='G9!'+randomBytes(18).toString('base64url')
 const expiry=new Date(Date.now()+86400000).toISOString()
 const updated=await supabase.auth.admin.updateUserById(userId,{password,app_metadata:{...data.user.app_metadata,guardium_temporary_password_until:expiry}})
 if(updated.error)throw new Error('Supabase could not set the temporary password. Confirm the secret key and project settings.')
 console.log('Temporary password (shown once): '+password)
 console.log('Expires: '+expiry)
}
try{await run()}catch(error){
 const safe=error instanceof SyntaxError?'Could not read the setup input.':error.message
 console.error(safe)
 process.exitCode=1
}
