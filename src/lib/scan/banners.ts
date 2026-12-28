import type {BannerText} from '../../components/scan-list'
import {savedAt} from './list-store'
import type {CountDraft} from './count'
import type {ReceiveDraft} from './receive'

// The Scan page's banners for lists saved on this phone. They live here, not in the screens, so Scan can show them
// without downloading the Count and Receive screens.
const plural=(n:number,one:string,many:string)=>n+' '+(n===1?one:many)

/** The Scan page banner for a count saved on this phone. */
export function countBanner(d:CountDraft):BannerText{
 const n=d.lines.length,lines=n+(n===1?' line':' lines')
 return {
  title:d.pending?'Counting '+d.locationLabel+' may already have posted':'Counting '+d.locationLabel+" isn't finished",
  detail:lines+' · '+(d.pending?'sent '+savedAt(d.sentAt??d.startedAt)+', no answer yet':'saved on this phone '+savedAt(d.startedAt)),
  discardTitle:'Discard this count?',
  discardBody:d.pending?'This count may already have posted. Discarding removes it from this phone only.':'The '+lines+' saved on this phone for '+d.locationLabel+' will be deleted.',
 }
}

/** The Scan page banner for a delivery saved on this phone. */
export function receiveBanner(d:ReceiveDraft):BannerText{
 const what=d.order?'Receiving '+d.order.number:'Receiving a delivery',lines=plural(d.lines.length,'line','lines')
 return {
  title:d.pending?what+' may already have posted':what+" isn't finished",
  detail:lines+' · '+(d.pending?'sent '+savedAt(d.sentAt??d.startedAt)+', no answer yet':'saved on this phone '+savedAt(d.startedAt)),
  discardTitle:'Discard this delivery?',
  discardBody:d.pending?'This delivery may already have posted. Discarding removes it from this phone only.':'The '+lines+' saved on this phone'+(d.order?' for '+d.order.number:'')+' will be deleted.',
 }
}
