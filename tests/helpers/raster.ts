import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {prepareZXingModule,readBarcodes} from 'zxing-wasm/reader'
import type {Rect} from '../../src/lib/labels'
const require=createRequire(import.meta.url)
export type Img={data:Uint8ClampedArray;width:number;height:number}
/** Draws rects (inches) into a white RGBA image of `region`, each pixel as dark as the fraction of it a rect covers. */
export function rasterise(rects:Rect[],region:Rect,dpi=600):Img{
 const width=Math.ceil(region.w*dpi),height=Math.ceil(region.h*dpi),cov=new Float64Array(width*height)
 for(const r of rects){
  const x0=(r.x-region.x)*dpi,x1=x0+r.w*dpi,y0=(r.y-region.y)*dpi,y1=y0+r.h*dpi
  for(let py=Math.max(0,Math.floor(y0));py<Math.min(height,Math.ceil(y1));py++){
   const cy=Math.min(py+1,y1)-Math.max(py,y0)
   for(let px=Math.max(0,Math.floor(x0));px<Math.min(width,Math.ceil(x1));px++)cov[py*width+px]+=cy*(Math.min(px+1,x1)-Math.max(px,x0))
  }
 }
 const data=new Uint8ClampedArray(width*height*4)
 for(let i=0;i<cov.length;i++){const v=255-Math.round(Math.min(1,cov[i])*255);data[i*4]=data[i*4+1]=data[i*4+2]=v;data[i*4+3]=255}
 return {data,width,height}
}
let ready:Promise<unknown>|undefined
/** Decodes with zxing-wasm loaded from node_modules (its default loader would fetch from a CDN). */
export async function readCodes(img:Img,formats:('QRCode'|'Code128')[]){
 ready??=readFile(require.resolve('zxing-wasm/reader/zxing_reader.wasm')).then(b=>prepareZXingModule({overrides:{wasmBinary:b.buffer as ArrayBuffer},fireImmediately:true}))
 await ready
 return (await readBarcodes({data:img.data,width:img.width,height:img.height,colorSpace:'srgb'} as any,{formats,tryHarder:true})).map(r=>r.text)
}
