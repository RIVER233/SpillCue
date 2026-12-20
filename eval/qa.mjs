// Offline scoring for a single, controlled Bash task. No provider calls.
import {readFileSync} from 'node:fs'
import {rates,compare} from '../pricing/index.mjs'

const log=Array.from({length:260},(_,i)=>'worker progress '+(i+1)+' completed')
log[155]='OMITTED_EVIDENCE_7294'
log[249]='FAILED tests/cart.py::test_total'
log[250]=' Expected: 120 CNY'
log[251]=' Received: 100 CNY'
log[252]=' Condition: coupon applied'

const answer={test:log[249].slice(7),expected:'120 CNY',received:'100 CNY',condition:'coupon applied',line156:log[155]}
function read(file){
  const rows=readFileSync(file,'utf8').trim().split(/\r?\n/).map(s=>JSON.parse(s))
  const last=rows.at(-1)
  if(rows.filter(r=>r.type==='session').length!==1||last?.type!=='final'||last.reason?.kind!=='completed'||
     !last.sessionId||last.sessionId!==rows[0].sessionId)throw Error('run')
  const calls=rows.filter(r=>r.type==='tool_call')
  const bash=calls.filter(c=>c.tool==='bash')
  if(bash.length!==1||bash[0].input?.command!=='cat case.log'||calls.some(c=>!['bash','evidence_recall'].includes(c.tool)))throw Error('protocol')
  const result=rows.find(r=>r.type==='tool_result'&&r.callId===bash[0].callId)
  if(result?.status!=='completed'||result.result?.trimEnd()!==log.join('\n'))throw Error('fixture')
  const usage=rows.filter(r=>r.type==='status'&&r.phase==='step_end').map(r=>r.usage)
  let parsed
  try{parsed=JSON.parse(last.text.trim())}catch{}
  const correct=Object.entries(answer).filter(([k,v])=>parsed?.[k]===v).length
  return {session:last.sessionId,usage,quality:{validJSON:!!parsed&&typeof parsed==='object'&&!Array.isArray(parsed),
    correct,outOf:5,recalls:calls.filter(c=>c.tool==='evidence_recall').length}}
}
const [rate,a,b,...rest]=process.argv.slice(3)
if(rate==='fixture'&&!a){
  console.log(log.join('\n'))
}else if(!Object.hasOwn(rates,rate)||!a||!b||rest.length){
  console.error('spillcue qa fixture | spillcue qa RATE before.jsonl after.jsonl')
  process.exitCode=1
}else{
  try{
    const x=read(a),y=read(b)
    if(x.session===y.session)throw Error('repeated')
    let fees
    try{
      const {baseline,candidate,saved,savedPercent}=compare(rates[rate],x.usage,y.usage)
      fees={rate,currency:baseline.currency,before:baseline.total,after:candidate.total,saved,savedPercent}
    }catch{fees=null}
    console.log(JSON.stringify({before:x.quality,after:y.quality,stepFees:fees},null,2))
  }catch{
    console.error('需要两个不同的完整 DSH --json 会话，每次仅执行一次 cat case.log，可调用 evidence_recall。请检查测试文件和输出。')
    process.exitCode=1
  }
}
