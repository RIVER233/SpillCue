import {test} from 'node:test'
import assert from 'node:assert/strict'
import {input,seeds,dense,crowded} from '../eval/fixtures.mjs'
import {verify,reference,score} from '../eval/score.mjs'
import {plan,batch} from '../core/index.ts'

for(const {sample,wanted,action} of seeds())test('seed '+sample.id,()=>{
  const result=plan(sample,reference)
  assert.equal(result.action,action)
  const visible=verify(sample,result)
  for(const n of wanted)assert.ok(visible.has(n))
  assert.deepEqual(plan(sample,reference),result)
})
test('UTF-8, combining marks, CRLF, no broken markers or split spans',()=>{
  const sample=input(['neutral '.repeat(100),'FAILED 例子\r',' Expected: 🧑‍🔬e\u0301\r',' Received: 小\r','a'.repeat(1000)],
    {focus:{intent:'diagnose',epoch:'e',revision:'v',target:'例子'}})
  for(let budget=60;budget<=320;budget++){
    const q={...sample,budget}
    const p=plan(q,reference)
    const visible=verify(q,p)
    if(budget===320)assert.equal(p.action,'candidate')
    assert.ok(visible.has(2)&&visible.has(3)&&visible.has(4))
    assert.equal(p.bytes,Buffer.byteLength(p.text))
  }
})
test('cannot use ambiguous suffix or stale scope',()=>{
  const x=input(['FAILED a/foo','PASSED b/foo','q'.repeat(1024)],{focus:{intent:'diagnose',target:'foo'}})
  assert.equal(plan(x,reference).action,'keep')
  const f={intent:'lookup',epoch:'new',revision:'v',prior:{key:'a/foo',epoch:'old',revision:'v'}}
  assert.equal(plan({...x,focus:f},reference).action,'keep')
})
test('status, shapes and budget fail open',()=>{
  const s=seeds()[0].sample
  for(const extra of [{budget:60},{status:'error'},{status:'nonzero'},{complete:false},{text:'Fetched https://example.org\n'+s.text}]){
    assert.equal(plan({...s,...extra},reference).action,'keep')
  }
  assert.equal(plan(s,'id\ninvalid').action,'keep')
})
test('both comparison sides and caveat are required',()=>{
  const s=input(['VALUE x = 11 CNY',' Unless: promo','v'.repeat(1000),'VALUE x = 12 CNY'],
    {focus:{intent:'compare',target:'x'}})
  const p=plan(s,reference)
  assert.equal(p.action,'candidate')
  assert.deepEqual([...verify(s,p)],[1,2,4])
})
test('controlled focus ablation and fixed dense regression',()=>{
  const {group:g,'no-focus':off}=score()
  assert.deepEqual(g.originalSparse,{headers:20,pairs:20,previews:20})
  assert.equal(g.complete,40)
  assert.equal(g.replacements,40)
  assert.equal(g.focusHits,20)
  assert.ok(g.focusHits>off.focusHits)
  assert.ok(g.originalDense.action==='candidate'&&g.originalDense.headings>=51&&g.originalDense.pairs>=14)
  const [a,b]=crowded()
  assert.equal(a.sample.text,b.sample.text)
  assert.notEqual(plan(a.sample,reference).text,plan(b.sample,reference).text)
})
test('batch redistributes or explicitly declines; exact enumeration cannot drop rows',()=>{
  const a=dense().sample,b={...a,id:'other'}
  const p=batch([a,b],[reference,reference],6000)
  assert.ok(p.fits&&p.total<=6000)
  assert.equal(batch([a,b],[reference,reference],32).fits,false)
  assert.equal(plan({...a,focus:{...a.focus,intent:'enumerate'},budget:520},reference).action,'keep')
})
test('scoring rejects mixed source or invented evidence',()=>{
  const s=seeds()[0].sample,p=plan(s,reference)
  assert.throws(()=>verify(s,{...p,source:'other'}))
  assert.throws(()=>verify(s,{...p,text:p.text.replace('17','11')}))
})

import {RecentTargets} from '../core/history.ts'
test('prior targets respect task, branch, authorization, revision, history and revocation',()=>{
  const index=new RecentTargets()
  const p={workspace:'w',session:'s',agent:'a',branch:'main',grant:'v1'}
  const f={epoch:'cart',revision:'r1',intent:'lookup'}
  index.remember(p,{...f,key:'cart',turn:1,seq:2})
  assert.equal(index.resolve(p,f,3,6).prior.key,'cart')
  for(const key of Object.keys(p))assert.equal(index.resolve({...p,[key]:'new'},f,3,6).prior,undefined)
  for(const key of ['epoch','revision','target','toolTarget'])assert.equal(index.resolve(p,{...f,[key]:'new'},3,6).prior,undefined)
  for(const [turn,seq] of [[5,6],[3,2],[1,6]])assert.equal(index.resolve(p,f,turn,seq).prior,undefined)
  index.clear(p)
  assert.equal(index.resolve(p,f,3,6).prior,undefined)
})
