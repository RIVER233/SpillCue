// Run after build. Optional argument is another build's dist directory.
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'
const load=dir=>import(pathToFileURL(resolve(dir,'storage/archive.js')).href)
const current=await load('dist')
const builds=process.argv[2]?{before:await load(process.argv[2]),after:current}:{current}
const scope={session:'s',branch:'r',workspace:'w',grant:'g'}
const target='FAILED cart\n Expected: 1\n Received: 2'
const text='background task completed\n'.repeat(20000)+target
const input={text,id:'t',kind:'shell',status:'ok',complete:true,budget:4000,
  focus:{intent:'preview',revision:'1',epoch:'1'}}
const tests={}
for(const [key,{Archive,preview}] of Object.entries(builds)){
  const db=new Archive(':memory:')
  const id=await db.put(scope,'r',text,600000)
  tests[key]={
    async preview(){
      const p=await preview(db,scope,input,{live:true,canRecall:()=>true})
      assert.equal(p.action,'ready')
      assert.ok(p.text.endsWith(target))
      await db.revoke(scope,p.reference)
    },
    async recall(){
      assert.equal(await db.read(scope,id,{first:20001,last:20003}),target)
    },close(){db.close()}
  }
}
const result={bytes:Buffer.byteLength(text),samples:60,unit:'ms'}
for(const op of ['preview','recall']){
  const keys=Object.keys(tests)
  const timings=Object.fromEntries(keys.map(k=>[k,[]]))
  for(let i=-10;i<result.samples;i++){
    for(const key of keys.reverse()){
      const t=performance.now()
      await tests[key][op]()
      if(i>=0)timings[key].push(performance.now()-t)
    }
  }
  result[op]={}
  for(const [k,t] of Object.entries(timings)){
    t.sort((a,b)=>a-b)
    const pct=p=>Number(t[Math.ceil(t.length*p)-1].toFixed(3))
    result[op][k]={p50:pct(.5),p95:pct(.95)}
  }
}
for(const t of Object.values(tests))t.close()
console.log(JSON.stringify(result,null,2))
