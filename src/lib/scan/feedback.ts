// Beep and vibration for scan results. Browsers only start audio after a tap, so primeAudio() runs from the Scan button and the first tap on the page.
let context:AudioContext|undefined
export function primeAudio(){
 try{
  const Ctor=globalThis.AudioContext||(globalThis as any).webkitAudioContext
  if(!Ctor)return
  context??=new Ctor()
  if(context.state==='suspended')void context.resume().catch(()=>undefined)
 }catch{/* audio is optional */}
}
const tones={good:{hz:880,ms:80,vibrate:40},problem:{hz:220,ms:200,vibrate:[60,40,60]}} as const
export function feedback(kind:'good'|'problem'){
 const t=tones[kind]
 try{navigator.vibrate?.(t.vibrate as number|number[])}catch{/* not allowed on this device */}
 if(!context||context.state!=='running')return
 try{
  const osc=context.createOscillator(),gain=context.createGain(),at=context.currentTime
  osc.frequency.value=t.hz;gain.gain.value=0.15
  osc.connect(gain).connect(context.destination)
  osc.start(at);osc.stop(at+t.ms/1000)
 }catch{/* audio is optional */}
}
