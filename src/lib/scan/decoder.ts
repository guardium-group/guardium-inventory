// The barcode engine. Import this file only with `await import(...)`, so zxing stays out of the main bundle.
export const FORMATS=['qr_code','code_128','code_39','ean_13','ean_8','upc_a','upc_e']
export type Read={rawValue:string;format:string}
export type Decoder={detect(source:ImageBitmapSource):Promise<Read[]>}
type Detector=new(o:{formats:string[]})=>{detect(s:ImageBitmapSource):Promise<Read[]>}
/** The phone's own detector when it covers every format; otherwise zxing, with its .wasm served from our own /assets/ (never the CDN default). */
export async function createDecoder():Promise<Decoder>{
 const native=(globalThis as any).BarcodeDetector as (Detector&{getSupportedFormats():Promise<string[]>})|undefined
 let Ctor:Detector|undefined
 if(native){const supported=await native.getSupportedFormats().catch(()=>[] as string[]);if(FORMATS.every(f=>supported.includes(f)))Ctor=native}
 if(!Ctor){
  const [{BarcodeDetector,prepareZXingModule},{default:wasmUrl}]=await Promise.all([import('barcode-detector/ponyfill'),import('zxing-wasm/reader/zxing_reader.wasm?url')])
  await prepareZXingModule({overrides:{locateFile:(path:string,prefix:string)=>path.endsWith('.wasm')?wasmUrl:prefix+path},fireImmediately:true}) // awaited, so a .wasm that can't load rejects here
  Ctor=BarcodeDetector as unknown as Detector
 }
 const detector=new Ctor({formats:[...FORMATS]})
 return {detect:async s=>(await detector.detect(s)).map(r=>({rawValue:r.rawValue,format:r.format}))}
}
