import {rates,estimate} from '../pricing/index.mjs'

// Compare one fresh input saving with one extra call at the observed mix.
// No prediction of future turns, changes to existing prefixes or stored usage.
export function decide(rateId,usage,original,preview){
  if(!Object.hasOwn(rates,rateId)||!Number.isSafeInteger(usage?.cacheReadTokens)||
    !Number.isSafeInteger(usage.inputTokens)||!Number.isSafeInteger(usage.outputTokens)||
    !Number.isSafeInteger(original)||!Number.isSafeInteger(preview)||original<0||preview<0)
    return 'unknown'
  const rate=rates[rateId]
  try{
    const replay=estimate(rate,[usage]).total
    if(!replay)return 'unknown'
    const saved=(original-preview)*rate.input/1e6
    return saved>replay?'admitted':'margin'
  }catch{
    // Inconsistent token totals or an unknown write lifetime.
    return 'unknown'
  }
}
