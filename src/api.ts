import { createClient } from '@supabase/supabase-js'
import type { Conflict } from './lib/scan/count'
export type Config={url?:string;key?:string;turnstile?:string}
export type RecordRow={id:string;kind:string;data:Record<string,any>;created_at:string;updated_at:string;closed_at:string|null}
export type Staff={id:string;superadmin:boolean;permissions:string[];sites:string[]}
export type Stock={item:string;location:string;available:number;inspection:number}
/** An API refusal: the server's message, HTTP status and (for sign-in steps) a machine-readable code. */
export class ApiError extends Error {constructor(message:string,readonly status:number,readonly code?:string,readonly owner?:{kind:string;id:string;label:string},readonly conflicts?:Conflict[],readonly received?:Record<string,number>){super(message)}}
export async function request<T>(url:string,body?:unknown,token?:string):Promise<T>{
 const res=await fetch('/api/'+url,{method:body===undefined?'GET':'POST',headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{})},body:body===undefined?undefined:JSON.stringify(body)})
 const value=await res.json()
 if(!res.ok)throw new ApiError(value.error||'Request failed',res.status,value.code,value.owner,value.conflicts,value.received)
 return value
}
export function authClient(config:Config){return config.url&&config.key?createClient(config.url,config.key):null}
export type BrowserAuth=NonNullable<ReturnType<typeof authClient>>
export type Send=<T=unknown>(path:string,body?:unknown)=>Promise<T>