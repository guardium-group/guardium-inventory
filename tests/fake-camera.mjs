// Fake-camera helpers for the browser journeys: a .y4m video of codes drawn with whole-pixel modules, a QR photo, and a Chrome launcher.
import {mkdir,writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import QR from 'qrcode'
import JsBarcode from 'jsbarcode'
import {chromium} from 'playwright'

export const W=640,H=480,FRAMES=10
export const y4mHeader=`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1\n`
export const frameBytes=6+W*H*3/2

/** White Y plane with each code drawn at whole-pixel modules, stacked/centred (type 'bars' is Code 128, 'ean13' is EAN-13); QR 8 px per module, bars 3 px per module, 10+ modules of clear space. */
export function renderY(codes){
 const y=new Uint8Array(W*H).fill(255)
 const rects=[]
 let top=0
 const blocks=codes.map(c=>{
  if(c.type==='qr'){const q=QR.create(c.value,{errorCorrectionLevel:'M'}),n=q.modules.size,m=8,pad=10*m;return {w:n*m+2*pad,h:n*m+2*pad,draw:(ox,oy)=>{for(let r=0;r<n;r++)for(let k=0;k<n;k++)if(q.modules.get(r,k))rects.push([ox+pad+k*m,oy+pad+r*m,m,m])}}}
  const enc={};JsBarcode(enc,c.value,{format:c.type==='ean13'?'EAN13':'CODE128'}) // jsbarcode fills enc.encodings
  const bin=enc.encodings.map(e=>e.data).join(''),m=3,pad=10*m,bh=90
  return {w:bin.length*m+2*pad,h:bh+2*pad,draw:(ox,oy)=>{for(let i=0;i<bin.length;i++)if(bin[i]==='1')rects.push([ox+pad+i*m,oy+pad,m,bh])}}
 })
 const total=blocks.reduce((s,b)=>s+b.h,0)
 top=Math.max(0,Math.floor((H-total)/2))
 for(const b of blocks){b.draw(Math.max(0,Math.floor((W-b.w)/2)),top);top+=b.h}
 for(const [x,yy,w,h] of rects)for(let j=yy;j<yy+h&&j<H;j++)for(let i=x;i<x+w&&i<W;i++)if(i>=0&&j>=0)y[j*W+i]=0
 return y
}
export function y4mBuffer(codes){
 const y=renderY(codes),uv=Buffer.alloc(W*H/2,128),frame=Buffer.concat([Buffer.from('FRAME\n'),Buffer.from(y),uv])
 return Buffer.concat([Buffer.from(y4mHeader),...Array(FRAMES).fill(frame)])
}
export async function cameraFile(dir,codes){await mkdir(dir,{recursive:true});const f=resolve(dir,'camera-'+codes.map(c=>c.type+'-'+c.value).join('_').replace(/[^\w.-]/g,'_')+'.y4m');await writeFile(f,y4mBuffer(codes));return f}
export async function photoFile(dir,value){await mkdir(dir,{recursive:true});const f=resolve(dir,'photo-'+value.replace(/[^\w.-]/g,'_')+'.png');await QR.toFile(f,value,{scale:8,margin:4});return f}
export const launchWithCamera=file=>chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--use-file-for-fake-video-capture='+file]})
