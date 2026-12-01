import {expect,test} from 'vitest'
import worker from '../src/worker'
test('the Worker config exposes browser values and never returns secrets',async()=>{
 const res=await worker.fetch(new Request('https://staff.guardiumsecurity.com/api/config'),{SUPABASE_URL:'https://example.supabase.co',SUPABASE_PUBLISHABLE_KEY:'publishable',SUPABASE_SECRET_KEY:'private',DATABASE_URL:'private',TURNSTILE_SITE_KEY:'public',TURNSTILE_SECRET:'private'})
 expect(await res.json()).toEqual({url:'https://example.supabase.co',key:'publishable',turnstile:'public'})
 expect(res.headers.get('cache-control')).toBe('no-store')
})
test('a missing database connection returns a controlled 503',async()=>{
 const res=await worker.fetch(new Request('https://staff.guardiumsecurity.com/api/public/catalogue'),{} as never)
 expect(res.status).toBe(503)
})
