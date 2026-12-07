import {useRef,type ReactNode} from 'react'
import {Dialog} from 'radix-ui'
import {cn} from '../../ui'
import {Icon} from '../icons'

/**
 * Detail panel: an inset right-hand sheet on desktop, full screen on phones.
 * Radix handles the focus trap, Esc and focus return.
 */
export function Sheet({open,onOpenChange,title,chip,badge,subtitle,header,footer,children,label}:{open:boolean;onOpenChange:(open:boolean)=>void;title:ReactNode;chip?:ReactNode;badge?:ReactNode;subtitle?:ReactNode;header?:ReactNode;footer?:ReactNode;children:ReactNode;label?:string}){
 const content=useRef<HTMLDivElement>(null)
 // Focus the panel itself on open (screen readers announce the title; Tab reaches the close button next).
 return <Dialog.Root open={open} onOpenChange={onOpenChange}>
  <Dialog.Portal>
   <Dialog.Overlay className="fixed inset-0 z-40 bg-night/30"/>
   <Dialog.Content ref={content} tabIndex={-1} onOpenAutoFocus={e=>{e.preventDefault();content.current?.focus()}} aria-describedby={undefined} aria-label={label} className="fixed z-50 flex flex-col overflow-hidden bg-white outline-none max-sm:inset-0 sm:inset-y-2 sm:right-2 sm:w-[min(500px,calc(100vw-1rem))] sm:rounded-2xl sm:shadow-[0_24px_60px_-28px_rgba(10,12,16,0.55)] sm:ring-1 sm:ring-line">
    <div className="border-b border-line px-5 pb-3 pt-4 max-sm:pt-[max(1rem,env(safe-area-inset-top))]">
     <div className="flex min-h-8 items-center justify-between gap-3">
      <span className="flex min-w-0 items-center gap-1.5 font-mono text-[12px] text-muted">{chip}</span>
      <Dialog.Close className="-mr-2 inline-flex size-11 items-center justify-center rounded-full text-ink hover:bg-ink/5" aria-label="Close"><Icon name="x" className="size-5"/></Dialog.Close>
     </div>
     <div className="mt-1 flex items-start justify-between gap-3">
      <Dialog.Title className="min-w-0 font-display text-[20px] font-bold leading-tight tracking-[-0.02em]">{title}</Dialog.Title>
      {badge&&<span className="mt-0.5 shrink-0">{badge}</span>}
     </div>
     {subtitle&&<div className="mt-1 text-[13px] text-muted">{subtitle}</div>}
     {header}
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
    {footer&&<div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-white px-5 py-3 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>}
   </Dialog.Content>
  </Dialog.Portal>
 </Dialog.Root>
}
export function SheetSection({label,aside,children,className}:{label:ReactNode;aside?:ReactNode;children:ReactNode;className?:string}){
 return <section className={cn('border-b border-line px-5 py-4 last:border-b-0',className)}>
  <div className="mb-2 flex items-center justify-between gap-3"><h3 className="eyebrow text-muted">{label}</h3>{aside&&<div className="text-[12px] text-muted">{aside}</div>}</div>
  {children}
 </section>
}
