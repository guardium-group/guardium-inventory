// Production applies new migrations on top of the existing schema, so check that path directly:
// the original six migrations in order, then each later migration, on a fresh Postgres (PGlite).
import {expect,test} from 'vitest'
import {readFile,readdir} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'

test('new migrations apply cleanly on top of the existing schema and keep the retention view locked down',async()=>{
 const db=new PGlite()
 try{
  await db.exec('create role anon; create role authenticated;')
  const dir=new URL('../supabase/migrations/',import.meta.url)
  const files=(await readdir(dir)).filter(f=>f.endsWith('.sql')).sort()
  expect(files.slice(0,6)).toEqual(['202611300001_inventory.sql','202611300002_restricted_runtime.sql','202611300003_retention_view.sql','202611300004_notifications.sql','202611300005_auth_recovery.sql','202611300006_inventory_rls.sql'])
  for(const file of files.slice(0,6))await db.exec(await readFile(new URL(file,dir),'utf8'))
  // Existing data: an open request from more than a year ago that the old view never scheduled for deletion.
  await db.exec(`insert into inventory.records(kind,data,created_at) values('request','{"name":"Old pending","status":"pending","lines":[],"issued":{}}','2025-01-10T12:00:00Z')`)
  expect((await db.query(`select count(*)::int n from inventory.expiry where kind='request' and expires is not null`)).rows).toEqual([{n:0}])
  for(const file of files.slice(6))await db.exec(await readFile(new URL(file,dir),'utf8'))
  expect((await db.query<{expires:Date}>(`select expires from inventory.expiry where kind='request'`)).rows.map(r=>new Date(r.expires).toISOString())).toEqual(['2026-01-10T12:00:00.000Z'])
  const [view]=(await db.query<{reloptions:string[]}>(`select reloptions from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='inventory' and c.relname='expiry'`)).rows
  expect(view.reloptions).toContain('security_invoker=true')
  await db.exec('set role guardium_worker')
  await expect(db.query('select count(*) from inventory.expiry')).resolves.toBeTruthy()
  for(const role of ['anon','authenticated']){
   await db.exec('reset role; set role '+role)
   await expect(db.query('select * from inventory.expiry')).rejects.toThrow(/permission denied/)
  }
 }finally{await db.close()}
},20000)
