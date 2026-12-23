import {useEffect,useState} from 'react'

// Hash routes such as #/catalogue?stock=low. Only hashes starting with "#/" are routes, so Supabase recovery
// fragments (/recover#access_token=…) are never read or rewritten here. Not used on /request or /recover.
export type Route={section:string;params:URLSearchParams}
export type Params=Record<string,string|undefined|null|false>

export function parseRoute(hash=location.hash):Route{
 if(!hash.startsWith('#/'))return {section:'overview',params:new URLSearchParams()}
 const [path,query='']=hash.slice(2).split('?')
 return {section:path||'overview',params:new URLSearchParams(query)}
}
export function href(section:string,params:Params={}){
 const q=new URLSearchParams()
 for(const [k,v] of Object.entries(params))if(v)q.set(k,v)
 const s=q.toString()
 return '#/'+section+(s?'?'+s:'')
}
export function useRoute(){
 const [route,setRoute]=useState(parseRoute)
 useEffect(()=>{const update=()=>setRoute(parseRoute());addEventListener('hashchange',update);return()=>removeEventListener('hashchange',update)},[])
 return route
}
/** Push a new route (back button returns to the previous view). */
export function navigate(section:string,params:Params={}){location.hash=href(section,params).slice(1)}
/** Update filters or the open detail without adding a history entry. */
export function replaceParams(section:string,params:Params){
 if(parseRoute().section!==section)return // a late update from a screen the user has left must not pull them back
 const next=href(section,params)
 if(next===location.hash)return
 history.replaceState(history.state,'',next)
 dispatchEvent(new HashChangeEvent('hashchange'))
}
