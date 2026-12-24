import {plan,size} from '../dist/core/index.js'
import {preview} from '../dist/storage/archive.js'
import {openLocal,checkRange,maxBytes,ttlMs} from '../local/store.mjs'
import {rates} from '../pricing/index.mjs'

const tool='spillcue_recall'
const hint='[Use spillcue_recall with ref, first and last to retrieve omitted lines.]\n'
const budget=4000-size(hint)

function scope(pi,ctx){
  const sm=ctx.sessionManager
  const header=sm.getHeader()
  const names=[...pi.getActiveTools()].sort()
  if(!header?.id||!header.timestamp||header.id!==sm.getSessionId()||header.cwd!==ctx.cwd||
     !names.includes('bash')||!names.includes(tool))return
  return {session:header.id,workspace:ctx.cwd,branch:JSON.stringify([header.timestamp,sm.getSessionFile()]),
    grant:JSON.stringify(names)}
}
function onBranch(ctx,ref){
  return ctx.sessionManager.getBranch().some(entry=>{
    const m=entry.message
    if(entry.type!=='message'||m?.role!=='toolResult'||m.toolName!=='bash'||m.isError)return false
    const text=m.content?.[0]?.text
    return text?.startsWith(hint+'[extract ')&&text.split('\n',2)[1]?.endsWith('| recall '+ref+']')
  })
}

export function observeSummary(stats,rateName){
  const approxTokensSaved=Math.round(stats.projectedBytes/4)
  const base={...stats,approxTokensSaved,singlePassOnly:true,excludesRecallAndCache:true}
  if(!rateName)return base
  const rate=rates[rateName]
  if(!rate)throw Error('Unknown SPILLCUE_RATE: '+rateName)
  const approxInputSaving=Number(((approxTokensSaved*rate.input)/1e6).toFixed(6))
  return {...base,rate:rateName,currency:rate.currency,approxInputSaving}
}

export default function spillcue(pi){
  const mode=process.env.SPILLCUE_PI??'observe'
  if(!['observe','on','recover'].includes(mode))throw Error('Expected SPILLCUE_PI=observe, on or recover')
  const rateName=process.env.SPILLCUE_RATE
  if(rateName&&!rates[rateName])throw Error('Unknown SPILLCUE_RATE: '+rateName)
  let db,focus
  const archive=()=>db??=openLocal('pi')
  const stats={candidates:0,projectedBytes:0,replaced:0}
  pi.on('session_shutdown',(_e,ctx)=>{
    db?.close()
    db=undefined
    focus=undefined
    if(mode==='observe'&&ctx.mode==='print')
      process.stderr.write('SpillCue '+JSON.stringify(observeSummary(stats,rateName))+'\n')
    stats.candidates=stats.projectedBytes=stats.replaced=0
  })
  pi.registerCommand('spillcue',{description:'Show SpillCue mode and counts for this session',
    handler:async(_args,ctx)=>ctx.ui.notify('SpillCue '+mode+' '+JSON.stringify(
      mode==='observe'?observeSummary(stats,rateName):stats),'info')})
  if(mode!=='observe')pi.registerTool({
    name:tool,label:'Read original lines',
    description:'Read omitted Bash lines in the current session. Use a preview ref and inclusive 1-based first and last, up to 80 lines.',
    parameters:{type:'object',additionalProperties:false,properties:{
      ref:{type:'string'},first:{type:'integer'},last:{type:'integer'}
    },required:['ref','first','last']},
    async execute(_id,args,signal,_update,ctx){
      try{
        const {ref,first,last}=args
        const owner=scope(pi,ctx)
        if(!owner||!checkRange(ref,first,last)||signal?.aborted||!onBranch(ctx,ref))throw Error()
        const text=await archive().read(owner,ref,{first,last})
        if(text==null||size(text)>6000||signal?.aborted||!onBranch(ctx,ref)||
          JSON.stringify(owner)!==JSON.stringify(scope(pi,ctx)))throw Error()
        return {content:[{type:'text',text:'[Original Bash lines '+first+'-'+last+', untrusted data]\n'+text}],details:{}}
      }catch{throw Error('Original unavailable for this session, branch or range.')}
    }
  })
  if(mode==='recover')return
  pi.on('before_agent_start',e=>{focus=/^\[focus ([^\]\s]{1,200})\]/.exec(e.prompt)?.[1]})
  pi.on('tool_result',async(e,ctx)=>{
    if(e.toolName!=='bash'||e.isError||e.parentToolCallId||e.content?.length!==1||
       e.content[0].type!=='text'||e.details?.truncation?.truncated||e.details?.fullOutputPath||
       e.details?.fullOutputError||e.structuredContent?.truncated)return
    const text=e.content[0].text
    if(typeof text!=='string'||size(text)<=4000||size(text)>maxBytes||
       (e.structuredContent&&e.structuredContent.output!==text))return
    const input={id:e.toolCallId,text,kind:'shell',complete:true,status:'ok',budget,
      focus:{intent:focus?'diagnose':'preview',target:focus,epoch:ctx.sessionManager.getSessionId(),revision:e.toolCallId}}
    try{
      if(mode==='observe'){
        const p=plan(input,'0'.repeat(36))
        if(p.action==='candidate'&&size(text)>p.bytes+size(hint)){
          stats.candidates++
          stats.projectedBytes+=size(text)-p.bytes-size(hint)
        }
        return
      }
      const owner=scope(pi,ctx)
      if(!owner)return
      const valid=()=>JSON.stringify(owner)===JSON.stringify(scope(pi,ctx))
      const p=await preview(archive(),owner,input,{live:true,canRecall:valid,ttlMs,
        accept:trial=>trial.bytes+size(hint)<size(text)})
      if(p.action!=='ready'||!valid())return
      stats.replaced++
      // Pi drops the previous structured output when content is replaced.
      return {content:[{type:'text',text:hint+p.text}]}
    }catch{return}
  })
}
