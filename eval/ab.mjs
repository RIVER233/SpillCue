// 10-task real-model A/B benchmark scaffold.
// Reuses pricing/index.mjs compare() to measure actual token bills,
// recall calls, pass rate and failure ("flip") cases without inflating byte savings.
import {readFileSync} from 'node:fs'
import {rates,compare} from '../pricing/index.mjs'

export const tasks=[
  {id:'01-sparse-pytest',kind:'shell',expect:'win',note:'Single failure buried in 500+ progress lines'},
  {id:'02-dense-80-errors',kind:'shell',expect:'risk',note:'Many errors exceed 4 KB; extra recall calls possible'},
  {id:'03-python-traceback',kind:'shell',expect:'win',note:'Deep traceback with noisy build preamble'},
  {id:'04-pester-windows',kind:'shell',expect:'win',note:'Pester 5 ANSI/CRLF output with [0] failure details'},
  {id:'05-markdown-section',kind:'markdown',expect:'win',note:'Exact ## section lookup in long docs'},
  {id:'06-short-log-trap',kind:'shell',expect:'neutral',note:'Under 4 KB; must stay untouched (no overhead)'},
  {id:'07-full-read-trap',kind:'shell',expect:'loss',note:'Task requires scanning omitted progress lines; high recall cost'},
  {id:'08-focus-shift-trap',kind:'shell',expect:'risk',note:'User asks about a different test mid-session'},
  {id:'09-mixed-output-trap',kind:'shell',expect:'neutral',note:'Ambiguous/mixed content; must fail open to original'},
  {id:'10-cache-hit-trap',kind:'shell',expect:'loss',note:'Repeated prompt prefix; replacing tool result may hurt cache hits'}
]

export function summarize(rateName,beforeRows,afterRows,ttl){
  const rate=rates[rateName]
  if(!rate)throw Error('Unknown rate: '+rateName)
  const cost=compare(rate,beforeRows.map(r=>r.usage),afterRows.map(r=>r.usage),ttl)
  const passed=rows=>rows.filter(r=>r.passed).length
  const recalls=rows=>rows.reduce((n,r)=>n+(r.recalls??0),0)
  return {
    rate:rateName,currency:cost.baseline.currency,
    tasks:beforeRows.length,
    baselinePassed:passed(beforeRows),candidatePassed:passed(afterRows),
    candidateRecalls:recalls(afterRows),
    baselineTotal:cost.baseline.total,candidateTotal:cost.candidate.total,
    saved:cost.saved,savedPercent:cost.savedPercent,
    regressed:afterRows.filter((r,i)=>beforeRows[i]?.passed&&!r.passed).map(r=>r.id)
  }
}

const args=process.argv.slice(2)
if(args[0]==='--list'||args.length===0){
  console.log(JSON.stringify({tasks,usage:'node eval/ab.mjs RATE before.json after.json [--ttl=5m|1h]'},null,2))
}else{
  const [rateName,beforePath,afterPath,ttlFlag]=args
  if(!rateName||!beforePath||!afterPath)throw Error('Usage: node eval/ab.mjs RATE before.json after.json [--ttl=5m|1h]')
  const ttl=ttlFlag?.startsWith('--ttl=')?ttlFlag.slice(6):undefined
  const before=JSON.parse(readFileSync(beforePath,'utf8'))
  const after=JSON.parse(readFileSync(afterPath,'utf8'))
  if(!Array.isArray(before)||!Array.isArray(after)||before.length!==after.length||!before.length)
    throw Error('Expected matching nonempty task result arrays')
  console.log(JSON.stringify(summarize(rateName,before,after,ttl),null,2))
}
