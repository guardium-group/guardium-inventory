import {readFile} from 'node:fs/promises'

export async function readDeploymentSettings() {
 const file=new URL('../guardium-deployment.local.json',import.meta.url)
 const contents=await readFile(file,'utf8').catch(error=>{
  if(error.code==='ENOENT')throw new Error('Create guardium-deployment.local.json as described in SETUP.md before running production setup.')
  throw error
 })
 const settings=JSON.parse(contents.replace(/^\uFEFF/,''))
 if(!/^[a-z0-9]+$/.test(settings.supabaseProjectRef??''))throw new Error('Set a valid supabaseProjectRef in guardium-deployment.local.json.')
 return settings
}

export function cloudflareAccount(settings) {
 const account=settings.cloudflareAccountId
 if(!/^[a-f0-9]{32}$/.test(account??''))throw new Error('Set a valid cloudflareAccountId in guardium-deployment.local.json.')
 return account
}
