import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {pathToFileURL} from 'node:url'
import {Archive,preview} from '../storage/archive.ts'
import {seeds} from '../eval/fixtures.mjs'

const scope={workspace:'local',branch:'branch',session:'test',grant:'permission-v1'}
const body='中文\nline 2\n🧑‍🔬\n'
const sample=seeds()[0].sample
const live={live:true,canRecall:()=>true}
function setup(t,opt={}){
  const db=new Archive(':memory:',opt)
  t.after(()=>db.close())
  return db
}
test('SQLite cold reopen, partial recall, expiry and sweep',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ep-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  let now=100
  const opt={clock:()=>now}
  const file=join(dir,'test.sqlite')
  const first=new Archive(file,opt)
  const id=await first.put(scope,'call',body,100)
  first.close()
  const next=new Archive(file,opt)
  try{
    assert.equal(await next.read(scope,id),body)
    assert.equal(await next.read(scope,id,{first:2,last:3}),'line 2\n🧑‍🔬')
    assert.equal(await next.read(scope,id,{first:1,last:5}),null)
    now=200
    assert.equal(await next.read(scope,id),null)
    assert.equal(next.sweep(),1)
  }finally{next.close()}
})
test('scope and revocation have precedence over a live cache',async t=>{
  let reads=0
  const db=setup(t,{cache:{get:async()=>{reads++;return body},del:async()=>{throw Error('offline')}}})
  const id=await db.put(scope,'call',body,5000)
  for(const k of Object.keys(scope)){
    const wrong={...scope,[k]:'other'}
    assert.equal(await db.read(wrong,id),null)
    assert.equal(await db.revoke(wrong,id),0)
  }
  assert.equal(reads,0)
  assert.equal(await db.read(scope,id),body)
  assert.equal(await db.revoke(scope,id),1)
  assert.equal(await db.read(scope,id),null)
  assert.equal(reads,1)
})
test('invalid, unavailable and timed-out cache fall back to canonical copy',async t=>{
  for(const get of [async()=>body+'extra',async()=>{throw Error('offline')},()=>new Promise(()=>{})]){
    const db=setup(t,{cache:{get,set:async()=>{}},cacheTimeoutMs:10})
    const id=await db.put(scope,'call',body,5000)
    assert.equal(await db.read(scope,id),body)
    assert.equal(db.stats.invalid+db.stats.cacheError,1)
    assert.equal(db.stats.archiveReads,1)
  }
})
test('a revocation while awaiting a cache hit cannot escape',async t=>{
  let resolve
  const db=setup(t,{cache:{get:()=>new Promise(r=>resolve=r),del:async()=>{}}})
  const id=await db.put(scope,'call',body,5000)
  const pending=db.read(scope,id)
  await db.revoke(scope,id)
  resolve(body)
  assert.equal(await pending,null)
})
test('observation and missing capability never write',async t=>{
  let calls=0
  const db=setup(t,{spill:{saveText:async()=>{calls++;throw Error()}}})
  assert.equal((await preview(db,scope,sample)).reason,'observe')
  assert.equal((await preview(db,scope,sample,{live:true})).reason,'no_recovery')
  assert.equal(calls,0)
  assert.equal((await preview(db,scope,sample,live)).text,sample.text)
  assert.equal(calls,1)
})
test('spill missing, mismatched or denied returns original',async t=>{
  for(const readText of [async()=>body,async()=>{throw Error('Permission denied')}]){
    const spill={saveText:async({content})=>({locator:'test',bytes:Buffer.byteLength(content)}),readText}
    const db=setup(t,{spill})
    const p=await preview(db,scope,sample,live)
    assert.equal(p.action,'keep')
    assert.equal(p.text,sample.text)
  }
})
test('verified preview is recoverable and rechecks permission before ready',async t=>{
  const db=setup(t)
  const p=await preview(db,scope,sample,live)
  assert.equal(p.action,'ready')
  assert.ok(p.text.includes(p.reference))
  assert.equal(await db.read(scope,p.reference),sample.text)
  let allowed=1
  const denied=await preview(db,scope,sample,{live:true,canRecall:()=>allowed-->0})
  assert.equal(denied.action,'keep')
})
test('concurrent WAL writers stay recoverable and closed archive fails open',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ep-wal-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=join(dir,'shared.sqlite')
  const a=new Archive(file), b=new Archive(file)
  try{
    const jobs=Array.from({length:12},(_,i)=>preview(i%2?a:b,scope,{...sample,id:'call-'+i},live))
    const results=await Promise.all(jobs)
    for(const r of results){
      assert.equal(r.action,'ready')
      assert.equal(await (r.source.endsWith('0')?b:a).read(scope,r.reference),sample.text)
    }
  }finally{a.close();b.close()}
  const failed=await preview(a,scope,sample,live)
  assert.equal(failed.action,'keep')
  assert.equal(failed.reason,'verification_failed')
  assert.equal(failed.text,sample.text)
})
test('multi-process WAL writers survive abrupt kill and verify intact',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ep-mp-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=join(dir,'mp.sqlite')
  const mod=pathToFileURL(new URL('../dist/storage/archive.js',import.meta.url).pathname).href
  const worker=(id,count,holdOpen)=>`
    import {Archive,preview} from ${JSON.stringify(mod)};
    const db=new Archive(${JSON.stringify(file)});
    const scope=${JSON.stringify(scope)};
    const text=${JSON.stringify(sample.text)};
    for(let i=0;i<${count};i++){
      const r=await preview(db,scope,{...${JSON.stringify(sample)},id:'p${id}-'+i,text},{live:true,canRecall:()=>true});
      if(r.action==='ready')console.log(r.reference);
    }
    if(${holdOpen}){console.log('READY_KILL');await new Promise(()=>{})}
    db.close();`
  const runChild=(code,killOnReady=false)=>new Promise((resolve,reject)=>{
    const refs=[], child=spawn(process.execPath,['--input-type=module','-e',code],{stdio:['ignore','pipe','pipe']})
    let buf='', err='', killed=false
    child.stdout.on('data',d=>{
      buf+=d.toString()
      const lines=buf.split('\n'); buf=lines.pop()??''
      for(const line of lines){
        const s=line.trim()
        if(s==='READY_KILL'&&killOnReady&&!killed){killed=true;child.kill(process.platform==='win32'?undefined:'SIGKILL')}
        else if(/^[a-f0-9-]{36}$/.test(s))refs.push(s)
      }
    })
    child.stderr.on('data',d=>err+=d.toString())
    child.on('error',reject)
    child.on('close',code=>resolve({code,refs,err,killed}))
  })
  const [w1,w2,victim]=await Promise.all([
    runChild(worker('a',6,false)),
    runChild(worker('b',6,false)),
    runChild(worker('k',4,true),true)
  ])
  assert.equal(w1.code,0,w1.err)
  assert.equal(w2.code,0,w2.err)
  assert.equal(victim.killed,true)
  const check=new Archive(file)
  try{
    const all=[...w1.refs,...w2.refs,...victim.refs]
    assert.ok(all.length>=16,'expected all committed references from workers and pre-kill writes')
    for(const ref of all)assert.equal(await check.read(scope,ref),sample.text)
    const after=await preview(check,scope,{...sample,id:'post-kill'},live)
    assert.equal(after.action,'ready')
    assert.equal(await check.read(scope,after.reference),sample.text)
  }finally{check.close()}
})
