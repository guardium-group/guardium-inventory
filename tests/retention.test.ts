// The scheduled retention job against its own PGlite database: the shared API-test database holds an employee
// who left in 2020 that a retention run would delete.
import {afterAll,beforeAll,describe,expect,test} from 'vitest'
import {readFile} from 'node:fs/promises'
import {PGlite} from '@electric-sql/pglite'
import {PGLiteSocketServer} from '@electric-sql/pglite-socket'
import worker from '../src/worker'

let db:PGlite,server:PGLiteSocketServer,env:Record<string,unknown>
const q=async<T=any>(text:string,params:unknown[]=[])=>(await db.query<T>(text,params)).rows
const run=async(extra:Record<string,unknown>={})=>{
 let pending:Promise<unknown>|undefined
 worker.scheduled(undefined,{...env,...extra} as never,{waitUntil:p=>{pending=p}})
 await pending
}
const runs=()=>q<{actor:string|null;record:string|null;details:any}>(`select actor,record,details from inventory.audit where action='retention.run'`)

beforeAll(async()=>{
 db=new PGlite()
 await db.exec('create role anon; create role authenticated;')
 await db.exec(await readFile(new URL('../supabase/initial-setup.sql',import.meta.url),'utf8'))
 server=new PGLiteSocketServer({db,port:0,host:'127.0.0.1',maxConnections:1})
 await server.start()
 env={SUPABASE_URL:'https://test-project.supabase.co',SUPABASE_PUBLISHABLE_KEY:'publishable',SUPABASE_SECRET_KEY:'secret',DATABASE_URL:`postgres://postgres:postgres@${server.getServerConn()}/postgres`,TURNSTILE_SITE_KEY:'site',TURNSTILE_SECRET:'turnstile-secret'}
},30000)
afterAll(async()=>{await server?.stop();await db?.close()})

describe('retention job',()=>{
 test('retention off: nothing is deleted and nothing is logged',async()=>{
  await q(`insert into inventory.audit(actor,action,created_at) values(null,'old.entry',now()-interval '2 years')`)
  await run()
  expect(Number((await q(`select count(*) n from inventory.audit where action='old.entry'`))[0].n)).toBe(1)
  expect(await runs()).toHaveLength(0)
  await q(`delete from inventory.audit`)
 })
 test('retention on: expired unheld audit rows go, held and recent ones stay, and the run is logged',async()=>{
  await q(`insert into inventory.audit(actor,action,created_at,hold) values(null,'old.unheld',now()-interval '2 years',false),(null,'old.held',now()-interval '2 years',true),(null,'recent',now(),false)`)
  await run({RETENTION_ENABLED:'true'})
  const left=(await q<{action:string}>(`select action from inventory.audit where action in ('old.unheld','old.held','recent')`)).map(r=>r.action).sort()
  expect(left).toEqual(['old.held','recent'])
  const logged=await runs()
  expect(logged).toHaveLength(1)
  expect(logged[0].actor).toBeNull()
  expect(logged[0].record).toBeNull()
  expect(logged[0].details).toMatchObject({audit:1})
  for(const k of ['requests','checks','movements','employees','audit','gpsPurged'])expect(typeof logged[0].details[k]).toBe('number')
 })
 test('closed requests and long-departed employees are deleted and counted',async()=>{
  await q(`delete from inventory.audit where action='retention.run'`)
  const [req]=await q<{id:string}>(`insert into inventory.records(kind,data,closed_at) values('request','{"status":"declined"}',now()-interval '2 years') returning id`)
  const [emp]=await q<{id:string}>(`insert into inventory.records(kind,data) values('employee','{"name":"Gone Long","ended":"2020-01-31"}') returning id`)
  await run({RETENTION_ENABLED:'true'})
  expect(await q('select id from inventory.records where id in ($1,$2)',[req.id,emp.id])).toHaveLength(0)
  const logged=await runs()
  expect(logged).toHaveLength(1)
  expect(logged[0].details).toMatchObject({requests:1,employees:1})
 })
})
