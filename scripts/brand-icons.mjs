// Regenerates the PWA and favicon PNGs from the Guardium G mark (public/brand/g-mark.png).
// The source favicon has a thin outer ring, so the mark is cropped to a circle slightly inside it.
// Usage: node scripts/brand-icons.mjs   (needs Chrome, like the browser smoke test)
import {readFile,writeFile} from 'node:fs/promises'
import {chromium} from 'playwright'

const mark='data:image/png;base64,'+(await readFile('public/brand/g-mark.png')).toString('base64')
// [file, size, maskable]. Maskable icons keep the mark inside the 80% safe zone on a solid background.
const icons=[['public/icon-192.png',192,false],['public/icon-512.png',512,false],['public/icon-maskable-512.png',512,true],['public/apple-touch-icon.png',180,true],['public/favicon-32.png',32,false]]
const browser=await chromium.launch({channel:'chrome',headless:true})
try{
 const page=await browser.newPage()
 for(const [file,size,maskable] of icons){
  await page.setViewportSize({width:size,height:size})
  const inner=Math.round(size*(maskable?0.66:0.92))
  await page.setContent(`<html><body style="margin:0;width:${size}px;height:${size}px;display:grid;place-items:center;background:${maskable?'#ffffff':'transparent'}">
   <div style="position:relative;width:${inner}px;height:${inner}px;border-radius:50%;overflow:hidden;background:#fff">
    <img src="${mark}" style="position:absolute;left:50%;top:50%;width:116%;height:116%;transform:translate(-50%,-50%);object-fit:contain">
   </div></body></html>`)
  await page.waitForFunction(()=>document.images[0]?.complete)
  await writeFile(file,await page.screenshot({omitBackground:!maskable,type:'png'}))
  console.log('wrote',file)
 }
}finally{await browser.close()}
