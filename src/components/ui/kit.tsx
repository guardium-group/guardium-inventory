import {useEffect,useRef,type ReactNode} from 'react'
import {cn} from '../../ui'
import {Icon,type IconName} from '../icons'

export function PageHeader({title,description,actions,eyebrow}:{title:string;description?:ReactNode;actions?:ReactNode;eyebrow?:ReactNode}){
 return <div className="mb-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
  <div className="min-w-0">
   {eyebrow}
   <h1 className="font-display text-[24px] font-extrabold leading-tight tracking-[-0.03em] sm:text-[26px]">{title}</h1>
   {description&&<p className="mt-0.5 text-[14px] text-muted">{description}</p>}
  </div>
  {actions&&<div className="flex flex-wrap items-center gap-2">{actions}</div>}
 </div>
}

export function Panel({title,count,actions,children,className,id}:{title?:ReactNode;count?:number;actions?:ReactNode;children:ReactNode;className?:string;id?:string}){
 return <section aria-labelledby={id} className={cn('overflow-hidden rounded-xl border border-line bg-white',className)}>
  {title!==undefined&&<div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
   <h2 id={id} className="flex items-center gap-2 font-display text-[15px] font-bold tracking-[-0.01em]">{title}{count!==undefined&&<Count value={count}/>}</h2>
   {actions}
  </div>}
  {children}
 </section>
}
export const Count=({value,className}:{value:number;className?:string})=><span className={cn('inline-flex h-5 min-w-5 items-center justify-center rounded-full border border-line bg-white px-1.5 text-[11px] font-bold num text-ink',className)}>{value}</span>

export function EmptyState({icon='check',title,children,action}:{icon?:IconName;title:string;children?:ReactNode;action?:ReactNode}){
 return <div className="flex flex-col items-center px-6 py-10 text-center">
  <span className="inline-flex size-11 items-center justify-center rounded-full bg-paper text-ink"><Icon name={icon} className="size-5"/></span>
  <p className="mt-3 font-display text-[15px] font-bold">{title}</p>
  {children&&<p className="mt-1 max-w-[46ch] text-[13.5px] text-muted">{children}</p>}
  {action&&<div className="mt-4">{action}</div>}
 </div>
}

export function SkeletonRows({rows=5}:{rows?:number}){
 return <div aria-hidden="true" className="divide-y divide-line">{Array.from({length:rows},(_,i)=><div key={i} className="flex items-center gap-3 px-4 py-3"><span className="size-7 animate-pulse rounded-full bg-stone-200"/><span className="h-3 w-40 animate-pulse rounded bg-stone-200"/><span className="ml-auto h-3 w-12 animate-pulse rounded bg-stone-200"/><span className="h-5 w-20 animate-pulse rounded-full bg-stone-200"/></div>)}</div>
}

const alertTones={error:['bg-red-50 ring-red-200 text-red-950','alert'],warning:['bg-amber-50 ring-amber-200 text-amber-950','alert'],info:['bg-blue-50 ring-blue-200 text-blue-950','info'],success:['bg-emerald-50 ring-emerald-200 text-emerald-950','check'],offline:['bg-amber-50 ring-amber-200 text-amber-950','wifioff'],neutral:['bg-paper ring-line text-ink','info']} as const
export function Alert({tone='info',title,children,action,className,live}:{tone?:keyof typeof alertTones;title?:ReactNode;children?:ReactNode;action?:ReactNode;className?:string;live?:boolean}){
 const [c,icon]=alertTones[tone]
 return <div role={live?(tone==='error'?'alert':'status'):undefined} className={cn('flex items-start gap-2.5 rounded-lg px-3 py-2.5 text-[13.5px] ring-1 ring-inset',c,className)}>
  <Icon name={icon} className="mt-0.5 size-4"/>
  <div className="min-w-0 flex-1">{title&&<p className="font-bold">{title}</p>}{children&&<div>{children}</div>}</div>
  {action}
 </div>
}

export function KeyValue({rows}:{rows:[ReactNode,ReactNode][]}){
 return <dl className="grid grid-cols-[minmax(96px,auto)_1fr] gap-x-4 gap-y-1.5 text-[14px]">{rows.map(([k,v],i)=><div key={i} className="contents"><dt className="text-muted">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>)}</dl>
}

const avatarTones=['bg-stone-200 text-stone-900','bg-slate-200 text-slate-900','bg-amber-100 text-amber-950','bg-zinc-200 text-zinc-900','bg-orange-100 text-orange-950','bg-neutral-200 text-neutral-900']
export function Avatar({name,className='size-8'}:{name:string;className?:string}){
 const initials=name.split(/\s+/).filter(Boolean).map(w=>w[0]).join('').slice(0,2).toUpperCase()
 const tone=avatarTones[[...name].reduce((a,c)=>a+c.charCodeAt(0),0)%avatarTones.length]
 return <span className={cn('inline-flex shrink-0 items-center justify-center rounded-full font-display text-[11px] font-bold',tone,className)} aria-hidden="true">{initials||'?'}</span>
}

