import { zstdDecompressSync } from 'node:zlib'
import { createServer } from 'node:http'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { join, resolve } from 'node:path'
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import assert from 'node:assert/strict'

const bin=resolve(process.env.DSH_DIR,'node_modules/@deepseek-ai/dsh/lib/bin.js')
const plugin=process.env.EP_PLUGIN?resolve(process.env.EP_PLUGIN):resolve(import.meta.dirname,'../dsh/index.mjs')
const base=await mkdtemp(join(homedir(),'.ep-test-'))
const home=join(base,'dsh'), cwd=join(base,'project'), spill=join(base,'spill')
for(const dir of [home,cwd,spill,join(base,'tmp')]) await mkdir(dir,{mode:0o700})
const log=Array.from({length:500},(_,i)=>'worker progress '+(i+1)+' completed')
log[366]='RESUME_ONLY_9038'
log[155]='OMITTED_EVIDENCE_7294'
log[249]='FAILED tests/cart.py::test_total'
log[250]=' Expected: 120 CNY'
log[251]=' Received: 100 CNY'
log[252]=' Condition: coupon applied'
await writeFile(join(cwd,'case.log'),log.join('\n')+'\n')
const bash={name:'bash',input:{command:'cat case.log; exit 1',description:'Inspect synthetic test output'}}
let syntheticUsage
let requests=[],reply,wire=[],invocations=0
const server=createServer(async(req,res)=>{
  if(req.method!=='POST'||!req.url.endsWith('/messages')){
    res.writeHead(404);res.end();return
  }
  const chunks=[]
  for await(const chunk of req) chunks.push(chunk)
  const payload=JSON.parse(Buffer.concat(chunks))
  const active=!!payload.tools?.length&&!JSON.stringify(payload.messages.at(-1)).includes('earlier <compacted-summary> block')
  if(active){requests.push(payload);wire.push(Buffer.concat(chunks).length)}
  const index=requests.length-1
  const next=active?reply[index]:null
  const command=typeof next==='function'?next(payload):next
  const use=command?.name
  const id='call_'+Math.random().toString(36).slice(2)
  res.writeHead(200,{'content-type':'text/event-stream'})
  function send(type,body={}){res.write('event: '+type+'\ndata: '+JSON.stringify({type,...body})+'\n\n')}
  send('message_start',{message:{id:'msg_'+id,role:'assistant',type:'message',content:[],model:payload.model,usage:{input_tokens:100,output_tokens:0,...syntheticUsage}}})
  send('content_block_start',{index:0,content_block:use?{type:'tool_use',name:use,id,input:{}}:{type:'text',text:''}})
  send('content_block_delta',{index:0,delta:use?{type:'input_json_delta',partial_json:JSON.stringify(command.input)}:{type:'text_delta',text:'OK'}})
  send('content_block_stop',{index:0})
  send('message_delta',{delta:{stop_reason:use?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:20}})
  send('message_stop')
  res.end()
})
server.listen(0,'127.0.0.1')
await once(server,'listening')

