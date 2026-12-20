import {homedir} from 'node:os'
import {join} from 'node:path'
import {readFileSync,readdirSync} from 'node:fs'
import {zstdDecompressSync} from 'node:zlib'
import {asOf,rates,estimate,compare} from './index.mjs'

function parse(s){
  try{return JSON.parse(s)}catch{throw Error('Invalid usage JSON')}
}
function load(arg){
  if(arg.startsWith('{'))return [parse(arg)]
  if(arg.startsWith('session:')){
    const id=arg.slice(8)
    if(!/^[A-Za-z0-9_-]{1,128}$/.test(id))throw Error('Invalid session id')
    const root=join(process.env.DSH_HOME||join(homedir(),'.dsh'),'sessions')
    const matches=readdirSync(root,{recursive:true}).filter(f=>f===id+'/session.v4.jsonl.zstd'||f.endsWith('/'+id+'/session.v4.jsonl.zstd'))
    if(matches.length!==1)throw Error('Expected one matching session in DSH_HOME')
    arg=join(root,matches[0])
  }
  let buf=readFileSync(arg)
  const session=arg.endsWith('.zstd')
  if(session)buf=zstdDecompressSync(buf,{maxOutputLength:256*1024**2})
  const raw=buf.toString('utf8').trim()
  const rows=raw.startsWith('[')?parse(raw):raw.split(/\r?\n/).filter(Boolean).map(parse)
  if(!session)return rows
  const records=rows.filter(r=>['assistant/message','compaction/summary'].includes(r.type))
  if(records.some(e=>!e.data?.usage))throw Error('Missing usage in DSH model events')
  return records.map(e=>e.data.usage)
}

const help=`node pricing/cli.mjs RATE BEFORE [AFTER] [--ttl=5m|--ttl=1h]
RATE: preset or @path/to/rates.json
BEFORE / AFTER: session:ID, usage JSONL, JSON array file, session.v4.jsonl.zstd, or inline JSON
Example: node pricing/cli.mjs deepseek-flash:peak '{"input":100000,"read":90000,"output":1000}'
One fixed tariff per comparison. DSH includes recorded assistant and summary usage only.
--list shows offline prices per million tokens.`
try{
  const args=process.argv.slice(2)
  if(args[0]==='--list')console.log(JSON.stringify({asOf,rates},null,2))
  else if(!args.length||args[0]==='--help')console.log(help)
  else{
    const ttl=args.at(-1).startsWith('--ttl=')?args.pop().slice(6):undefined
    if(![2,3].includes(args.length)||![undefined,'1h','5m'].includes(ttl))throw Error(help)
    const [id,before,after]=args
    const custom=id.startsWith('@')
    const rate=custom?parse(readFileSync(id.slice(1),'utf8')):rates[id]
    const result=after===undefined?estimate(rate,load(before),ttl):compare(rate,load(before),load(after),ttl)
    console.log(JSON.stringify({tariff:custom?'custom':id,asOf:custom?undefined:asOf,ttl,...result},null,2))
  }
}catch(e){
  console.error(e.code??e.message)
  process.exitCode=1
}
