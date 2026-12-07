import type {CSSProperties,ReactNode} from 'react'
import {cn} from '../../ui'
import {Icon} from '../icons'

// Brand pieces ported from guardium_security/components/home/ui.tsx (Eyebrow, Mark, TextLink, LiveDot).

export function GMark({className='size-9'}:{className?:string}){
 // The source favicon has a thin outer ring; crop slightly inside it.
 return <span className={cn('relative inline-block shrink-0 overflow-hidden rounded-full bg-white',className)} aria-hidden="true"><img src="/brand/g-mark.png" alt="" className="absolute left-1/2 top-1/2 size-[116%] max-w-none -translate-x-1/2 -translate-y-1/2"/></span>
}
export function Wordmark({className='h-10'}:{className?:string}){
 return <img src="/brand/guardium-wordmark.png" alt="Guardium Security Services" width={600} height={150} className={cn('w-auto',className)}/>
}
/** Small uppercase label with a short bar. Red on light, `text-eyebrow-on-dark` on night. */
export function Eyebrow({children,className}:{children:ReactNode;className?:string}){
 return <p className={cn('eyebrow flex items-center gap-3 text-guardium',className)}><span className="h-0.5 w-6 bg-current" aria-hidden="true"/>{children}</p>
}
/** Red underline under the key word of a headline (public pages only). */
export function Mark({children}:{children:ReactNode}){
 return <span className="relative inline-block"><span className="relative z-10">{children}</span><span className="absolute inset-x-0 bottom-[0.04em] h-[0.12em] rounded-full bg-guardium" aria-hidden="true"/></span>
}
/** Bold text with an arrow; the one secondary action style. */
export function TextLink({href,children,className,onClick}:{href:string;children:ReactNode;className?:string;onClick?:()=>void}){
 return <a href={href} onClick={onClick} className={cn('group/link relative inline-flex min-h-11 items-center gap-2 font-bold text-ink decoration-2 underline-offset-[6px] hover:underline focus-visible:underline md:min-h-0',className)}>{children}<Icon name="arrow" className="size-4 transition-transform group-hover/link:translate-x-0.5"/></a>
}
export function LiveDot({online=true}:{online?:boolean}){
 return <span className="relative flex size-2.5 shrink-0" aria-hidden="true">{online&&<span className="absolute inline-flex size-full rounded-full bg-green-500 opacity-75 motion-safe:animate-ping"/>}<span className={cn('relative inline-flex size-2.5 rounded-full',online?'bg-green-500':'bg-amber-500')}/></span>
}
/**
 * One-line display heading that shrinks to fit its container (any screen width) and never wraps.
 * `max` caps the size per breakpoint via the --max custom property set by the caller's classes.
 */
export function FitHeading({text,children,className,level=1,id}:{text:string;children:ReactNode;className?:string;level?:1|2;id?:string}){
 const Tag=level===1?'h1':'h2'
 const style={'--chars':(text.length*0.6).toFixed(2)} as CSSProperties
 return <div className="@container w-full"><Tag id={id} style={style} className={cn('whitespace-nowrap font-display font-extrabold leading-[1.08] tracking-[-0.035em] text-[length:min(var(--max),calc(100cqw/var(--chars)))]',className)}>{children}</Tag></div>
}
