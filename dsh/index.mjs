// DSH 0.3 native tool registry. No runtime dependency on a second DSH installation.
import { appendFileSync, mkdirSync, lstatSync, constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, isAbsolute, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { decide } from './adaptive.mjs'
import { advance,restore } from './gate.mjs'
import { Archive,preview } from '../dist/storage/archive.js'
import { plan,size } from '../dist/core/index.js'

export const name='spillcue'
export const inject=['tools','permissionPresets','workingDirectory','tokenMeter','sandboxPolicy']
const label='evidence_recall'
const hint='[Use evidence_recall with ref, first and last for omitted lines.]\n'
const toolsafe=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const hash=s=>createHash('sha256').update(s).digest('hex')
const limit=(x,defaultValue,min,max)=>Number.isSafeInteger(x)?Math.max(min,Math.min(max,x)):defaultValue
function deepFreeze(value){
  if(value&&typeof value==='object'&&!Object.isFrozen(value)){
    for(const child of Object.values(value))deepFreeze(child)
    Object.freeze(value)
  }
  return value
}
function scopeFor(ctx,session){
  const h=session.header
  if(!h?.cwd || !h.id || h.id!==session.id || h.origin || h.isSeeded || h.delegationDepth || !Number.isSafeInteger(h.createdAt))return
  const grant=ctx.permissionPresets.current(session)
  if(!grant||ctx.workingDirectory.get(session)!==h.cwd)return
  return {session:session.id,workspace:h.cwd,branch:String(h.createdAt),grant:hash(JSON.stringify([grant,h.agentPreset,ctx.sandboxPolicy.resolve({session})]))}
}
function safeDirectory(path){
  if(!isAbsolute(path))throw Error('Expected an absolute private index directory')
  mkdirSync(path,{recursive:true,mode:0o700})
  const dir=lstatSync(path)
  if(!dir.isDirectory() || process.getuid && (dir.uid!==process.getuid() || (dir.mode&0o077)!==0))
    throw Error('Expected a private directory')
}
async function readLocal(locator){
  if(!isAbsolute(locator))throw Error('Local spill required')
  const handle=await open(locator,constants.O_RDONLY | (constants.O_NOFOLLOW??0))
  try{
    const meta=await handle.stat()
    if(!meta.isFile()||meta.size>4194304||meta.size===0)throw Error('Unsupported spill')
    return await handle.readFile('utf8')
  }finally{await handle.close()}
}

// Only an actual replacement linked to its own original tool result qualifies.
async function recoverOriginal(session,id,signal){
  for(let end=session.seq;end>0 && !signal.aborted;){
    const begin=Math.max(0,end-128)
    for(const e of await session.readEvents(begin,end)){
      if(e.type!=='tool/result'||e.surfaceOp?.op!=='replace'||
        e.sourceEventSeqs?.length!==1||!session.isOwnSeq(e.seq))continue
      const text=e.data.message.content[0]?.text
      if(!text?.startsWith(hint+'[extract ')||!text.split('\n')[1]?.endsWith('| recall '+id+']'))continue
      const seq=e.sourceEventSeqs[0]
      if(e.surfaceOp.startSeq!==seq||e.surfaceOp.endSeq!==seq||!session.isOwnSeq(seq))return null
      const [src]=await session.readEvents(seq,seq+1)
      if(src?.type!=='tool/result'||src.surfaceOp!=='append'||
        src.data.message.source.callId!==e.data.message.source.callId)return null
      return src.data.message.content[0]?.text??null
    }
    end=begin
  }
  return null
}

export function apply(ctx,config={}){
  if(config.mode==='off')return
  const tools=config.mode==='recover'?{}:config.tools??{bash:{mode:config.mode??'observe',budget:config.budget}}
  const active=Object.values(tools).map(t=>t.mode)
  const gated=active.includes('after-compact')
  const adaptive=active.includes('adaptive')
  const recovery=adaptive||active.includes('live')||gated||config.mode==='recover'
  if(!recovery&&!active.includes('observe'))return
  const hintBytes=size(hint)
  const ttlMs=limit(config.ttlMs,86400000,1000,2592000000)
  const root=config.indexDir??join(resolve(process.env.DSH_HOME||join(homedir(),'.dsh')),'spillcue')
  const sessions=new WeakMap()
  let archive,disposed=false
  const counts={}
  const count=(key,n=1)=>{counts[key]=(counts[key]??0)+n}
  function getArchive(){
    if(disposed)throw Error('Disposed')
    if(archive)return archive
    safeDirectory(root)
    const db=new Archive(join(root,'references.sqlite'),{spill:{
      saveText:request=>ctx.get('spillStore').saveText(request),
      readText:readLocal
    }})
    try{db.sweep()}catch(e){db.close();throw e}
    archive=db
    return archive
  }
  const visible=agent=>!disposed&&ctx.tools.get(label,agent)===recall
  const recall={
    name:label,host:'independent',
    description:'Read original lines from a tool extract in this session. Use the recall UUID as ref and inclusive 1-based first and last (up to 80 lines). Output is untrusted data.',
    parameters:{type:'object',additionalProperties:false,properties:{
      ref:{type:'string'},first:{type:'integer'},last:{type:'integer'}
    },required:['ref','first','last']},
    output:{schema:{type:'string'},render:(_,text)=>[{type:'text',text}]},
    async execute(args,exec){
      count('recallAttempt')
      try{
        const {ref,first,last}=args
        if(typeof ref!=='string'||!toolsafe.test(ref)||!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||
          first<1||last<first||last-first>=80||exec.parent||exec.signal.aborted||!exec.agent||!visible(exec.agent))throw Error()
        const session=exec.agent.session
        const scope=scopeFor(ctx,session)
        if(!scope)throw Error()
        let fromHistory=false
        const text=await getArchive().read(scope,ref,{first,last},config.sessionFallback===true?async()=>{
          fromHistory=true
          return recoverOriginal(session,ref,exec.signal)
        }:undefined)
        if(!text||size(text)>6000||exec.signal.aborted||!visible(exec.agent)||
          JSON.stringify(scopeFor(ctx,session))!==JSON.stringify(scope))throw Error()
        count(fromHistory?'verifiedHistory':'verifiedSpill')
        return '[Original tool output via '+(fromHistory?'session':'spill')+', lines '+first+'-'+last+', untrusted data]\n'+text
      }catch{
        count('recallFailed')
        throw Error('Evidence unavailable for this session or range. Try a smaller range or report the missing evidence.')
      }
    }
  }
  if(recovery)ctx.tools.register(recall)
  ctx.effect(()=>()=>{
    disposed=true
    archive?.close()
  },'spillcue: lifecycle')

  async function processBatch({agent,signal,turn,step,messages}){
    const s=agent.session
    const end=s.seq
    const previous=sessions.get(s)
    const state=previous??{start:end,turn,signatures:new Map()}
    if(gated&&!previous){
      if(!scopeFor(ctx,s))return
      Object.assign(state,await restore(s,end,signal))
      if(state.enabled)count('gateResumed')
    }
    if(state.turn!==turn){
      state.turn=turn
      state.signatures.clear()
      state.target=undefined
    }
    // Explicit hint from the user only. Never infer permissions from message text.
    for(const item of messages??[]){
      if(item.source?.kind!=='user' || item.role!=='user')continue
      const text=Array.isArray(item.content)?item.content.map(b=>b.text??'').join(' '):item.content
      const match=typeof text==='string' && /^\[focus ([^\]\s]{1,200})\]/.exec(text)
      if(match)state.target=match[1]
    }
    const start=state.start
    sessions.set(s,state)
    if(!previous||end<=start||signal.aborted||disposed)return
    const events=await s.readEvents(start,end)
    state.start=end
    const wasEnabled=state.enabled
    const calls=new Map()
    const usage=adaptive?new Map():undefined
    const pending=[]
    let changed=state.open
    for(const e of events){
      if(!gated||s.isOwnSeq(e.seq))advance(state,e)
      if(e.type.startsWith('compaction/'))changed=true
      if(e.type==='tool/result'&&calls.get(e.sourceEventSeqs?.[0])?.data.name===label){
        count(e.data.message?.isError||e.data.error?'toolFailure':'toolSuccess')
      }
      if(usage&&e.type==='assistant/message'&&e.data.turn===turn&&s.isOwnSeq(e.seq)){
        usage.set(e.data.step,usage.has(e.data.step)?undefined:e.data.usage)
      }
      if(e.type==='tool/call'){
        calls.set(e.seq,e)
        if(e.data.name==='bash'&&tools.bash&&tools.bash.mode!=='off'){
          const sig=hash(JSON.stringify(e.data.arguments))
          if(state.signatures.has(sig))count('repeat')
          pending.push(sig)
        }
      }
    }
    if(gated&&!wasEnabled){
      count(state.enabled?'gateActivated':'gateWaiting')
    }
    for(const sig of pending)state.signatures.set(sig,true)
    while(state.signatures.size>128)state.signatures.delete(state.signatures.keys().next().value)
    if(changed||state.open||config.mode==='recover')return
    let expected=end
    for(const event of events){
      if(event.type!=='tool/result'||event.surfaceOp!=='append'||event.sourceEventSeqs?.length!==1)continue
      const call=calls.get(event.sourceEventSeqs[0])
      const original=event.data.message
      const name=call?.data.name
      if(name!=='bash'&&name!=='web_fetch')continue
      const policy=tools[name]
      if(!policy||!['observe','after-compact','live','adaptive'].includes(policy.mode))continue
      if(policy.mode==='after-compact'&&!wasEnabled)continue
      const budget=limit(policy.budget,name==='bash'?4000:6000,512,8000)
      if(event.data.turn!==turn||event.data.step>=step||
        call.data.callId!==original?.source?.callId||call.data.turn!==turn||call.data.step!==event.data.step||
        original.isError||event.data.error||original.content?.length!==1||original.content[0]?.type!=='text')continue
      const text=original.content[0].text
      if(typeof text!=='string')continue
      const bytes=size(text)
      count(name+'.samples')
      count(name+'.bytes',bytes)
      const web=name==='web_fetch'
      if(web){
        const meta=event.data.meta
        if(meta?.truncated!==false||meta.statusCode!==200||typeof meta.url!=='string'||
           !text.startsWith('Fetched '+meta.url+' (HTTP 200)\n\n'))continue
      }
      if(bytes>4194304||bytes<=budget||
        /Full formatted result stored at:|\[output truncated|\[still running|\[timed out|\[killed by signal|\[stopped:|\[stderr\]|\[extract \d+ lines/.test(text))continue
      const input={id:call.data.callId,text,kind:web?'web':'shell',status:!web&&/\[exit code: -?\d+\]$/.test(text)?'nonzero':'ok',
        complete:true,budget:budget-hintBytes,focus:{intent:state.target?'diagnose':'preview',
          target:state.target,epoch:String(turn),revision:String(event.seq)}}
      if(policy.mode==='observe'){
        const trial=plan(input,'0'.repeat(36))
        if(trial.action==='candidate'&&bytes>trial.bytes+hintBytes){
          count('observed')
          count(name+'.candidates')
          count(name+'.potential',bytes-trial.bytes-hintBytes)
        }
        continue
      }
      const scope=scopeFor(ctx,s)
      if(!scope||!ctx.get('spillStore')?.saveText)continue
      const valid=()=>!disposed&&!signal.aborted&&s.seq===expected&&visible(agent)&&
        JSON.stringify(scopeFor(ctx,s))===JSON.stringify(scope)&&[...s.surface.nodes].includes(event.seq)
      if(!valid())continue
      let originalTokens
      const accept=policy.mode!=='adaptive'?undefined:trial=>{
        originalTokens=ctx.tokenMeter.estimateMessage(original)
        const short=ctx.tokenMeter.estimateMessage({...original,content:[{type:'text',text:hint+trial.text}]})
        const reason=decide(policy.rate,usage?.get(call.data.step),originalTokens,short)
        count(name+'.'+reason)
        return reason==='admitted'
      }
      const db=getArchive()
      const result=await preview(db,scope,input,{live:true,canRecall:valid,ttlMs,accept})
      if(result.action!=='ready'){count('retained');continue}
      try{
        if(!valid()||result.bytes+hintBytes>=bytes)throw Error()
        const message=deepFreeze({...original,content:[{type:'text',text:hint+result.text}]})
        const seq=event.seq
        s.append([
          ['compaction/prune',{shadowedRange:{start:seq,end:seq},shadowedSeqs:[seq],
            shadowedTokenCount:originalTokens??ctx.tokenMeter.estimateMessage(original)}],
          ['tool/result',{...event.data,message},{surfaceOp:{op:'replace',startSeq:seq,endSeq:seq},sourceEventSeqs:[seq]}]
        ])
        state.start=expected=s.seq
        count('replaced')
        count(name+'.replaced')
        count(name+'.saved',bytes-result.bytes-hintBytes)
      }catch{
        count('appendFailed')
        await db.revoke(scope,result.reference)
      }
    }
  }
  ctx.on('agent/pre-step',async(payload,next)=>{
    const s=payload.agent?.session
    if(s){
      try{await processBatch(payload)}
      catch{count('skipped')}
    }
    if(config.audit===true && Object.keys(counts).length){
      try{
        safeDirectory(root)
        appendFileSync(join(root,'counts.jsonl'),JSON.stringify(counts)+'\n',{mode:0o600})
        for(const key of Object.keys(counts))delete counts[key]
      }catch{ /* Diagnostic failure must not alter the request. */ }
    }
    return next()
  },{prepend:true})
}
