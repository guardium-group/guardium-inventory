import type {ComponentProps,ReactNode} from 'react'
import { Label } from 'radix-ui'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
export const cn=(...v:Parameters<typeof clsx>)=>twMerge(clsx(...v))

export type ButtonVariant='primary'|'secondary'|'outline'|'ghost'|'destructive'
export type ButtonSize='sm'|'md'|'lg'|'icon'
// Pills, as on the Guardium Security website. Primary is night; red never fills a button inside the app.
const variants:Record<ButtonVariant,string>={
 primary:'bg-primary text-white hover:bg-primary-hover',
 secondary:'bg-white text-ink ring-1 ring-inset ring-line-strong hover:bg-paper',
 outline:'bg-white text-ink ring-1 ring-inset ring-line-strong hover:bg-paper',
 ghost:'text-ink hover:bg-ink/5',
 destructive:'bg-white text-red-700 ring-1 ring-inset ring-red-200 hover:bg-red-50',
}
const sizes:Record<ButtonSize,string>={sm:'min-h-8 px-3 text-[13px]',md:'min-h-10 px-4 text-[14px] max-md:min-h-11',lg:'min-h-12 px-6 text-[15px]',icon:'size-10 max-md:size-11 p-0'}
export const buttonClass=(variant:ButtonVariant='primary',size:ButtonSize='md',className?:string)=>cn('inline-flex items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-4',variants[variant],sizes[size],className)

/** `className="secondary"` from the first version still maps to the outline style. */
export function Button({className,variant,size,...props}:ComponentProps<'button'>&{variant?:ButtonVariant;size?:ButtonSize}){
 const legacy=/(^|\s)secondary(\s|$)/.test(className||'')
 // Calls without a variant come from the first version's forms, which relied on a small outer margin.
 const spacing=variant===undefined&&size===undefined?' my-1 mr-1.5':''
 return <button className={buttonClass(variant??(legacy?'secondary':'primary'),size,(className||'').replace(/(^|\s)secondary(\s|$)/,' ').trim()+spacing)} {...props}/>
}
export function Input({className,...props}:ComponentProps<'input'>){return <input className={cn('field',className)} {...props}/>}
export function Field({label,children,className}:{label:ReactNode;children:ReactNode;className?:string}){return <Label.Root className={cn('label',className)}>{label}{children}</Label.Root>}
export function Card({children,className,...props}:ComponentProps<'section'>){return <section className={cn('card',className)} {...props}>{children}</section>}
