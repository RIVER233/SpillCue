import {seeds,paired,dense,crowded,legacyDensity} from './fixtures.mjs'
import {plan,size} from '../core/index.ts'
import {pathToFileURL} from 'node:url'
import assert from 'node:assert/strict'

export const reference='0'.repeat(36)
export function verify(sample,p){
  assert.equal(p.source,sample.id)
  assert.equal(p.bytes,size(p.text))
  const lines=sample.text.split('\n')
  if(p.action==='keep'){
    assert.equal(p.text,sample.text)
    return new Set(lines.map((_,i)=>i+1))
  }
  assert.ok(p.bytes<=sample.budget)
  const visible=new Set()
  let next=1
  const chunks=['[extract '+lines.length+' lines | recall '+reference+']']
  for(const {start,end} of p.ranges){
    assert.ok(start>=next && end>=start && end<=lines.length)
    if(start>next)chunks.push('[omit '+next+'-'+(start-1)+']')
    for(let i=start;i<=end;i++)visible.add(i)
    chunks.push(lines.slice(start-1,end).join('\n'))
    next=end+1
  }
  if(next<=lines.length)chunks.push('[omit '+next+'-'+lines.length+']')
  assert.equal(p.text,chunks.join('\n'))
  return visible
}
export function score(){
  const results={}
  for(const mode of ['original','edges','window','protect','no-focus','group']){
    const data={seedPass:0,pairQuestions:0,complete:0,replacements:0,bytes:0,before:0}
    for(const {sample,wanted,action} of seeds()){
      const p=plan(sample,reference,mode), seen=verify(sample,p)
      data.seedPass+=Number(p.action===action&&wanted.every(i=>seen.has(i)))
    }
    for(const {sample,wanted} of paired()){
      const p=plan(sample,reference,mode), seen=verify(sample,p)
      data.pairQuestions++; data.complete+=Number(wanted.every(i=>seen.has(i)))
      data.replacements+=Number(p.action==='candidate')
      data.bytes+=p.bytes;data.before+=size(sample.text)
    }
    const {sample,gold}=dense()
    const p=plan(sample,reference,mode),seen=verify(sample,p)
    data.dense={action:p.action,bytes:p.bytes,headings:gold.filter(([n])=>seen.has(n)).length,
      groups:gold.filter(g=>g.every(n=>seen.has(n))).length}
    data.focusHits=0
    data.focusReplaced=0
    for(const {sample,wanted} of crowded()){
      const p=plan(sample,reference,mode),seen=verify(sample,p)
      data.focusReplaced+=Number(p.action==='candidate')
      data.focusHits+=Number(wanted.every(i=>seen.has(i)))
    }
    const legacy=legacyDensity()
    const old=plan(legacy.sample,reference,mode),displayed=verify(legacy.sample,old)
    data.originalDense={action:old.action,bytes:old.bytes,headings:legacy.gold.filter(([n])=>displayed.has(n)).length,
      pairs:legacy.gold.filter(g=>g.every(n=>displayed.has(n))).length}
    data.originalSparse={headers:0,pairs:0,previews:0}
    for(let i=10;i<400;i+=20){
      const lines=Array.from({length:400},(_,k)=>'progress item '+k+' finished successfully')
      lines.splice(i,0,'ERROR: test failed in src/Foo.js:82','    expected blue but received green')
      const sparse={...sample,text:lines.join('\n'),focus:{...sample.focus,intent:'diagnose',target:'src/Foo.js:82'}}
      const projected=plan(sparse,reference,mode)
      const spans=verify(sparse,projected)
      data.originalSparse.headers+=Number(spans.has(i+1))
      data.originalSparse.pairs+=Number(spans.has(i+1)&&spans.has(i+2))
      data.originalSparse.previews+=Number(projected.action==='candidate')
    }
    results[mode]=data
  }
  return results
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(score(),null,2))
