import type {ComponentProps} from 'react'
import { Label } from 'radix-ui'
import { clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'
export const cn=(...v:Parameters<typeof clsx>)=>twMerge(clsx(...v))
export function Button({className,...props}:ComponentProps<'button'>){return <button className={cn('button',className)} {...props}/>}
export function Input({className,...props}:ComponentProps<'input'>){return <input className={cn('field',className)} {...props}/>}
export function Field({label,children}: {label:string;children:React.ReactNode}){return <Label.Root className="label">{label}{children}</Label.Root>}
export function Card({children}: {children:React.ReactNode}){return <section className="card">{children}</section>}