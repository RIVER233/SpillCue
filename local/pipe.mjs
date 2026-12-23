import {parseArgs} from 'node:util'
import {randomUUID} from 'node:crypto'
import {preview} from '../dist/storage/archive.js'
import {keep} from '../dist/core/index.js'
import {openLocal,checkRange,ttlMs,maxBytes} from './store.mjs'

async function stdin(){
  const chunks=[]
  let n=0
  for await(const chunk of process.stdin){
    n+=chunk.length
    if(n>maxBytes)throw Error('Input exceeds 4 MiB')
    chunks.push(chunk)
  }
  const bytes=Buffer.concat(chunks)
  // Windows PowerShell redirects use UTF-16 with a BOM by default. Keep the
  // BOM as text, like the UTF-8 path, and let matching ignore it.
  if(bytes.length>=2&&bytes[0]===0xff&&bytes[1]===0xfe)
    return new TextDecoder('utf-16le',{fatal:true,ignoreBOM:true}).decode(bytes)
  if(bytes.length>=2&&bytes[0]===0xfe&&bytes[1]===0xff)
    return new TextDecoder('utf-16be',{fatal:true,ignoreBOM:true}).decode(bytes)
  return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
}

export async function run(cmd,args){
  const options={session:{type:'string'}}
  const read=cmd==='recall'
  if(!read)Object.assign(options,{budget:{type:'string',default:'4000'},focus:{type:'string'},
    kind:{type:'string',default:'shell'},json:{type:'boolean'}})
  const {values:v,positionals}=parseArgs({args,options,allowPositionals:read})
  if(!v.session?.trim()||v.session.length>200)throw Error('Supply --session ID')
  const scope={workspace:process.cwd(),session:v.session,branch:'stdin',grant:'local-cli'}
  let db
  try{
    if(read){
      const [ref,a,b]=positionals
      const first=Number(a),last=Number(b)
      if(positionals.length!==3||!checkRange(ref,first,last))throw Error('Expected REF FIRST LAST (1–80 lines)')
      db=openLocal('cli')
      const text=await db.read(scope,ref,{first,last})
      if(text==null)throw Error('No verified result for this session, working directory and range')
      process.stdout.write(text)
      return
    }
    const budget=Number(v.budget)
    if(!Number.isInteger(budget)||budget<512||budget>8000||!['shell','markdown'].includes(v.kind)||
      (v.focus!==undefined&&!v.focus.trim()))throw Error('Expected shell or markdown, a 512–8000 byte budget and a nonempty focus if supplied')
    const text=await stdin()
    const id=randomUUID()
    const input={id,kind:v.kind,text,budget,status:'ok',complete:true,
      focus:{intent:v.focus?'diagnose':'preview',target:v.focus,epoch:v.session,revision:id}}
    let result
    if(Buffer.byteLength(text)<=budget)result=keep(input,'within_budget')
    else try{
      db=openLocal('cli')
      result=await preview(db,scope,input,{live:true,canRecall:()=>true,ttlMs})
    }catch{result=keep(input,'archive_unavailable')}
    if(!v.json&&['archive_unavailable','verification_failed'].includes(result.reason))
      console.error('SpillCue could not verify storage. Returning the original input.')
    process.stdout.write(v.json?JSON.stringify(result)+'\n':result.text)
  }finally{db?.close()}
}
