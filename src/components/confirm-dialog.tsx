import type {ReactNode} from 'react'
import {Dialog} from 'radix-ui'
import {buttonClass} from '../ui'

/** A small confirm dialog (role alertdialog), the same pattern as the sign-out prompt. `cancel` is the safe choice. */
export function ConfirmDialog({title,body,cancel,confirm,onCancel,onConfirm}:{title:ReactNode;body:ReactNode;cancel:string;confirm:string;onCancel:()=>void;onConfirm:()=>void}){
 return <Dialog.Root open onOpenChange={o=>{if(!o)onCancel()}}>
  <Dialog.Portal>
   <Dialog.Overlay className="fixed inset-0 z-[80] bg-night/40"/>
   <Dialog.Content role="alertdialog" aria-describedby="confirm-desc" className="fixed left-1/2 top-1/2 z-[90] w-[min(440px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white p-6 shadow-xl ring-1 ring-line">
    <Dialog.Title className="font-display text-[18px] font-bold">{title}</Dialog.Title>
    <p id="confirm-desc" className="mt-2 text-[14px] leading-relaxed text-muted">{body}</p>
    <div className="mt-5 flex flex-wrap justify-end gap-2"><button type="button" className={buttonClass('outline')} onClick={onCancel}>{cancel}</button><button type="button" className={buttonClass('primary')} onClick={onConfirm}>{confirm}</button></div>
   </Dialog.Content>
  </Dialog.Portal>
 </Dialog.Root>
}
