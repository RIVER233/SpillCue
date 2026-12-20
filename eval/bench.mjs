import {mkdtemp,rm,readFile,stat,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {redisCache,spillFiles} from '../storage/connectors.ts'
import {Archive} from '../storage/archive.ts'
import assert from 'node:assert/strict'

export async function redisServer(dir,bin){
  const {createClient}=await import('@redis/client')
  const path=join(dir,'redis.sock')
  const proc=spawn(bin,['--bind','127.0.0.1','--port','0','--unixsocket',path,
    '--unixsocketperm','700','--save','','--appendonly','no','--dir',dir],{stdio:'ignore'})
  const stopped=once(proc,'close').catch(()=>null)
  const client=createClient({socket:{path,reconnectStrategy:false,connectTimeout:1000},disableOfflineQueue:true})
  client.on('error',()=>{})
  async function close(){
    if(client.isOpen)await client.disconnect().catch(()=>{})
    if(proc.exitCode===null)proc.kill('SIGTERM')
    await stopped
  }
  try{
    for(let i=0;i<100;i++){
      if(await stat(path).catch(()=>false))break
      await sleep(20)
    }
    await client.connect()
    const cache=redisCache(client)
    return {cache,close,version:(await client.info('server')).match(/redis_version:([\d.]+)/)[1]}
  }catch(error){await close();throw error}
}

async function footprint(dir){
  let total=0
  for(const file of await readdir(dir,{withFileTypes:true})){
    const full=join(dir,file.name)
    if(file.isDirectory())total+=await footprint(full)
    else if(file.isFile())total+=(await stat(full)).size
  }
  return total
}
function timing(values){
  values.sort((a,b)=>a-b)
  return {n:values.length,p50ms:+values[Math.ceil(values.length*.5)-1].toFixed(3),
    p95ms:+values[Math.ceil(values.length*.95)-1].toFixed(3)}
}
const scope={workspace:'fixture',session:'a',branch:'main',grant:'v1'}
async function measure(dir,backend,opt){
  let archive=new Archive(join(dir,'data.db'),opt)
  const times=[]
  let verified=0,denied=0
  const cases=[]
  try{
    for(const bytes of [8192,65536,524288]){
      const write=[],first=[],hot=[]
      const text='0123456789abcdef'.repeat(3)+'abcdefghijklmno\n'
      const body=text.repeat(bytes/64)
      for(let i=-3;i<30;i++){
        const value=String(i+10).padStart(2,'0')+body.slice(2)
        const start=performance.now()
        const id=await archive.put(scope,'job'+i,value,600000)
        const after=performance.now()
        const a=await archive.read(scope,id)
        const warm=performance.now()
        const b=await archive.read(scope,id)
        const end=performance.now()
        assert.equal(a===value && b===value,true)
        if(i<0){await archive.revoke(scope,id);continue}
        write.push(after-start); first.push(warm-after); hot.push(end-warm)
        assert.equal(await archive.read({...scope,branch:'other'},id),null)
        verified+=2;denied++
        cases.push({id,value})
      }
      times.push({bytes,write:timing(write),firstRead:timing(first),repeatRead:timing(hot)})
    }
    const metrics={...archive.stats}
    archive.close()
    // Reopen without the cache. Every record must survive total cache loss.
    archive=new Archive(join(dir,'data.db'),{spill:opt.spill})
    for(const {id,value} of cases)assert.equal(await archive.read(scope,id)===value,true)
    assert.equal(await archive.revoke(scope,cases[0].id),1)
    assert.equal(await archive.read(scope,cases[0].id),null)
    archive.close()
    archive=null
    return {backend,times,metrics,verified,denied,verifiedAfterReopen:cases.length,
      filesBytesAfterClose:await footprint(dir)}
  }finally{archive?.close()}
}

const temp=await mkdtemp(join(tmpdir(),'prune-bench-'))
let server
try{
  const out={node:process.version,platform:process.platform,sqlite:process.versions.sqlite,results:[]}
  let writer
  if(process.env.DSH_DIR){
    const base=resolve(process.env.DSH_DIR,'node_modules/@deepseek-ai/dsh-spill-local')
    writer=(await import(pathToFileURL(join(base,'lib/index.js')))).saveTextFile
    out.dsh=JSON.parse(await readFile(join(base,'package.json'),'utf8')).version
  }
  if(process.env.REDIS_SERVER){
    server=await redisServer(temp,resolve(process.env.REDIS_SERVER))
    out.redis=server.version
  }
  const reverse=process.env.REVERSE==='1'
  for(const useSpill of writer?[reverse,!reverse]:[false]){
    for(const cached of server?[reverse,!reverse]:[false]){
      const root=await mkdtemp(join(temp,'case-'))
      const spill=useSpill?spillFiles(root,writer):undefined
      const name=(useSpill?'dsh+index':'sqlite')+(cached?'+redis':'')
      out.results.push(await measure(root,name,{spill,cache:cached?server.cache:undefined}))
    }
  }
  if(server){
    const store=new Archive(':memory:',{cache:server.cache})
    try{
      const text='synthetic cache disconnect'
      const id=await store.put(scope,'offline',text,5000)
      assert.equal(await store.read(scope,id),text)
      await server.close()
      server=null
      assert.equal(await store.read(scope,id),text)
      assert.ok(store.stats.cacheError>0)
      out.cacheDisconnectFallback=true
    }finally{store.close()}
  }
  console.log(JSON.stringify(out,null,2))
}finally{
  if(server)await server.close()
  await rm(temp,{recursive:true,force:true})
}
