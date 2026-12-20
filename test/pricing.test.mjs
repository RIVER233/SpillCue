import test from 'node:test'
import assert from 'node:assert/strict'
import {rates,estimate,compare,normalize} from '../pricing/index.mjs'
const peak=rates['deepseek-flash:peak']
test('DeepSeek hit is part of input and loss of hits can reverse savings',()=>{
  const before={prompt_tokens:100000,prompt_cache_hit_tokens:90000,prompt_cache_miss_tokens:10000,completion_tokens:1000}
  const after={input:70000,read:40000,output:1000}
  const {baseline,candidate,saved}=compare(peak,[before],[after])
  assert.equal(baseline.total,0.0316)
  assert.equal(candidate.total,0.0696)
  assert.equal(saved,-0.038)
  assert.equal(estimate(rates['deepseek-flash:offpeak'],[before]).total,0.0158)
})
test('OpenAI and pi-ai normalize cache read and reasoning once',()=>{
  const chat={prompt_tokens:100,prompt_tokens_details:{cached_tokens:70},completion_tokens:20}
  const responses={input_tokens:100,input_tokens_details:{cached_tokens:70},output_tokens:20}
  const pi={inputTokens:30,cacheReadTokens:70,outputTokens:20,reasoningTokens:10,totalTokens:120}
  assert.deepEqual(normalize(chat),normalize({usage:responses}))
  assert.deepEqual(normalize(pi),normalize(responses))
  assert.equal(estimate(rates['gpt-5-mini'],[chat,responses,pi]).total,0.00014775)
})
test('Messages writes and reads are exclusive, lifetime is required if missing',()=>{
  const u={input_tokens:15,cache_read_input_tokens:50,cache_creation_input_tokens:35,output_tokens:10}
  assert.throws(()=>normalize(u))
  const v=normalize({...u,cache_creation:{ephemeral_5m_input_tokens:30,ephemeral_1h_input_tokens:5}})
  assert.equal(v.input,100)
  assert.equal(estimate(rates['claude-sonnet-4-6'],[v]).total,0.0003525)
  assert.equal(normalize(u,'1h').write1h,35)
  assert.equal(normalize({inputTokens:1,outputTokens:0,cacheWriteTokens:5},'5m').input,6)
  assert.throws(()=>estimate(peak,[v]))
})
test('invalid, inconsistent or missing counts and tariffs are rejected',()=>{
  for(const row of [{input:4,output:1,read:5},{input:1.1,output:2},{input:2,output:-1},
      {inputTokens:5,cacheReadTokens:3,outputTokens:0,totalTokens:5},
      {prompt_tokens:30,prompt_cache_miss_tokens:1,completion_tokens:5},{input:0},
      {input:3,cached:2,output:0},{input:1,output:0,write5m:1,read:1}]){
    assert.throws(()=>estimate(peak,[row]))
  }
  assert.throws(()=>estimate(peak,[]))
  assert.throws(()=>estimate(undefined,[{input:1,output:2}]))
  const zero={input:0,output:0}
  assert.equal(compare(peak,[zero],[zero]).savedPercent,null)
})