export function Stepper({step}:{step:1|2|3}){
 const steps=[['Received',1],[step>2?'Approved':'Approval',2],['Handover',3]] as const
 return <ol className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12.5px] min-[400px]:gap-x-2" aria-label="Request progress">{steps.map(([label,n],i)=>{const done=n<step,current=n===step;return <li key={n} className="flex items-center gap-2" aria-current={current?'step':undefined}>
  {i>0&&<span className="h-px w-2.5 bg-line-strong min-[400px]:w-5" aria-hidden="true"/>}
  <span className={cn('inline-flex items-center gap-1.5',current?'font-bold text-ink':done?'text-ink':'text-muted')}>
   <span className={cn('inline-flex size-5 items-center justify-center rounded-full text-[11px]',done?'bg-ink text-white':current?'border-2 border-ink':'border border-line-strong')}>{done?<Icon name="check" className="size-3"/>:n}</span>{label}<span className="sr-only">{done?' (done)':current?' (current)':''}</span>
  </span></li>})}</ol>
}

/** Filter pills with counts. Each option is a button with aria-pressed. */
export function Segmented<T extends string>({value,onChange,options,label,className}:{value:T;onChange:(v:T)=>void;options:{value:T;label:string;count?:number}[];label:string;className?:string}){
 return <div role="group" aria-label={label} className={cn('inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-full border border-line bg-paper p-0.5 [scrollbar-width:none]',className)}>
  {options.map(o=>{const on=o.value===value;return <button key={o.value} type="button" aria-pressed={on} onClick={()=>onChange(o.value)} className={cn('inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold whitespace-nowrap max-md:min-h-11',on?'bg-white text-ink shadow-[0_1px_2px_rgba(10,12,16,.08)] ring-1 ring-line':'text-muted hover:text-ink')}>{o.label}{o.count!==undefined&&<span className={cn('num text-[11.5px]',on?'text-muted':'')}>{o.count}</span>}</button>})}
 </div>
}

/** Search field; "/" focuses it from anywhere on the page (desktop convenience). */
export function SearchInput({value,onChange,placeholder,label,className,shortcut=false}:{value:string;onChange:(v:string)=>void;placeholder:string;label:string;className?:string;shortcut?:boolean}){
 const ref=useRef<HTMLInputElement>(null)
 useEffect(()=>{if(!shortcut)return;const k=(e:KeyboardEvent)=>{const t=e.target as HTMLElement;if(e.key==='/'&&!['INPUT','TEXTAREA','SELECT'].includes(t.tagName)&&!t.isContentEditable){e.preventDefault();ref.current?.focus()}};addEventListener('keydown',k);return()=>removeEventListener('keydown',k)},[shortcut])
 return <label className={cn('relative block',className)}>
  <span className="sr-only">{label}</span>
  <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted"/>
  <input ref={ref} type="search" value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} className="h-10 w-full rounded-full border border-line-strong bg-white pl-9 pr-9 text-[14px] placeholder:text-muted max-md:h-11"/>
  {shortcut&&!value&&<kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-line px-1 font-mono text-[11px] text-muted md:block">/</kbd>}
 </label>
}

export function FilterSelect({label,value,onChange,options,className}:{label:string;value:string;onChange:(v:string)=>void;options:{value:string;label:string}[];className?:string}){
 return <label className={cn('relative inline-flex min-w-0',className)}>
  <span className="sr-only">{label}</span>
  <select value={value} onChange={e=>onChange(e.target.value)} className="h-10 w-full min-w-0 appearance-none rounded-full border border-line-strong bg-white py-0 pl-3.5 pr-8 text-[13.5px] font-semibold max-md:h-11">{options.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select>
  <Icon name="down" className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-muted"/>
 </label>
}

export function SectionTabs<T extends string>({value,onChange,tabs,label}:{value:T;onChange:(v:T)=>void;tabs:{value:T;label:string;hint?:string}[];label:string}){
 return <div role="tablist" aria-label={label} className="mb-5 flex gap-5 overflow-x-auto border-b border-line [scrollbar-width:none]">
  {tabs.map(t=>{const on=t.value===value;return <button key={t.value} role="tab" type="button" aria-selected={on} onClick={()=>onChange(t.value)} className={cn('-mb-px inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 text-[14px] whitespace-nowrap',on?'border-ink font-bold text-ink':'border-transparent text-muted hover:text-ink')}>{t.label}{t.hint&&<span className="text-[11px] font-normal text-muted">{t.hint}</span>}</button>})}
 </div>
}
