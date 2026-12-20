// Standard text token rates per million. See docs/cost.md for sources and scope.
export const asOf='2026-12-21'
export const rates={
  'deepseek-flash:peak':      {currency:'CNY',input:2,read:0.04,output:8},
  'deepseek-flash:offpeak':   {currency:'CNY',input:1,read:0.02,output:4},
  'deepseek-v4-pro:peak':     {currency:'CNY',input:9,read:0.30,output:27},
  'deepseek-v4-pro:offpeak':  {currency:'CNY',input:4.5,read:0.15,output:13.5},
  'deepseek-flash:usd-peak':  {currency:'USD',input:0.30,read:0.006,output:1.20},
  'deepseek-flash:usd-offpeak':{currency:'USD',input:0.15,read:0.003,output:0.60},
  'deepseek-v4-pro:usd-peak': {currency:'USD',input:1.32,read:0.044,output:3.96},
  'deepseek-v4-pro:usd-offpeak':{currency:'USD',input:0.66,read:0.022,output:1.98},
  'gpt-5.4-mini':{currency:'USD',input:0.75,read:0.075,output:4.5},
  'gpt-5-mini':{currency:'USD',input:0.25,read:0.025,output:2},
  'gpt-4.1-mini':{currency:'USD',input:0.40,read:0.10,output:1.60},
  'claude-opus-4-6':{currency:'USD',input:5,read:0.50,write5m:6.25,write1h:10,output:25},
  'claude-sonnet-4-6':{currency:'USD',input:3,read:0.30,write5m:3.75,write1h:6,output:15},
  'claude-haiku-4-5':{currency:'USD',input:1,read:0.10,write5m:1.25,write1h:2,output:5}
}
const fields=['input','read','write5m','write1h','output']
function count(n){
  if(!Number.isSafeInteger(n)||n<0)throw Error('Expected nonnegative integer token counts')
  return n
}
function check(n,expected){
  if(n!==undefined&&count(n)!==expected)throw Error('Inconsistent token totals')
}
// Canonical input is the full prompt. DSH pi-ai and Messages report exclusive input.
export function normalize(row,ttl){
  const u=row.usage??row
  let input,output,read=0,write5m=0,write1h=0
  if('inputTokens' in u || 'cache_creation_input_tokens' in u ||
     'cache_read_input_tokens' in u || 'cache_creation' in u){
    const pi='inputTokens' in u
    read=count((pi?u.cacheReadTokens:u.cache_read_input_tokens)??0)
    const split=u.cache_creation
    write5m=count(split?.ephemeral_5m_input_tokens??0)
    write1h=count(split?.ephemeral_1h_input_tokens??0)
    const written=pi?u.cacheWriteTokens:u.cache_creation_input_tokens
    if(written&&!split){
      if(ttl==='5m')write5m=count(written)
      else if(ttl==='1h')write1h=count(written)
      else throw Error('Unspecified cache write lifetime. Supply --ttl=5m or --ttl=1h')
    }
    check(written,write5m+write1h)
    input=count(pi?u.inputTokens:u.input_tokens)+read+write5m+write1h
    output=count(pi?u.outputTokens:u.output_tokens)
    check(pi?u.totalTokens:u.total_tokens,input+output)
  }else if('prompt_tokens' in u || 'input_tokens' in u){
    const details=u.prompt_tokens_details??u.input_tokens_details
    if(details?.cache_write_tokens)throw Error('Separate write tariff required')
    input=count(u.prompt_tokens??u.input_tokens)
    read=count(u.prompt_cache_hit_tokens??details?.cached_tokens??0)
    check(details?.cached_tokens,read)
    check(u.prompt_cache_miss_tokens,input-read)
    output=count(u.completion_tokens??u.output_tokens)
    check(u.total_tokens,input+output)
  }else{
    if(Object.keys(u).some(k=>!fields.includes(k)))throw Error('Unexpected token field')
    ;({input,output,read=0,write5m=0,write1h=0}=u)
  }
  for(const n of [input,read,write5m,write1h,output])count(n)
  if(read+write5m+write1h>input)throw Error('Cache counts exceed total input')
  return {input,read,write5m,write1h,output}
}
export function estimate(rate,rows,ttl){
  if(!rate||!['CNY','USD'].includes(rate.currency))throw Error('Unknown rate or currency')
  const tokens={input:0,read:0,write5m:0,write1h:0,output:0}
  let calls=0
  for(const row of rows){
    const usage=normalize(row,ttl)
    for(const k of fields)tokens[k]=count(tokens[k]+usage[k])
    calls++
  }
  if(!calls)throw Error('No usage records')
  const uncached=tokens.input-tokens.read-tokens.write5m-tokens.write1h
  const costs={}
  let total=0n
  for(const key of fields){
    const n=key==='input'?uncached:tokens[key]
    const value=rate[key]??(n===0?0:undefined)
    // Integer nano-units for all shipped tariffs.
    const units=Math.round(value*1000)
    if(typeof value!=='number'||!Number.isSafeInteger(units)||units<0||units/1000!==value)
      throw Error('Missing or invalid rate for '+key)
    const amount=BigInt(n)*BigInt(units)
    total+=amount
    costs[key]=Number(amount)/1e9
  }
  return {currency:rate.currency,calls,tokens,uncached,costs,total:Number(total)/1e9}
}
export function compare(rate,before,after,ttl){
  const baseline=estimate(rate,before,ttl),candidate=estimate(rate,after,ttl)
  const saved=Number((baseline.total-candidate.total).toFixed(9))
  return {baseline,candidate,saved,savedPercent:baseline.total?Number((100*saved/baseline.total).toFixed(3)):null}
}
