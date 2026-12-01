import {readFile,writeFile} from 'node:fs/promises'
const dir=new URL('../dist/guardium_inventory/',import.meta.url)
const config=JSON.parse(await readFile(new URL('wrangler.json',dir),'utf8'))
if(config.name!=='guardium-inventory'||config.main!=='index.js')throw new Error('Build the Guardium Inventory Worker first.')
const bootstrap={...config,routes:[],workers_dev:false,preview_urls:false,triggers:{crons:[]},keep_vars:true}
await writeFile(new URL('wrangler.bootstrap.json',dir),JSON.stringify(bootstrap,null,2)+'\n')
console.log('Prepared the Worker bootstrap with no public routes, previews or cron triggers.')
