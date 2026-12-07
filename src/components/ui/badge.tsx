import type {ReactNode} from 'react'
import {cn} from '../../ui'

export type Tone='amber'|'blue'|'violet'|'green'|'red'|'indigo'|'gray'
const tones:Record<Tone,[string,string]>={
 amber:['bg-amber-50 text-amber-900 ring-amber-200','bg-amber-500'],
 blue:['bg-blue-50 text-blue-900 ring-blue-200','bg-blue-500'],
 violet:['bg-violet-50 text-violet-900 ring-violet-200','bg-violet-500'],
 green:['bg-emerald-50 text-emerald-900 ring-emerald-200','bg-emerald-500'],
 red:['bg-red-50 text-red-900 ring-red-200','bg-red-500'],
 indigo:['bg-indigo-50 text-indigo-900 ring-indigo-200','bg-indigo-500'],
 gray:['bg-stone-100 text-stone-700 ring-stone-200','bg-stone-400'],
}
/** Dot + text, never colour alone. */
export function Badge({tone,children,className}:{tone:Tone;children:ReactNode;className?:string}){
 const [c,d]=tones[tone]
 return <span className={cn('inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[12px] font-semibold ring-1 ring-inset',c,className)}><span className={cn('size-1.5 rounded-full',d)} aria-hidden="true"/>{children}</span>
}
const status:Record<string,[Tone,string]>={
 pending:['amber','Pending'],approved:['blue','Approved'],partial:['violet','Partly issued'],issued:['green','Issued'],declined:['red','Declined'],
 ok:['green','In stock'],low:['amber','Low'],out:['red','Out'],inspection:['indigo','Inspection'],
 active:['green','Active'],ended:['gray','Ended'],open:['blue','Open'],received:['green','Received'],cancelled:['gray','Cancelled'],
}
export function StatusBadge({value,label,className}:{value:string;label?:string;className?:string}){
 const [tone,text]=status[value]||['gray',value]
 return <Badge tone={tone} className={className}>{label||text}</Badge>
}
