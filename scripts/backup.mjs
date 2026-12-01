// Run from the company backup host with pg_dump and age on PATH.
// Supply DATABASE_BACKUP_URL through its secret manager, never as a CLI argument.
import {spawn} from 'node:child_process'
import {createWriteStream} from 'node:fs'
import {mkdir,readdir,rename,rm,stat} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {pipeline} from 'node:stream/promises'
import {randomUUID} from 'node:crypto'

const {DATABASE_BACKUP_URL,GUARDIUM_BACKUP_DIR,GUARDIUM_AGE_RECIPIENT}=process.env
if(!DATABASE_BACKUP_URL||!GUARDIUM_BACKUP_DIR||!GUARDIUM_AGE_RECIPIENT)throw new Error('Configure backup connection, destination and age recipient.')
const url=new URL(DATABASE_BACKUP_URL)
if(!['postgres:','postgresql:'].includes(url.protocol))throw new Error('Use a PostgreSQL connection URL.')
const dir=resolve(GUARDIUM_BACKUP_DIR)
await mkdir(dir,{recursive:true})
const name='guardium-'+new Date().toISOString().replace(/[:.]/g,'-')+'.dump.age'
const temporary=join(dir,'.'+randomUUID()+'.partial')
const options={PGHOST:url.hostname,PGPORT:url.port||'5432',PGUSER:decodeURIComponent(url.username),PGPASSWORD:decodeURIComponent(url.password),PGDATABASE:decodeURIComponent(url.pathname.slice(1)),PGSSLMODE:url.searchParams.get('sslmode')||'require'}
const pg=spawn('pg_dump',['--format=custom','--no-owner','--schema=inventory'],{env:{...process.env,...options},stdio:['ignore','pipe','inherit'],windowsHide:true})
const age=spawn('age',['--encrypt','--recipient',GUARDIUM_AGE_RECIPIENT],{stdio:['pipe','pipe','inherit'],windowsHide:true})
function completed(child,label){return new Promise((resolve,reject)=>{
 child.once('error',reject)
 child.once('close',code=>code===0?resolve():reject(new Error(label+' exited with code '+code)))
})}
try{
 await Promise.all([completed(pg,'pg_dump'),completed(age,'age'),pipeline(pg.stdout,age.stdin),pipeline(age.stdout,createWriteStream(temporary,{flags:'wx'}))])
 if((await stat(temporary)).size<100)throw new Error('Backup output is unexpectedly small.')
 await rename(temporary,join(dir,name))
 const cutoff=Date.now()-30*86400000
 for(const file of await readdir(dir)){
  if(!/^guardium-\d{4}-\d{2}-\d{2}T[\dZ-]+\.dump\.age$/.test(file))continue
  const path=join(dir,file)
  if((await stat(path)).mtimeMs<cutoff)await rm(path)
 }
 console.log('Encrypted inventory backup saved.')
}catch(error){
 pg.kill()
 age.kill()
 await rm(temporary,{force:true})
 throw error
}
