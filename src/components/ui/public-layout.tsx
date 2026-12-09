import {useEffect,useId,useState,type ComponentProps,type ReactNode} from 'react'
import {cn} from '../../ui'
import {Icon} from '../icons'
import {Eyebrow,FitHeading,Mark,Wordmark} from './brand'

/** Splits "Staff sign-in" into lead words + the last word, which gets the red Mark. */
export function MarkedTitle({text,size,id}:{text:string;size:string;id?:string}){
 const i=text.lastIndexOf(' ')
 return <FitHeading text={text} id={id} className={size}>{i>0?<>{text.slice(0,i)} <Mark>{text.slice(i+1)}</Mark></>:<Mark>{text}</Mark>}</FitHeading>
}

/** Staff sign-in, password and MFA steps: wordmark + form on the left, real Guardium photo on the right. */
export function SignInLayout({eyebrow,title,lede,children,footer}:{eyebrow:string;title:string;lede?:ReactNode;children:ReactNode;footer?:ReactNode}){
 return <div className="min-h-dvh bg-white lg:grid lg:grid-cols-2">
  <div className="relative h-[170px] overflow-hidden lg:hidden">
   <img src="/brand/signin-photo.webp" alt="" className="absolute inset-0 size-full object-cover"/>
   <span className="absolute inset-0 bg-gradient-to-t from-maroon to-maroon/10" aria-hidden="true"/>
   <div className="absolute left-4 top-[max(1rem,env(safe-area-inset-top))] rounded-lg bg-white px-2.5 py-1.5"><Wordmark className="h-7"/></div>
  </div>
  <div className="flex flex-col px-5 py-7 sm:px-10 lg:min-h-dvh lg:px-16 lg:py-12 xl:px-24">
   <Wordmark className="hidden h-12 self-start lg:block"/>
   <main className="w-full max-w-[460px] lg:my-auto">
    <Eyebrow>{eyebrow}</Eyebrow>
    <div className="mt-4"><MarkedTitle text={title} size="[--max:30px] sm:[--max:48px]"/></div>
    {lede&&<p className="mt-4 max-w-[40ch] text-[16px] leading-relaxed text-muted lg:text-[17px]">{lede}</p>}
    <div className="mt-7">{children}</div>
    {footer&&<div className="mt-8 border-t border-line pt-5">{footer}</div>}
   </main>
   <p className="mt-10 text-[12.5px] text-muted lg:mt-0">Guardium Security Services · Staff use only</p>
  </div>
  <div className="relative hidden overflow-hidden lg:block">
   <img src="/brand/signin-photo.webp" alt="Guardium Security patrol vehicle" className="absolute inset-0 size-full object-cover"/>
   <span className="absolute inset-0 bg-gradient-to-r from-maroon via-maroon/40 to-transparent" aria-hidden="true"/>
   <span className="absolute inset-0 bg-gradient-to-t from-maroon/70 to-transparent" aria-hidden="true"/>
   <div className="absolute inset-x-12 bottom-12 text-white">
    <Eyebrow className="text-eyebrow-on-dark">Guardium Group</Eyebrow>
    <p className="mt-3 font-display text-[clamp(1.75rem,2.6vw,2.25rem)] font-extrabold leading-[1.04] tracking-[-0.03em]">Equipped, accounted for<br/>and ready for shift.</p>
   </div>
  </div>
 </div>
}

/** Large labelled field used on public pages (48px, like the website quote form). */
export function PublicField({label,required,hint,className,...props}:ComponentProps<'input'>&{label:string;hint?:ReactNode}){
 const id=useId(),hintId=useId()
 // The required marker and hint sit outside the <label>, so the field's accessible name is exactly `label`.
 return <div className={cn('block',className)}>
  <div className="flex items-baseline gap-1"><label htmlFor={id} className="text-[14px] font-semibold">{label}</label>{required&&<span className="text-[14px] font-semibold text-guardium" aria-hidden="true">*</span>}</div>
  <input id={id} required={required} aria-describedby={hint?hintId:undefined} {...props} className="mt-1.5 block h-12 w-full rounded-lg border border-line-strong bg-white px-3.5 text-[16px] placeholder:text-stone-400"/>
  {hint&&<span id={hintId} className="mt-1 block text-[12.5px] text-muted">{hint}</span>}
 </div>
}

/** PublicField for passwords, with an eye button that shows or hides what's typed. Hides again when the field is cleared. */
export function PasswordField({label,required,hint,className,value,...props}:Omit<ComponentProps<'input'>,'type'>&{label:string;hint?:ReactNode}){
 const id=useId(),hintId=useId(),[shown,setShown]=useState(false)
 useEffect(()=>{if(!value)setShown(false)},[value])
 return <div className={cn('block',className)}>
  <div className="flex items-baseline gap-1"><label htmlFor={id} className="text-[14px] font-semibold">{label}</label>{required&&<span className="text-[14px] font-semibold text-guardium" aria-hidden="true">*</span>}</div>
  <div className="relative mt-1.5">
   <input id={id} type={shown?'text':'password'} required={required} value={value} aria-describedby={hint?hintId:undefined} autoCapitalize="none" autoCorrect="off" spellCheck={false} {...props} className="block h-12 w-full rounded-lg border border-line-strong bg-white pl-3.5 pr-12 text-[16px] placeholder:text-stone-400"/>
   {/* A toggle button: the name stays "Show password" and aria-pressed carries the state. Mouse-down keeps focus (and the caret) in the field. */}
   <button type="button" aria-label="Show password" aria-pressed={shown} aria-controls={id} title={shown?'Hide password':'Show password'} onMouseDown={e=>e.preventDefault()} onClick={()=>setShown(v=>!v)} className="absolute inset-y-0 right-0 flex w-12 cursor-pointer items-center justify-center rounded-r-lg text-muted hover:text-ink">
    <Icon name={shown?'eyeoff':'eye'} className="size-5"/>
   </button>
  </div>
  {hint&&<span id={hintId} className="mt-1 block text-[12.5px] text-muted">{hint}</span>}
 </div>
}

export function CenteredStatus({children}:{children:ReactNode}){
 return <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-paper p-6 text-center" role="status"><Wordmark className="h-10"/><p className="text-[15px] text-muted">{children}</p></div>
}
