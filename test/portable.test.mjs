import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,mkdirSync,rmSync,existsSync,writeFileSync} from 'node:fs'
import {join,resolve,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {plan} from '../dist/core/index.js'
import extension from '../pi/index.js'

function isolated(t){
  const cwd=mkdtempSync(join(tmpdir(),'spillcue-'))
  const store=join(cwd,'store')
  t.after(()=>rmSync(cwd,{recursive:true,force:true}))
  function run(args,input='',where=cwd){
    return spawnSync(process.execPath,[resolve(import.meta.dirname,'../cli.mjs'),...args],{
      input,cwd:where,encoding:'utf8',env:{HOME:cwd,PATH:dirname(process.execPath),SPILLCUE_HOME:store}
    })
  }
  return {run,cwd,store}
}
const shell='progress\n'.repeat(600)+'FAILED cart\n Expected: A\n Received: B'
const preview=['preview','--session','demo','--json']
test('pipes work without Pi or DSH, in distinct processes, scoped by cwd and session',t=>{
  const {run,cwd}=isolated(t)
  const other=join(cwd,'other');mkdirSync(other)
  const p=JSON.parse(run(preview,shell).stdout)
  assert.equal(p.action,'ready')
  assert.ok(p.text.endsWith(' Received: B'))
  const read=['recall','--session','demo',p.reference,'1','2']
  assert.equal(run(read).stdout,'progress\nprogress')
  assert.equal(run(read,'',other).status,1)
  assert.equal(run(read.map(x=>x==='demo'?'another':x)).status,1)
  assert.equal(run([...read.slice(0,5),'81']).status,1)
  assert.equal(run(read.slice(0,5)).status,1)
})
test('Markdown keeps an introduction and complete multiword target with original line offsets',t=>{
  const {run}=isolated(t)
  const text='# Local notes\nOverview\n## Background\n'+'draft\n'.repeat(800)+'## License terms\nMIT\nKeep copyright.'
  const p=JSON.parse(run([...preview,'--kind','markdown','--focus','License terms'],text).stdout)
  assert.ok(p.text.includes('Overview')&&p.text.endsWith('MIT\nKeep copyright.'))
  assert.ok(!p.text.includes('draft'))
  assert.equal(run(['recall','--session','demo',p.reference,'4','4']).stdout,'draft')
  assert.equal(JSON.parse(run([...preview,'--kind','markdown','--focus','missing'],text).stdout).text,text)
  assert.equal(plan({id:'a',kind:'web',text,focus:{intent:'preview'},budget:512,complete:true,status:'ok'},'ref').action,'keep')
})
test('pipes protect original text when storage fails and reject invalid input',t=>{
  const {run,store}=isolated(t)
  const short='β\r\n'
  assert.equal(run(preview.slice(0,-1),short).stdout,short)
  assert.equal(existsSync(store),false)
  writeFileSync(store,'not a directory')
  assert.equal(run(preview.slice(0,-1),shell).stdout,shell)
  assert.equal(run(preview,Buffer.from([255])).status,1)
  assert.equal(run(['preview'],shell).status,1)
  assert.equal(run([...preview,'--budget','-1'],shell).status,1)
})
test('PowerShell UTF-16 and BOM inputs keep working lines and original range semantics',t=>{
  const {run}=isolated(t)
  const log='progress\n'.repeat(600)+'FAILED cart\n Expected: A\n Received: B'
  const crlf=log.replaceAll('\n','\r\n')
  const utf8=Buffer.from(crlf,'utf8')
  const cases=[
    Buffer.concat([Buffer.from([0xff,0xfe]),Buffer.from(crlf,'utf16le')]),
    Buffer.concat([Buffer.from([0xfe,0xff]),Buffer.from(crlf,'utf16le').swap16()]),
    Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),utf8])
  ]
  for(const bytes of cases){
    const p=JSON.parse(run(preview,bytes).stdout)
    assert.equal(p.action,'ready')
    assert.ok(p.text.includes('FAILED cart')&&p.text.includes('Received: B'))
    const lines=run(['recall','--session','demo',p.reference,'601','602']).stdout.split('\n')
    assert.deepEqual(lines,['FAILED cart\r',' Expected: A\r'])
  }
  assert.equal(run(preview,Buffer.from([0xff,0xfe,0x41])).status,1)
})
test('Pi keeps errors, truncation, nested calls and results without enabled recovery intact',async t=>{
  const {cwd,store}=isolated(t)
  const previous=process.env.SPILLCUE_PI,home=process.env.SPILLCUE_HOME
  process.env.SPILLCUE_PI='on'
  process.env.SPILLCUE_HOME=store
  t.after(()=>{
    for(const [key,value] of [['SPILLCUE_PI',previous],['SPILLCUE_HOME',home]])
      if(value===undefined)delete process.env[key];else process.env[key]=value
  })
  const handlers={}
  let tool,active=['bash'],branch=[]
  extension({registerCommand(){},registerTool(def){tool=def},getActiveTools:()=>active,on:(k,v)=>handlers[k]=v})
  const ctx={cwd,sessionManager:{getSessionId:()=>'a',getHeader:()=>({id:'a',timestamp:'t',cwd}),
    getBranch:()=>branch,getSessionFile:()=>'session'}}
  const result={toolName:'bash',toolCallId:'test',content:[{type:'text',text:shell}]}
  assert.equal(await handlers.tool_result(result,ctx),undefined)
  active.push(tool.name)
  for(const fields of [{isError:true},{parentToolCallId:'p'},{details:{truncation:{truncated:true}}},
    {structuredContent:{truncated:true}},{structuredContent:{output:'other'}}])
    assert.equal(await handlers.tool_result({...result,...fields},ctx),undefined)
  assert.equal(existsSync(store),false)
  const {content}=await handlers.tool_result(result,ctx)
  const ref=content[0].text.match(/recall ([0-9a-f-]{36})\]/)[1]
  const read=()=>tool.execute('read',{ref,first:1,last:1},undefined,undefined,ctx)
  await assert.rejects(read)
  branch=[{type:'message',message:{role:'toolResult',toolName:'bash',content}}]
  assert.ok((await read()).content[0].text.endsWith('progress'))
  active.push('another')
  await assert.rejects(read)
  handlers.session_shutdown({},ctx)
})
test('Pi observe mode reports approx token and optional single-pass cost estimate',async t=>{
  const {cwd,store}=isolated(t)
  const prevMode=process.env.SPILLCUE_PI,prevHome=process.env.SPILLCUE_HOME,prevRate=process.env.SPILLCUE_RATE
  const origWrite=process.stderr.write.bind(process.stderr)
  let captured=''
  process.stderr.write=chunk=>{captured+=String(chunk);return true}
  t.after(()=>{
    process.stderr.write=origWrite
    for(const [k,v] of [['SPILLCUE_PI',prevMode],['SPILLCUE_HOME',prevHome],['SPILLCUE_RATE',prevRate]])
      if(v===undefined)delete process.env[k];else process.env[k]=v
  })
  process.env.SPILLCUE_PI='observe'
  process.env.SPILLCUE_HOME=store
  process.env.SPILLCUE_RATE='deepseek-flash:peak'
  const handlers={}
  extension({registerCommand(){},registerTool(){throw Error('observe must not register recall tool')},
    getActiveTools:()=>['bash'],on:(k,v)=>handlers[k]=v})
  const ctx={cwd,mode:'print',sessionManager:{getSessionId:()=>'obs',getHeader:()=>({id:'obs',timestamp:'t',cwd}),
    getBranch:()=>[],getSessionFile:()=>'session'}}
  assert.equal(await handlers.tool_result({toolName:'bash',toolCallId:'c1',content:[{type:'text',text:shell}]},ctx),undefined)
  handlers.session_shutdown({},ctx)
  const payload=JSON.parse(captured.trim().replace(/^SpillCue /,''))
  assert.equal(payload.candidates,1)
  assert.ok(payload.approxTokensSaved>0)
  assert.equal(payload.rate,'deepseek-flash:peak')
  assert.equal(payload.currency,'CNY')
  assert.ok(payload.approxInputSaving>0)
  assert.equal(payload.singlePassOnly,true)
  assert.equal(payload.excludesRecallAndCache,true)
  assert.equal(existsSync(store),false)
  process.env.SPILLCUE_RATE='no-such-rate'
  assert.throws(()=>extension({registerCommand(){},registerTool(){},getActiveTools:()=>['bash'],on(){}}),/Unknown SPILLCUE_RATE/)
})
