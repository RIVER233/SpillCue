import {createServer} from 'node:http'
import {once} from 'node:events'
import {spawn} from 'node:child_process'
import {mkdtemp,writeFile,mkdir,rm,stat} from 'node:fs/promises'
import {join,dirname,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
const base=await mkdtemp(join(tmpdir(),'spillcue-pi-'))
const home=join(base,'agent'),store=join(base,'store'),cwd=join(base,'project')
for(const dir of [home,cwd])await mkdir(dir)
const log='job progress complete\n'.repeat(300)+'UNSEEN_0391\nFAILED cart\n Expected: A\n Received: B\n Condition: discount'
const bash={name:'bash',input:{command:'cat fixture.log'}}
await writeFile(join(cwd,'fixture.log'),log)
let requests,commands
const server=createServer(async(req,res)=>{
  const chunks=[]
  for await(const c of req)chunks.push(c)
  if(req.method!=='POST'||!req.url.split('?')[0].endsWith('/messages')){res.writeHead(404);res.end();return}
  const payload=JSON.parse(Buffer.concat(chunks))
  const command=commands[requests.length]
  requests.push(payload)
  const id='test_'+requests.length+'_'+Math.random().toString(36).slice(2)
  res.writeHead(200,{'content-type':'text/event-stream'})
  function send(type,body={}){res.write('event: '+type+'\ndata: '+JSON.stringify({type,...body})+'\n\n')}
  send('message_start',{message:{id:'msg_'+id,role:'assistant',type:'message',content:[],model:payload.model,usage:{input_tokens:100,output_tokens:0}}})
  send('content_block_start',{index:0,content_block:command?{type:'tool_use',name:command.name,id,input:{}}:{type:'text',text:''}})
  send('content_block_delta',{index:0,delta:command?{type:'input_json_delta',partial_json:JSON.stringify(command.input)}:{type:'text_delta',text:'OK'}})
  send('content_block_stop',{index:0})
  send('message_delta',{delta:{stop_reason:command?'tool_use':'end_turn',stop_sequence:null},usage:{output_tokens:20}})
  send('message_stop')
  res.end()
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const provider={baseUrl:'http://127.0.0.1:'+server.address().port,api:'anthropic-messages',apiKey:'local-only',
  models:[{id:'stub',name:'stub',contextWindow:128000,maxTokens:2048}]}
await writeFile(join(home,'models.json'),JSON.stringify({providers:{fixture:provider}}))
async function run(mode,steps,name,tools){
  requests=[];commands=steps
  const session=join(base,name+'.jsonl')
  const args=[resolve(import.meta.dirname,'../cli.mjs'),'pi','--'+mode,'-ne','--no-approve','--provider','fixture','--model','stub','--session',session]
  if(tools)args.push('--tools',tools)
  const child=spawn(process.execPath,[...args,'-p','Check this log'],{cwd,env:{
    PATH:[dirname(process.execPath),process.env.PI_BIN,'/usr/bin','/bin'].filter(Boolean).join(':'),
    HOME:base,PI_CODING_AGENT_DIR:home,PI_OFFLINE:'1',SPILLCUE_HOME:store,LANG:'C.UTF-8',NO_PROXY:'127.0.0.1,localhost'
  },timeout:25000})
  child.stdin.end()
  let err='',out=''
  child.stdout.on('data',x=>out+=x)
  child.stderr.on('data',x=>err+=x)
  const [code]=await once(child,'close')
  if(code!==0||requests.length!==steps.length+1)throw Error('Pi exit '+code+' '+err.slice(-700)+' '+out.slice(-300))
  const results=requests.at(-1).messages.flatMap(m=>m.content).filter(b=>b.type==='tool_result')
  const last=results.at(-1)
  return {err,text:typeof last.content==='string'?last.content:last.content.map(x=>x.text).join('\n'),
    tools:requests[0].tools.map(t=>t.name),failed:last.is_error}
}
try{
  const observe=await run('observe',[bash],'observe')
  assert.equal(observe.text,log)
  assert.equal(observe.tools.includes('spillcue_recall'),false)
  assert.match(observe.err,/"candidates":1/)
  await assert.rejects(stat(store),{code:'ENOENT'})
  const disabled=await run('on',[bash],'disabled','bash')
  assert.equal(disabled.text,log)
  await assert.rejects(stat(store),{code:'ENOENT'})
  const live=await run('on',[bash],'live')
  assert.ok(live.tools.includes('spillcue_recall'))
  assert.ok(live.text.endsWith(log.slice(log.indexOf('FAILED cart'))))
  assert.ok(!JSON.stringify(requests.at(-1).messages).includes('UNSEEN_0391'))
  const ref=live.text.match(/recall ([0-9a-f-]{36})\]/)?.[1]
  assert.ok(ref)
  const recall={name:'spillcue_recall',input:{ref,first:301,last:301}}
  const resumed=await run('recover',[recall],'live')
  assert.ok(!JSON.stringify(requests[0].messages).includes('UNSEEN_0391'))
  assert.ok(resumed.text.endsWith('UNSEEN_0391'))
  const foreign=await run('recover',[recall],'foreign')
  assert.ok(foreign.failed&&!foreign.text.includes('UNSEEN_0391'))
  console.log(JSON.stringify({node:process.version,invocations:5,originalBytes:Buffer.byteLength(log),
    previewBytes:Buffer.byteLength(live.text),observeUntouched:true,hiddenRecallPreserved:true,
    omittedBeforeRecall:true,resumedRecall:true,otherSessionBlocked:true},null,2))
}finally{
  server.close()
  await rm(base,{recursive:true,force:true})
}
