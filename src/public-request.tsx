import {useEffect,useRef,useState,type FormEvent} from 'react'
import {request,type Config} from './api'
import {requestSignature} from './domain'
import {Button,Card,Field,Input} from './ui'
type Item={id:string;name:string;size:string}
type Turnstile={render(el:HTMLElement,settings:Record<string,unknown>):string;reset(id:string):void;remove(id:string):void}
export function PublicRequest({config}:{config?:Config}){
 const [items,setItems]=useState<Item[]>([]),[lines,setLines]=useState([{item:'',quantity:1}]),[token,setToken]=useState(''),[message,setMessage]=useState(''),[done,setDone]=useState(false),[busy,setBusy]=useState(false)
 const widget=useRef<HTMLDivElement>(null),id=useRef(''),sitekey=config?.turnstile
 const turnstile=()=> (window as unknown as {turnstile?:Turnstile}).turnstile
 useEffect(()=>{void request<Item[]>('public/catalogue').then(setItems).catch(e=>setMessage(e.message))},[])
 useEffect(()=>{if(!sitekey)return;const mount=()=>{if(widget.current&&!id.current)id.current=turnstile()?.render(widget.current,{sitekey,callback:setToken,'expired-callback':()=>setToken('')})||''};if(turnstile())mount();else{const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.onload=mount;document.head.append(script)}return()=>{if(id.current)turnstile()?.remove(id.current);id.current=''}},[sitekey])
 async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const form=new FormData(e.currentTarget);setBusy(true);try{await request('public/requests',{name:form.get('name'),phone:form.get('phone'),signature:form.get('signature'),lines,token});setDone(true)}catch(err){setMessage((err as Error).message);if(id.current)turnstile()?.reset(id.current);setToken('')}finally{setBusy(false)}}
 return <div className="narrow"><Card><h1>Request a uniform</h1>{done?<p className="note" role="status">Request received. Guardium staff will review it.</p>:<form onSubmit={submit}>
 <p>Guardium uses these details to identify you, review the request and contact you about fulfilment. For access or correction, contact Guardium’s designated privacy contact through the office.</p>
 <Field label="Full name"><Input name="name" required maxLength={250}/></Field><Field label="Phone"><Input name="phone" type="tel" required maxLength={25}/></Field>
 {lines.map((l,i)=><div key={i} className="grid2"><Field label="Uniform and size"><select required value={l.item} onChange={e=>setLines(lines.map((x,n)=>n===i?{...x,item:e.target.value}:x))}><option value="">Select</option>{items.map(x=><option key={x.id} value={x.id}>{x.name} · {x.size}</option>)}</select></Field><Field label="Quantity"><Input type="number" min="1" required value={l.quantity} onChange={e=>setLines(lines.map((x,n)=>i===n?{...x,quantity:Number(e.target.value)}:x))}/></Field></div>)}
 <Button type="button" className="secondary" disabled={lines.length>=25} onClick={()=>setLines([...lines,{item:'',quantity:1}])}>Add item</Button>{lines.length>1&&<Button type="button" className="secondary" onClick={()=>setLines(lines.slice(0,-1))}>Remove last item</Button>}
 <p>{requestSignature}</p><Field label="Type your name to sign"><Input name="signature" required maxLength={250}/></Field><div ref={widget}/><Button disabled={!token||busy}>Submit request</Button></form>}
 {message&&!done&&<p className="error" role="alert">{message}</p>}</Card></div>
}
