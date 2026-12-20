import {fileURLToPath} from 'node:url'
import {access} from 'node:fs/promises'

const [mode='observe',...flags]=process.argv.slice(2)
if(!['observe','after-compact','live','recover'].includes(mode)||flags.some(f=>!['--audit','--session-fallback'].includes(f))){
  throw Error('Usage: node dsh/patch.mjs [observe|after-compact|live|recover] [--audit] [--session-fallback]')
}
await access(new URL('../dist/storage/archive.js',import.meta.url))
const name=fileURLToPath(new URL('./index.mjs',import.meta.url))
const config={mode,budget:4000,audit:flags.includes('--audit'),sessionFallback:flags.includes('--session-fallback')}
console.log(JSON.stringify([{insert:[{id:'spillcue',name,config}]}],null,2))
