import {useEffect,useState,type ReactNode} from 'react'
import {Dialog} from 'radix-ui'
import {cn} from '../ui'
import {Icon} from '../components/icons'
import {GMark,LiveDot} from '../components/ui/brand'
import {Alert,Avatar} from '../components/ui/kit'
import {href} from './router'
import {canSeeStock,roleLabel,visibleSections,type Section} from './nav'
import {primeAudio} from '../lib/scan/feedback'
import {useWorkspace} from './workspace-data'
import {formatTime} from '../lib/inventory'
import {local} from '../offline'
import {listKey} from '../lib/scan/list-store'
import {buttonClass} from '../ui'

const groups:Section['group'][]=['Work','Stock','Field','Admin']

function Brand(){
 return <a href={href('overview')} className="flex min-h-11 items-center gap-2.5 rounded-lg px-2" aria-label="Guardium Security Inventory, go to Overview">
  <GMark className="size-9"/>
  <span className="leading-tight"><span className="block font-display text-[15px] font-bold tracking-[-0.01em] text-white">Guardium Security</span><span className="eyebrow block text-[10.5px] text-eyebrow-on-dark">Inventory</span></span>
 </a>
}
function NavList({active,counts,onNavigate,touch}:{active:string;counts:Record<string,number>;onNavigate?:()=>void;touch?:boolean}){
 const {staff}=useWorkspace(),items=visibleSections(staff).filter(s=>s.menu!==false)
 return <nav aria-label="Inventory sections" className="mt-2">
  {groups.map(g=>{const list=items.filter(s=>s.group===g);if(!list.length)return null;return <div key={g} className="mt-4">
   <p className="eyebrow mb-1.5 flex items-center gap-2 px-2.5 text-[10.5px] text-white/60" aria-hidden="true"><span className="h-px w-3 bg-current"/>{g}</p>
   <ul className="space-y-0.5">{list.map(s=>{const on=s.id===active,n=counts[s.id];return <li key={s.id}>
    <a href={href(s.id)} onClick={onNavigate} aria-current={on?'page':undefined} className={cn('relative flex items-center gap-2.5 rounded-lg px-2.5 text-[14px]',touch?'min-h-12':'min-h-9',on?'bg-white/10 font-semibold text-white':'text-white/75 hover:bg-white/5 hover:text-white')}>
     {on&&<span className="absolute -left-3 inset-y-2 w-[3px] rounded-r-full bg-red-on-dark" aria-hidden="true"/>}
     <Icon name={s.icon} className={cn('size-4',on?'text-white':'text-white/55')}/>
     <span className="flex-1">{s.label}</span>
     {n>0&&<span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-white/12 px-1.5 text-[11px] font-bold num text-white"><span className="sr-only">, </span>{n}<span className="sr-only"> pending</span></span>}
    </a></li>})}</ul>
  </div>})}
 </nav>
}
function Account({onSignOut}:{onSignOut:()=>void}){
 const {staff,email}=useWorkspace(),name=email||'Signed-in staff'
 return <div className="mt-auto pt-4">
  <a href="/request" className="flex min-h-10 items-center gap-2 rounded-lg px-2.5 text-[13.5px] text-white/75 hover:bg-white/5 hover:text-white"><Icon name="ext" className="size-4 text-white/55"/>Public request form</a>
  <div className="mt-2 flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/5 p-2">
   <Avatar name={name.split('@')[0].replace(/[._-]+/g,' ')} className="size-8"/>
   <div className="min-w-0 flex-1 leading-tight"><p className="truncate text-[13px] font-semibold text-white" title={name}>{name}</p><p className="text-[11.5px] text-white/65">{roleLabel(staff)}</p></div>
   <button type="button" onClick={onSignOut} className="inline-flex size-10 items-center justify-center rounded-full text-white/70 hover:bg-white/10 hover:text-white" aria-label="Sign out"><Icon name="logout" className="size-4"/></button>
  </div>
 </div>
}

export function Shell({active,title,counts,onSignOut,children}:{active:string;title:string;counts:Record<string,number>;onSignOut:()=>void;children:ReactNode}){
 const {online,lastLoaded,status,toast,dismissToast,failed,refresh,staff}=useWorkspace()
 const [drawer,setDrawer]=useState(false),[unsynced,setUnsynced]=useState(0),[countPlace,setCountPlace]=useState(''),[delivery,setDelivery]=useState<{number?:string}|null>(null)
 // Warn before signing out with site checks, a saved count or a saved delivery that only exist on this device.
 const requestSignOut=async()=>{
  const queue=await local<unknown[]>('checks:'+staff.id).catch(()=>undefined)
  const count=await local<{locationLabel:string}>(listKey.count(staff.id)).catch(()=>undefined)
  const receive=await local<{order?:{number?:string}}>(listKey.receive(staff.id)).catch(()=>undefined)
  if(queue?.length||count||receive){setDrawer(false);setUnsynced(queue?.length??0);setCountPlace(count?(count.locationLabel||'a location'):'');setDelivery(receive?{number:receive.order?.number}:null)}else onSignOut()
 }
 const closeWarning=()=>{setUnsynced(0);setCountPlace('');setDelivery(null)}
 useEffect(()=>{setDrawer(false)},[active])
 return <div className="min-h-dvh bg-night lg:flex">
  <a href="#main" onClick={e=>{e.preventDefault();document.getElementById('main')?.focus()}} className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:font-semibold focus:text-ink">Skip to content</a>
  <aside className="on-dark sticky top-0 hidden h-dvh w-[248px] shrink-0 flex-col overflow-y-auto bg-night px-3 py-3 lg:flex" aria-label="Sidebar">
   <Brand/><NavList active={active} counts={counts}/><Account onSignOut={()=>void requestSignOut()}/>
  </aside>
  <div className="min-w-0 flex-1 bg-paper lg:my-2 lg:mr-2 lg:rounded-2xl">
   <header className="sticky top-0 z-30 flex min-h-14 items-center gap-2 border-b border-line bg-white/95 px-2 backdrop-blur lg:rounded-t-2xl lg:bg-paper/95 lg:px-6">
    <Dialog.Root open={drawer} onOpenChange={setDrawer}>
     <Dialog.Trigger className="inline-flex size-11 items-center justify-center rounded-full text-ink hover:bg-ink/5 lg:hidden" aria-label="Open navigation"><Icon name="menu" className="size-5"/></Dialog.Trigger>
     <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-40 bg-night/50 lg:hidden"/>
      <Dialog.Content aria-describedby={undefined} className="on-dark fixed inset-y-0 left-0 z-50 flex w-[min(320px,88vw)] flex-col overflow-y-auto bg-night px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))] outline-none lg:hidden">
       <Dialog.Title className="sr-only">Navigation</Dialog.Title>
       <div className="flex items-center justify-between"><Brand/><Dialog.Close className="inline-flex size-11 items-center justify-center rounded-full text-white hover:bg-white/10" aria-label="Close navigation"><Icon name="x" className="size-5"/></Dialog.Close></div>
       <NavList active={active} counts={counts} onNavigate={()=>setDrawer(false)} touch/>
       <Account onSignOut={()=>void requestSignOut()}/>
      </Dialog.Content>
     </Dialog.Portal>
    </Dialog.Root>
    <a href={href('overview')} className="inline-flex min-h-11 items-center lg:hidden" aria-label="Guardium Security Inventory, go to Overview"><GMark className="size-8"/></a>
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-[13.5px] text-muted max-lg:ml-1">
     <a href={href('overview')} className="hidden items-center lg:inline-flex" aria-label="Overview"><Icon name="home" className="size-3.5"/></a>
     <span className="hidden lg:inline" aria-hidden="true">›</span>
     <span className="truncate font-semibold text-ink max-lg:sr-only" aria-current="page">{title}</span>
     <span className="font-display text-[15px] font-bold tracking-[-0.01em] text-ink lg:hidden" aria-hidden="true">Guardium <span className="text-muted">Inventory</span></span>
    </nav>
    {canSeeStock(staff)&&<a href={href('scan')} onClick={primeAudio} aria-label="Scan" className={buttonClass('outline','md','ml-auto min-h-11 max-sm:size-11 max-sm:p-0')}><Icon name="scan" className="size-4"/><span className="max-sm:hidden">Scan</span></a>}
    <div className={cn(canSeeStock(staff)?'':'ml-auto','flex items-center gap-2 pr-2 text-[12.5px] font-semibold text-muted')} role="status">
     <LiveDot online={online}/><span className="max-sm:sr-only">{online?'Online':'Offline'}{lastLoaded?' · synced '+formatTime(lastLoaded):''}</span>
    </div>
   </header>
   <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1440px] px-4 py-5 outline-none sm:px-6 lg:px-8 lg:py-6">
    {!online&&<Alert tone="offline" className="mb-4" live title="You’re offline.">{lastLoaded?`Showing data loaded at ${formatTime(lastLoaded)}. `:''}Site checks save on this device and sync when you reconnect.</Alert>}
    {online&&status!=='error'&&failed.length>0&&<Alert tone="error" className="mb-4" live title={`Couldn’t load ${failed.join(' and ')}.`} action={<button type="button" onClick={()=>void refresh()} className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-white px-3 text-[13px] font-semibold ring-1 ring-red-200"><Icon name="refresh" className="size-3.5"/>Retry</button>}>Other sections still work.</Alert>}
    {children}
   </main>
  </div>
  {/* Toasts sit at the top centre so they never cover panel footers, where the next action lives. */}
  <Dialog.Root open={unsynced>0||!!countPlace||!!delivery} onOpenChange={o=>{if(!o)closeWarning()}}>
   <Dialog.Portal>
    <Dialog.Overlay className="fixed inset-0 z-[80] bg-night/40"/>
    <Dialog.Content role="alertdialog" aria-describedby="signout-desc" className="fixed left-1/2 top-1/2 z-[90] w-[min(440px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white p-6 shadow-xl ring-1 ring-line">
     <Dialog.Title className="font-display text-[18px] font-bold">{unsynced>0?<>{unsynced} site check{unsynced===1?' hasn’t':'s haven’t'} synced yet</>:countPlace&&delivery?"A count and a delivery aren't posted yet":countPlace?"A count isn't posted yet":"A delivery isn't posted yet"}</Dialog.Title>
     <p id="signout-desc" className="mt-2 text-[14px] leading-relaxed text-muted">{[unsynced>0?(unsynced===1?'It stays':'They stay')+' on this device and sync the next time you sign in online.':'',countPlace?'Your count of '+countPlace+' stays on this phone for the next time you sign in.':'',delivery?'Your delivery'+(delivery.number?' for '+delivery.number:'')+' stays on this phone for the next time you sign in.':'','Other cached data is removed when you sign out.'].filter(Boolean).join(' ')}</p>
     <div className="mt-5 flex flex-wrap justify-end gap-2"><Dialog.Close className={buttonClass('outline')}>Stay signed in</Dialog.Close><button type="button" className={buttonClass('primary')} onClick={()=>{closeWarning();onSignOut()}}>Sign out anyway</button></div>
    </Dialog.Content>
   </Dialog.Portal>
  </Dialog.Root>
  <div aria-live="polite" className="pointer-events-none fixed inset-x-0 top-0 z-[70] flex justify-center p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
   {toast&&<div key={toast.id} className="pointer-events-auto flex max-w-md items-start gap-2.5 rounded-xl bg-night px-4 py-3 text-[14px] text-white shadow-lg" role={toast.tone==='error'?'alert':'status'}>
    <Icon name={toast.tone==='error'?'alert':'check'} className={cn('mt-0.5 size-4',toast.tone==='error'?'text-red-on-dark':'text-green-400')}/><span className="flex-1">{toast.text}</span>
    <button type="button" onClick={dismissToast} className="-my-1 -mr-2 inline-flex size-8 items-center justify-center rounded-full text-white/70 hover:bg-white/10" aria-label="Dismiss"><Icon name="x" className="size-4"/></button>
   </div>}
  </div>
 </div>
}
