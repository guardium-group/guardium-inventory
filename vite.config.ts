import {defineConfig} from 'vite'
import react from '@vitejs/plugin-react'
import {cloudflare} from '@cloudflare/vite-plugin'
import tailwind from '@tailwindcss/vite'
import {existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

export default defineConfig(({mode})=>{
 const configPath=mode==='production-release'
  ?fileURLToPath(new URL('./wrangler.production.jsonc',import.meta.url))
  :undefined
 if(configPath&&!existsSync(configPath))throw new Error('Production release requires the local wrangler.production.jsonc described in SETUP.md.')
 return {plugins:[react(),tailwind(),cloudflare({configPath})]}
})
