import {useEffect,useRef,useState} from 'react'
import {buttonClass,cn} from '../ui'
import {feedback} from '../lib/scan/feedback'
import {normaliseCode} from '../lib/scan/codes'
import {createRepeatFilter} from '../lib/scan/repeat'
import type {Decoder} from '../lib/scan/decoder'

export type ScanState='starting'|'live'|'blocked'|'unavailable'|'failed'
export type ScanRead={code:string;raw:string;format:string}
export const PROBLEM='Couldn’t read that code. Hold it steady and try again.'
let decoder:Promise<Decoder>|undefined
/** One engine for the camera and photos. The module stays out of the main bundle until Scan is opened. */
export const loadDecoder=()=>decoder??=import('../lib/scan/decoder').then(m=>m.createDecoder()).catch(e=>{decoder=undefined;throw e})

export function Scanner({onRead,paused,onState}:{onRead:(r:ScanRead)=>void;paused?:boolean;onState?:(s:ScanState)=>void}){
 const video=useRef<HTMLVideoElement>(null),track=useRef<MediaStreamTrack|null>(null)
 const latest=useRef({onRead,paused,onState});latest.current={onRead,paused,onState}
 const [state,setState]=useState<ScanState>('starting'),[torch,setTorch]=useState<boolean|null>(null),[problem,setProblem]=useState(''),[flash,setFlash]=useState(false),[announce,setAnnounce]=useState('')
 const repeatRef=useRef(createRepeatFilter()),lastCode=useRef<string|null>(null),wasPaused=useRef(false)
 const flashTimer=useRef<ReturnType<typeof setTimeout>>(undefined)
 // The camera starts the first time the scanner isn't paused, so a page opened on a result never turns it on behind the panel.
 const [armed,setArmed]=useState(!paused)
 useEffect(()=>{if(!paused)setArmed(true)},[paused])
 useEffect(()=>{latest.current.onState?.(state)},[state])
 // A label still in view when its result is closed counts as just seen, so it reads again only after 1.1 s out of view.
 useEffect(()=>{if(wasPaused.current&&!paused&&lastCode.current)repeatRef.current.accept(lastCode.current);wasPaused.current=!!paused},[paused])
 useEffect(()=>{
  if(!armed)return
  let cancelled=false,timer:ReturnType<typeof setInterval>|undefined,stream:MediaStream|undefined,busy=false
  const repeat=repeatRef.current
  const stop=()=>{stream?.getTracks().forEach(t=>t.stop());track.current=null}
  async function start(){
   try{
    if(!navigator.mediaDevices?.getUserMedia)throw new Error('no camera API')
    stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false})
    if(cancelled){stop();return}
    const t=stream.getVideoTracks()[0];track.current=t
    setTorch(!!(t?.getCapabilities?.() as any)?.torch)
    const el=video.current!;el.srcObject=stream;await el.play().catch(()=>undefined)
    let engine:Decoder
    try{engine=await loadDecoder()}catch{stop();if(!cancelled)setState('failed');return}
    if(cancelled)return
    setState('live')
    timer=setInterval(async()=>{
     const {paused,onRead}=latest.current
     if(busy||paused||el.readyState<2||!el.videoWidth)return
     busy=true
     try{
      for(const r of await engine.detect(el)){
       if(cancelled||latest.current.paused)break
       const code=normaliseCode(r.rawValue,r.format)
       if(code===null){feedback('problem');setProblem(PROBLEM);setAnnounce(PROBLEM);continue}
       if(!repeat.accept(code))continue
       lastCode.current=code;feedback('good');setProblem('');setFlash(true);clearTimeout(flashTimer.current);flashTimer.current=setTimeout(()=>setFlash(false),600)
       setAnnounce('Read '+code);onRead({code,raw:r.rawValue,format:r.format})
      }
     }catch{/* a frame that can't be read is skipped */}finally{busy=false}
    },150)
   }catch(e){
    stop()
    if(!cancelled)setState(e instanceof DOMException&&(e.name==='NotAllowedError'||e.name==='SecurityError')?'blocked':'unavailable')
   }
  }
  void start()
  return()=>{cancelled=true;clearInterval(timer);clearTimeout(flashTimer.current);stop()}
 },[armed])
 const [torchOn,setTorchOn]=useState(false)
 async function toggleTorch(){
  const next=!torchOn
  try{await track.current?.applyConstraints({advanced:[{torch:next} as MediaTrackConstraintSet]});setTorchOn(next)}catch{/* the phone refused */}
 }
 if(state==='blocked'||state==='unavailable'||state==='failed')return null
 return <div className="relative aspect-[3/4] max-h-[70dvh] w-full overflow-hidden rounded-2xl bg-night sm:aspect-[4/3]">
  <video ref={video} playsInline muted autoPlay aria-label="Camera view" className="absolute inset-0 size-full object-cover"/>
  <div className={cn('pointer-events-none absolute inset-[14%] rounded-2xl border-[3px] transition-colors',flash?'border-green-400 bg-green-400/10':'border-white/80')} aria-hidden="true"/>
  {state==='starting'&&armed&&<p className="absolute inset-x-0 top-3 text-center text-[13px] font-semibold text-white">Starting the camera…</p>}
  {state==='live'&&!problem&&<p className="pointer-events-none absolute inset-x-0 top-3 text-center"><span className="rounded-full bg-night/70 px-3 py-1.5 text-[13px] font-semibold text-white">Point at a barcode or QR code</span></p>}
  {problem&&<p className="absolute inset-x-3 bottom-3 rounded-lg bg-red-600 px-3 py-2 text-center text-[13.5px] font-semibold text-white">{problem}</p>}
  {torch&&<button type="button" aria-pressed={torchOn} onClick={()=>void toggleTorch()} className={buttonClass(torchOn?'primary':'outline','md','absolute right-3 top-3')}>Torch</button>}
  <div aria-live="polite" className="sr-only">{announce}</div>
 </div>
}
