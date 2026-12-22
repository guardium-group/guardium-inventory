import { expect, test } from 'vitest'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

test('the dashboard setup protects all tables and allows the restricted Worker to operate', async () => {
 const db=new PGlite()
 try {
  await db.exec('create role anon; create role authenticated;')
  const setup=await readFile(new URL('../supabase/initial-setup.sql',import.meta.url),'utf8')
  const result=await db.exec(setup)
  expect(result.at(-1)?.rows[0]).toMatchObject({uniform_skus:30,staff_accounts:0,rls_tables:8})
  await db.exec('set role guardium_worker')
  await db.query('insert into inventory.records(kind,data) values ($1,$2)', ['manufacturer', JSON.stringify({name:'Synthetic'})])
  await db.query('select * from inventory.expiry')
  await expect(db.exec("insert into inventory.stock select i.id,l.id,-1,0 from inventory.records i, inventory.records l where i.kind='item' and l.kind='location' limit 1")).rejects.toThrow(/constraint/)
  for(const role of ['anon','authenticated']){
   await db.exec('reset role; set role '+role)
   await expect(db.query('select * from inventory.records')).rejects.toThrow(/permission denied/)
   await expect(db.query('select * from inventory.expiry')).rejects.toThrow(/permission denied/)
  }
 }finally{await db.close()}
},20000)

test('staff names are optional and 1–80 characters; audit entries carry details', async () => {
 const db=new PGlite()
 try {
  await db.exec('create role anon; create role authenticated;')
  await db.exec(await readFile(new URL('../supabase/initial-setup.sql',import.meta.url),'utf8'))
  const id=(n:number)=>`00000000-0000-4000-8000-00000000000${n}`
  await db.query('insert into inventory.staff(id,email) values($1,$2)',[id(1),'a@example.test'])
  await db.query('insert into inventory.staff(id,email,name) values($1,$2,$3)',[id(2),'b@example.test','K. Osei'])
  await expect(db.query('insert into inventory.staff(id,email,name) values($1,$2,$3)',[id(3),'c@example.test',''])).rejects.toThrow()
  await expect(db.query('insert into inventory.staff(id,email,name) values($1,$2,$3)',[id(4),'d@example.test','x'.repeat(81)])).rejects.toThrow()
  await db.query(`insert into inventory.audit(actor,action,details) values(null,'retention.run','{"audit":1}')`)
  expect((await db.query('select details from inventory.audit')).rows).toEqual([{details:{audit:1}}])
 } finally { await db.close() }
},20000)
