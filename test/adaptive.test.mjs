import {decide} from '../dsh/adaptive.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'

const rate='deepseek-flash:peak'
const sample={inputTokens:100,cacheReadTokens:9900,totalTokens:10050,outputTokens:50}
test('same prompt length, different cache mix changes the decision',()=>{
  assert.equal(decide(rate,sample,3000,100),'admitted')
  assert.equal(decide(rate,{...sample,inputTokens:9900,cacheReadTokens:100},3000,100),'margin')
  assert.equal(decide(rate,sample,598,100),'margin')
  assert.equal(decide(rate,sample,599,100),'admitted')
})
test('adaptive holds originals for incomplete or inconsistent reports',()=>{
  for(const usage of [undefined,{...sample,cacheReadTokens:undefined},{...sample,totalTokens:1},
    {...sample,cacheReadTokens:-1},{...sample,cacheWriteTokens:50,totalTokens:10100}]){
    assert.equal(decide(rate,usage,30000,100),'unknown')
  }
  assert.equal(decide('missing',sample,30000,100),'unknown')
  assert.equal(decide(rate,sample,NaN,100),'unknown')
})
