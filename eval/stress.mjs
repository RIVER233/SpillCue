// Post-build stress test. Synthetic variants of six patterns, not a model trial.
import {input} from './fixtures.mjs'
import {plan} from '../core/index.ts'
import {reference,verify} from './score.mjs'
import assert from 'node:assert/strict'
const patterns=[
  key=>['FAILED '+key,' Expected: 300 ms',' Actual: 3 s',' Condition: cold start'],
  key=>['VALUE '+key+' = 64',' Unit: KiB',' Except: empty'],
  key=>['LIMIT '+key+' = enabled',' Unless: offline'],
  key=>['FAIL '+key,' Expected: 🐦',' Received: 🪶'],
  key=>['FAILED '+key,' Expected: 100',' Received: 98',' Where: stage 2'],
  key=>['VALUE '+key+' = 5.00',' Unit: 元',' Condition: 含税']
]
const scores={}
for(const mode of ['group','protect','no-focus','window','edges']){
  let tests=0,hits=0,pairs=0,replaced=0,bytes=0,original=0
  for(const format of patterns)for(const revision of [1,2,3]){
    const lines=[],truth=[]
    for(let i=0;i<145;i++){
      const key='pkg'+revision+'/job-'+i
      const group=format(key)
      truth.push({key,first:lines.length+1,count:group.length})
      lines.push(...group,'irrelevant build step '.repeat(3))
    }
    for(const budget of [2000,4000,8000]){
      let both=true
      for(const target of [truth[23+revision],truth[126-revision]]){
        const q=input(lines,{budget,focus:{intent:'lookup',epoch:'build',revision:String(revision),target:target.key}})
        const p=plan(q,reference,mode)
        const seen=verify(q,p)
        const complete=Array.from({length:target.count},(_,i)=>target.first+i).every(n=>seen.has(n))
        tests++; hits+=Number(complete); both&&=complete
        replaced+=Number(p.action==='candidate')
        bytes+=p.bytes; original+=Buffer.byteLength(q.text)
      }
      pairs+=Number(both)
    }
  }
  scores[mode]={tests,hits,pairs,replaced,bytes,original}
}
console.log(JSON.stringify(scores,null,2))
assert.equal(scores.group.hits,scores.group.tests)
assert.ok(scores.group.replaced>0)