const blocks=p=>p.messages.flatMap(m=>m.content).filter(x=>x.type==='tool_result')
const body=b=>typeof b.content==='string'?b.content:b.content.map(x=>x.text).join('\n')
async function run(mode,commands,session,options={}){
  requests=[];wire=[];reply=commands;invocations++
  const patch=join(base,'session.patch.yml')
  const {meter,useCLI=false,fixture=false,pressure=false,prompt,approval='never',failStore=false,...rest}=options
  syntheticUsage=meter
  const config={mode,budget:4000,indexDir:join(base,'index'),audit:true,...rest}
  const rows=[{id:'session-title-llm',disabled:true},{id:'spill-local',config:{root:failStore?join(cwd,'case.log'):spill,cleanupPeriodDays:0}}]
  if(options.fixture){
    rows.push({id:'web',config:{fetchProvider:'fixture'}},{insert:[{id:'local-fetch-fixture',name:resolve(base,'fixture.mjs')}]})
  }
  if(pressure)rows.push({id:'compaction-basic',config:{thresholdRatio:0.006,retainTokens:1}})
  if(fixture)rows.push(...JSON.parse(cli('patch')))
  else if(mode!=='off')rows.push({insert:[{id:'spillcue',name:plugin,config}]})
  await writeFile(patch,JSON.stringify(rows))
  const args=[bin,'--profile','headless','--patch',patch,'--json','--approval-policy',approval]
  if(session)args.push('--session-id',session)
  args.push(prompt??'Diagnose the cart test failure. Use evidence from the tool.')
  if(useCLI)args.splice(0,5,cliPath,mode==='recover'?'recover':'run')
  const child=spawn(process.execPath,args,{cwd,env:{
    TT_NODE:process.execPath,TT_DSH:bin,PATH:join(base,'bin')+':/usr/bin:/bin',HOME:base,TMPDIR:join(base,'tmp'),LANG:'C.UTF-8',DSH_HOME:home,
    DEEPSEEK_BASE_URL:'http://127.0.0.1:'+server.address().port+'/anthropic',
    DEEPSEEK_API_KEY:'synthetic',DSH_TELEMETRY_DISABLED:'1',NO_PROXY:'127.0.0.1,localhost'
  },timeout:40000})
  let stdout='',stderr=''
  child.stdout.on('data',chunk=>stdout+=chunk)
  child.stderr.on('data',chunk=>stderr+=chunk)
  const [code]=await once(child,'close')
  if(code!==0)throw Error('DSH exit '+code+' '+stderr.slice(-1400)+' '+stdout.slice(-400))
  const events=stdout.trim().split('\n').map(line=>JSON.parse(line))
  const sessionId=events.find(e=>e.type==='session')?.sessionId
  const results=blocks(requests.at(-1)).map(body)
  assert.ok(sessionId&&events.at(-1).reason?.kind==='completed')
  assert.equal(requests.length,commands.length+1)
  return {requests,results,sessionId,events,stderr,wire}
}
const refOf=text=>text.match(/\| recall ([0-9a-f-]{36})\]/)?.[1]
const read=(ref,first=156,last=156)=>({name:'evidence_recall',input:{ref,first,last}})
const recallLatest=p=>read(refOf(body(blocks(p).at(-1))))
async function persisted(id){
  const root=join(home,'sessions')
  const file=(await readdir(root,{recursive:true})).find(f=>f.endsWith(id+'/session.v4.jsonl.zstd'))
  assert.ok(file)
  return zstdDecompressSync(await readFile(join(root,file))).toString().trim().split('\n').map(row=>JSON.parse(row))
}
async function files(){
  return (await readdir(spill,{recursive:true,withFileTypes:true})).filter(f=>f.isFile()).map(f=>join(f.parentPath,f.name))
}
function rejected(run){
  assert.ok(blocks(run.requests.at(-1)).at(-1).is_error)
  assert.ok(!run.results.at(-1).includes('OMITTED_EVIDENCE'))
}
const web={name:'web_fetch',input:{url:'https://example.org/docs'}}
await writeFile(join(base,'fixture.mjs'),"export const name='local-fetch-fixture'\nexport const inject=['web']\nexport function apply(ctx){\n  ctx.web.registerFetchProvider({id:'fixture',available:()=>true,async fetch(req){\n    return {url:'https://example.org/docs',statusCode:200,truncated:false,body:{kind:'text',\n      content:'# Guide\\nLicense overview.\\n\\n## Details\\n'+ 'Details for offline test.\\n'.repeat(320)+'UNSEEN_LINE\\n\\n## Limits\\nUse 128 units only in test mode.\\n'}}\n  }})\n}")
const cliPath=resolve(plugin,'../../cli.mjs')
function cli(...args){
  return execFileSync(process.execPath,[cliPath,...args],{encoding:'utf8',env:{HOME:base,DSH_HOME:home}})
}
await mkdir(join(base,'bin'))
await writeFile(join(base,'bin','dsh'),'#!/bin/sh\nexec "$TT_NODE" "$TT_DSH" "$@"\n',{mode:0o700})
try{
  const baseline=await run('off',[bash])
  const observed=await run('observe',[bash])
  assert.deepEqual(observed.results,baseline.results)
  assert.equal((await files()).length,0)
  assert.equal(observed.requests[0].tools.some(t=>t.name==='evidence_recall'),false)
  const live=await run('live',[bash,recallLatest])
  const original=baseline.results[0],short=live.results[0],ref=refOf(short)
  assert.ok(ref&&short.includes(log.slice(249,253).join('\n'))&&short.endsWith('[exit code: 1]'))
  assert.ok(!short.includes(log[155])&&!short.includes(log[366]))
  assert.equal(body(blocks(live.requests[1])[0]),short)
  assert.ok(live.results[1].includes('via spill')&&live.results[1].endsWith(log[155]))
  const [file]=await files()
  assert.equal((await files()).length,1)
  assert.ok(await readFile(file,'utf8')===original)
  const resumed=await run('recover',[read(ref,367,367)],live.sessionId)
  assert.equal(resumed.sessionId,live.sessionId)
  assert.equal(resumed.results[0],short)
  assert.ok(!JSON.stringify(resumed.requests[0].messages).includes(log[366]))
  assert.ok(resumed.results.at(-1).includes('via spill')&&resumed.results.at(-1).endsWith(log[366]))
  const rows=await persisted(live.sessionId)
  assert.equal(rows.filter(r=>r.type==='compaction/prune').length,1)
  const replaced=rows.find(r=>r.surfaceOp?.op==='replace')
  const src=rows.find(r=>r.seq===replaced.sourceEventSeqs[0])
  assert.equal(src.data.message.content[0].text===original,true)
  assert.equal(replaced.data.message.content[0].text,short)
  assert.equal(rows.filter(r=>r.type==='tool/call'&&r.data.name==='bash').length,1)
  const fallback={sessionFallback:true}
  const other=await run('recover',[read(ref)],undefined,fallback)
  rejected(other)
  const denied=await run('recover',[read(ref)],live.sessionId,{...fallback,approval:'ask'})
  rejected(denied)
  await writeFile(file,'synthetic corruption')
  rejected(await run('recover',[read(ref)],live.sessionId,fallback))
  await rm(file)
  rejected(await run('recover',[read(ref)],live.sessionId))
  const restored=await run('recover',[read(ref,451,451)],live.sessionId,fallback)
  assert.ok(restored.results.at(-1).includes('via session')&&restored.results.at(-1).endsWith(log[450]))
  const fail=await run('live',[bash],undefined,{failStore:true})
  assert.equal(fail.results[0]===original,true)
  const repeated=await run('live',[bash,bash])
  assert.ok(refOf(repeated.results[0])!==refOf(repeated.results[1])&&repeated.results.every(refOf))
  const followups=Array.from({length:4},(_,i)=>({name:'bash',input:{
    command:'printf step'+i,description:'Confirm synthetic step '+i}}))
  const longOff=await run('off',[bash,...followups])
  const longLive=await run('live',[bash,recallLatest,...followups])
  assert.ok(longLive.results[1].endsWith(log[155]))
  assert.deepEqual(longOff.results.slice(1),longLive.results.slice(2))
  for(const p of longLive.requests.slice(1)){
    assert.equal(body(blocks(p)[0]),longLive.results[0])
    assert.ok(!JSON.stringify(p.messages).includes(log[366]))
  }
  const expiring=await run('live',[bash],undefined,{ttlMs:1000})
  await new Promise(r=>setTimeout(r,1100))
  rejected(await run('recover',[read(refOf(expiring.results[0]))],expiring.sessionId,fallback))
  const mode='after-compact'
  const cold=await run(mode,[bash])
  assert.deepEqual(cold.results,baseline.results)
  const compressed=await run(mode,[],cold.sessionId,{pressure:true})
  const history=await persisted(compressed.sessionId)
  const summaries=history.filter(e=>e.type==='compaction/summary')
  assert.equal(summaries.length,1)
  const id=summaries[0].data.compactionId
  assert.ok(history.some(e=>e.type==='compaction/end'&&e.data.compactionId===id&&
    Number.isInteger(e.data.turn)&&!e.data.error&&!e.data.sourceCommandId))
  const warm=await run(mode,[bash,recallLatest],cold.sessionId)
  assert.ok(refOf(warm.results.at(-2)))
  assert.ok(warm.results.at(-1).includes('via spill')&&warm.results.at(-1).endsWith(log[155]))
  const check=await run(mode,[read(refOf(warm.results.at(-2)),367,367)],cold.sessionId)
  assert.ok(check.results.at(-1).includes('via spill')&&check.results.at(-1).endsWith(log[366]))
  const root=join(home,'sessions')
  const fileName=(await readdir(root,{recursive:true})).find(f=>f.endsWith(cold.sessionId+'/session.v4.jsonl.zstd'))
  const usage=JSON.parse(execFileSync(process.execPath,[
    resolve(plugin,'../../pricing/cli.mjs'),'deepseek-flash:peak',join(root,fileName)
  ],{encoding:'utf8'}))
  assert.equal(usage.calls,9)
  assert.equal(usage.tokens.input,900)
  assert.equal(usage.tokens.output,180)
  const activation={coldUntouched:true,successfulSummaries:summaries.length,
    resumedPruning:true,resumedSpill:true,syntheticUsageCalls:usage.calls}
  cli('use','observe')
  const cliObserved=await run('observe',[bash],undefined,{useCLI:true})
  assert.ok(!refOf(cliObserved.results.at(-1)))
  cli('set','bash','on')
  const cliLive=await run('live',[bash],cliObserved.sessionId,{useCLI:true})
  const bashRef=refOf(cliLive.results.at(-1))
  assert.ok(bashRef)
  cli('set','bash','off')
  const w0=await run('observe',[web],undefined,{fixture:true})
  assert.equal(w0.results.length,1)
  const webRaw=w0.results[0]
  const line=webRaw.split('\n').indexOf('UNSEEN_LINE')+1
  assert.ok(line>300&&!refOf(webRaw))
  assert.match(cli('status'),/web_fetch.*观察候选 1/)
  cli('set','webfetch','on','1200')
  const w1=await run('live',[web,bash],w0.sessionId,{fixture:true,prompt:'[focus Limits] Check limits.'})
  const snippet=w1.results.at(-2)
  const refWeb=refOf(snippet)
  assert.ok(refWeb&&snippet.includes('Use 128 units')&&!snippet.includes('UNSEEN_LINE'))
  assert.ok(snippet.includes('External web content follows.')&&snippet.includes('https://example.org/docs'))
  assert.ok(!refOf(w1.results.at(-1)))
  cli('set','webfetch','off')
  const w2=await run('off',[web],w0.sessionId,{fixture:true})
  assert.equal(w2.results.at(-1),webRaw)
  assert.ok(!w2.requests[0].tools.some(t=>t.name==='evidence_recall'))
  const webRead=await run('recover',[read(refWeb,line,line)],w0.sessionId,{useCLI:true})
  assert.ok(webRead.results.at(-1).includes('via spill')&&webRead.results.at(-1).endsWith('UNSEEN_LINE'))
  const query=JSON.parse(cli('cost','deepseek-flash:peak','session:'+w0.sessionId))
  assert.equal(query.calls,9)
  const perTool={bashViaCLI:true,webObserve:true,webEnabled:true,webOff:true,webResume:true,
    before:Buffer.byteLength(webRaw),after:Buffer.byteLength(snippet),meteredCalls:query.calls}
  cli('set','bash','adaptive','deepseek-flash:peak')
  const noMeter=await run('live',[bash],undefined,{useCLI:true})
  assert.equal(noMeter.results[0],original)
  const low=await run('live',[bash],undefined,{useCLI:true,meter:{input_tokens:19800,cache_read_input_tokens:200}})
  assert.equal(low.results[0],original)
  const high=await run('live',[bash,recallLatest],undefined,{useCLI:true,meter:{input_tokens:200,cache_read_input_tokens:19800}})
  assert.ok(refOf(high.results[0])&&high.results[1].endsWith(log[155]))
  assert.match(cli('status'),/自适应通过 1 收益不足 1 用量不足 1/)
  const adaptive={samePromptTokens:20000,highHitPruned:true,lowHitKept:true,unknownKept:true,recallVerified:true}
  await writeFile(join(cwd,'case.log'),cli('qa','fixture'))
  const qaTask={name:'bash',input:{command:'cat case.log',description:'Read synthetic fixture'}}
  cli('use','observe')
  const qaA=await run('observe',[qaTask],undefined,{useCLI:true})
  cli('set','bash','on')
  const qaB=await run('live',[qaTask,recallLatest],undefined,{useCLI:true})
  const pair=[join(base,'a.jsonl'),join(base,'b.jsonl')]
  for(const [i,sample] of [qaA,qaB].entries())
    await writeFile(pair[i],sample.events.map(r=>JSON.stringify(r)).join('\n'))
  const comparison=JSON.parse(cli('qa','deepseek-flash:peak',...pair))
  assert.equal(comparison.after.recalls,1)
  assert.equal(comparison.before.correct,0)
  assert.equal(comparison.after.correct,0)
  assert.ok(comparison.stepFees.saved<0)
  const qaVerified=true
  // A new log uses the same output for both questions. Require different complete groups.
  const many=Array.from({length:100},(_,i)=>'FAILED test'+i+'\n Expected: '+i+'\n Received: '+(i+1)+'\nworker done')
  await writeFile(join(cwd,'case.log'),many.join('\n')+'\n')
  const focusA=await run('live',[bash],undefined,{budget:800,prompt:'[focus test80] Diagnose this failure.'})
  const focusB=await run('live',[bash],undefined,{budget:800,prompt:'[focus test99] Diagnose this failure.'})
  for(const [run,desired,other] of [[focusA,80,99],[focusB,99,80]]){
    assert.ok(refOf(run.results[0]))
    assert.ok(run.results[0].includes(many[desired].split('\nworker')[0]))
    assert.ok(!run.results[0].includes(many[other].split('\nworker')[0]))
  }
  const audit=(await readFile(join(base,'index','counts.jsonl'),'utf8')).trim().split('\n').map(x=>JSON.parse(x))
  const counts={}
  for(const row of audit)for(const [k,v] of Object.entries(row)){
    assert.equal(typeof v,'number');counts[k]=(counts[k]??0)+v
  }
  assert.equal(counts.repeat,1)
  assert.equal(counts.toolSuccess,6)
  assert.equal(counts.gateResumed,2)
  assert.equal(counts.toolFailure,5)
  const sum=arr=>arr.reduce((x,y)=>x+y,0)
  const wireBytes={baseline:baseline.wire,live:live.wire,
    schemaAndOtherDelta:live.wire[0]-baseline.wire[0],
    longBaseline:longOff.wire,longLiveWithRecall:longLive.wire,
    longSaved:sum(longOff.wire)-sum(longLive.wire),
    beforeRecallSaved:sum(baseline.wire)-sum(live.wire.slice(0,2)),
    afterRecallSaved:sum(baseline.wire)-sum(live.wire)}
  console.log(JSON.stringify({dsh:JSON.parse(await readFile(resolve(bin,'../../package.json'),'utf8')).version,
    node:process.version,invocations,qaVerified,activation,adaptive,perTool,wireBytes,expiryBlocked:true,focusedPair:true,bytesBefore:Buffer.byteLength(original),bytesAfter:Buffer.byteLength(short),
    baselineEqual:true,retainedExit:true,originalLogged:true,replacementsAfterResume:1,
    sameSessionSpill:true,resumedUnseenLine:true,otherSessionBlocked:true,
    changedGrantBlocked:true,corruptBlocked:true,missingDefaultBlocked:true,
    sessionFallbackVerified:true,writeFailurePreserved:true,counts},null,2))
}finally{
  server.close()
  await rm(base,{recursive:true,force:true})
}
