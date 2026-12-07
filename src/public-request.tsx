import {useEffect,useRef,useState,type FormEvent} from 'react'
import {request,type Config} from './api'
import {requestSignature} from './domain'
import {buttonClass} from './ui'
import {Icon} from './components/icons'
import {Eyebrow,Wordmark} from './components/ui/brand'
import {MarkedTitle,PublicField} from './components/ui/public-layout'
import {Alert} from './components/ui/kit'

type Item={id:string;name:string;size:string}
type Turnstile={render(el:HTMLElement,settings:Record<string,unknown>):string;reset(id:string):void;remove(id:string):void}
// Office line from guardium_security/lib/site.ts.
const office={display:'780-809-7860',href:'tel:+17808097860'}

export function PublicRequest({config}:{config?:Config}){
 const [items,setItems]=useState<Item[]>([]),[lines,setLines]=useState([{item:'',quantity:1}]),[token,setToken]=useState(''),[message,setMessage]=useState(''),[done,setDone]=useState(false),[busy,setBusy]=useState(false)
 const widget=useRef<HTMLDivElement>(null),id=useRef(''),sitekey=config?.turnstile
 const turnstile=()=> (window as unknown as {turnstile?:Turnstile}).turnstile
 useEffect(()=>{document.title='Request a uniform · Guardium Security';void request<Item[]>('public/catalogue').then(setItems).catch(e=>setMessage(e.message))},[])
 useEffect(()=>{if(!sitekey)return;const mount=()=>{if(widget.current&&!id.current)id.current=turnstile()?.render(widget.current,{sitekey,callback:setToken,'expired-callback':()=>setToken('')})||''};if(turnstile())mount();else{const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';script.onload=mount;document.head.append(script)}return()=>{if(id.current)turnstile()?.remove(id.current);id.current=''}},[sitekey])
 async function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const form=new FormData(e.currentTarget);setBusy(true);try{await request('public/requests',{name:form.get('name'),phone:form.get('phone'),signature:form.get('signature'),lines,token});setDone(true)}catch(err){setMessage((err as Error).message);if(id.current)turnstile()?.reset(id.current);setToken('')}finally{setBusy(false)}}
 return <div className="min-h-dvh bg-paper">
  <header className="sticky top-0 z-20 border-b border-line bg-white/95 backdrop-blur">
   <div className="mx-auto flex min-h-16 max-w-7xl items-center gap-4 px-4 sm:px-6 lg:min-h-[76px] lg:px-10">
    <a href="/request" className="inline-flex min-h-11 items-center" aria-label="Guardium Security Services, uniform requests"><Wordmark className="h-8 sm:h-10 lg:h-11"/></a>
    <div className="ml-auto flex items-center gap-3">
     <span className="hidden text-[14px] font-semibold text-muted md:inline">Questions? Call the office</span>
     <a href={office.href} className={buttonClass('outline','md','max-sm:size-11 max-sm:p-0')} aria-label={'Call the office '+office.display}><Icon name="phone"/><span className="max-sm:hidden">{office.display}</span></a>
    </div>
   </div>
  </header>
  <main className="mx-auto grid max-w-7xl gap-8 px-4 py-7 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,560px)] lg:gap-14 lg:px-10 lg:py-12">
   <div className="min-w-0">
    <Eyebrow>Uniform requests</Eyebrow>
    <div className="mt-4"><MarkedTitle text="Request your uniform." size="[--max:28px] sm:[--max:44px] lg:[--max:52px]"/></div>
    <p className="mt-4 max-w-[46ch] text-[16px] leading-relaxed text-muted lg:text-[18px]">No account needed. Guardium staff review every request and contact you when your items are ready to collect.</p>
    <div className="relative mt-7 hidden aspect-[16/9] max-w-[640px] overflow-hidden rounded-2xl lg:block">
     <img src="/brand/request-photo.webp" alt="Guardium Security team in uniform beside a patrol vehicle" className="absolute inset-0 size-full object-cover object-[50%_35%]"/>
     <span className="absolute inset-0 bg-gradient-to-t from-maroon/60 to-transparent" aria-hidden="true"/>
    </div>
   </div>
   <div className="min-w-0 lg:row-span-2">
    <div className="rounded-2xl bg-white p-5 shadow-[0_24px_60px_-28px_rgba(10,12,16,0.35)] ring-1 ring-line sm:p-8">
     {done?<div role="status" className="py-4"><span className="inline-flex size-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-700"><Icon name="check" className="size-6"/></span><h2 className="mt-5 font-display text-[24px] font-bold tracking-[-0.02em]">Request received.</h2><p className="mt-2 text-[16px] leading-relaxed text-muted">Guardium staff will review it and contact you when your items are ready. Questions? Call <a className="font-bold text-ink underline-offset-4 hover:underline" href={office.href}>{office.display}</a>.</p></div>:
     <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2"><PublicField label="Full name" name="name" required maxLength={250} autoComplete="name"/><PublicField label="Phone" name="phone" type="tel" required maxLength={25} autoComplete="tel"/></div>
      <fieldset className="m-0 space-y-3 border-0 p-0"><legend className="sr-only">Uniform items</legend>
       {lines.map((l,i)=><div key={i} className="grid grid-cols-[minmax(0,1fr)_92px] gap-3">
        <div className="min-w-0"><div className="flex items-baseline gap-1"><label htmlFor={'uniform-'+i} className="text-[14px] font-semibold">Uniform and size</label><span className="text-[14px] font-semibold text-guardium" aria-hidden="true">*</span></div><select id={'uniform-'+i} required value={l.item} onChange={e=>setLines(lines.map((x,n)=>n===i?{...x,item:e.target.value}:x))} className="mt-1.5 h-12 text-[16px]"><option value="">Select</option>{items.map(x=><option key={x.id} value={x.id}>{x.name} · {x.size}</option>)}</select></div>
        <PublicField label="Quantity" type="number" min="1" required value={l.quantity} onChange={e=>setLines(lines.map((x,n)=>i===n?{...x,quantity:Number(e.target.value)}:x))}/>
       </div>)}
      </fieldset>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
       <button type="button" className="inline-flex min-h-11 items-center gap-1.5 font-bold underline-offset-[6px] decoration-2 hover:underline disabled:opacity-50" disabled={lines.length>=25} onClick={()=>setLines([...lines,{item:'',quantity:1}])}><Icon name="plus"/>Add item</button>
       {lines.length>1&&<button type="button" className="inline-flex min-h-11 items-center text-[14px] font-semibold text-muted hover:text-ink" onClick={()=>setLines(lines.slice(0,-1))}>Remove last item</button>}
      </div>
      <p className="border-l-2 border-line-strong pl-3 text-[13.5px] leading-relaxed text-muted">{requestSignature}</p>
      <PublicField label="Type your name to sign" name="signature" required maxLength={250} autoComplete="off"/>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"><div ref={widget} className="min-h-[65px]"/><button className={buttonClass('primary','lg','max-sm:w-full')} disabled={!token||busy}>Submit request</button></div>
     </form>}
     {message&&!done&&<Alert tone="error" live className="mt-4">{message}</Alert>}
    </div>
    <p className="mt-4 text-[13px] leading-relaxed text-muted">Guardium uses these details to identify you, review the request and contact you about fulfilment. For access or correction, contact Guardium’s designated privacy contact through the office.</p>
   </div>
  </main>
 </div>
}
