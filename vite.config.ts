import {defineConfig,type Plugin} from 'vite'
import react from '@vitejs/plugin-react'
import {cloudflare} from '@cloudflare/vite-plugin'
import tailwind from '@tailwindcss/vite'
import {existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

/** Lists the Count and Receive screens, and the chunks they import, in index.html as prefetch links. The service worker
 * stores every /assets/ file index.html names when it installs, so the screens are stored with the build that uses them:
 * offline, a phone runs the build its worker installed, and the screens' file names change with every build. */
function precacheScreens():Plugin{
 return {name:'guardium-precache-screens',apply:'build',transformIndexHtml:{order:'post',handler(html,ctx){
  const bundle=ctx.bundle
  if(!bundle)return html
  const entry=ctx.chunk?.fileName,files=new Set<string>()
  const add=(name:string)=>{const c=bundle[name];if(!c||c.type!=='chunk'||name===entry||files.has(name))return;files.add(name);c.imports.forEach(add)}
  const screens=Object.values(bundle).filter(c=>c.type==='chunk'&&c.isDynamicEntry&&/src[\\/]screens[\\/](count|receive)\.tsx$/.test(c.facadeModuleId??''))
  if(screens.length!==2)throw new Error('guardium-precache-screens: expected the Count and Receive chunks, found '+screens.length)
  for(const c of screens)add(c.fileName)
  return {html,tags:[...files].sort().map(f=>({tag:'link',attrs:{rel:'prefetch',href:'/'+f},injectTo:'head' as const}))}
 }}}
}

export default defineConfig(({mode})=>{
 const configPath=mode==='production-release'
  ?fileURLToPath(new URL('./wrangler.production.jsonc',import.meta.url))
  :undefined
 if(configPath&&!existsSync(configPath))throw new Error('Production release requires the local wrangler.production.jsonc described in SETUP.md.')
 return {plugins:[react(),tailwind(),cloudflare({configPath}),precacheScreens()]}
})
