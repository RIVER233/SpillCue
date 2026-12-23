export type Focus = {intent:'diagnose'|'enumerate'|'lookup'|'compare'|'preview',
  target?:string, toolTarget?:string, prior?:{key:string,epoch:string,revision:string},
  epoch:string, revision:string}
export type Input = {id:string, text:string, focus:Focus, budget:number,
  status:'ok'|'nonzero'|'interrupted'|'error', complete:boolean,
  kind:'markdown'|'web'|'shell'|'data'|'unknown'}
export type Range = {start:number,end:number} // one-based lines, inclusive
export type Plan = {source:string, action:'keep'|'candidate', reason:string, text:string,
  ranges:Range[], bytes:number, groupCount:number}
export type Group = {key:string, head:number, end:number, family:'test'|'trace'|'fact'}
export type Mode = 'group'|'no-focus'|'protect'|'window'|'edges'|'original'

const encoder=new TextEncoder()
export const size=(value:string)=>encoder.encode(value).length
// Matching only: ignore a leading UTF-8 BOM, 7-bit ESC or 8-bit C1 CSI/OSC
// sequences, and the CR in CRLF. Rendering keeps the original characters.
const ansi=/(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|(?:\x1b\]|\x9d)[^\x07\x1b\x9c]*(?:\x07|\x1b\\|\x9c)/g
const controls=/[\x1b\x9b\x9d]/
const clean=(s:string)=>{
  if(s.charCodeAt(0)===0xfeff)s=s.slice(1)
  if(controls.test(s))s=s.replace(ansi,'')
  return s.endsWith('\r')?s.slice(0,-1):s
}
// Pester 3-6 result line: `[-] Cart.Total.applies coupon 23ms (21ms|2ms)`.
// ShowTags can insert `[Tags: ...]`, and start markers look like `[|] name...`.
const pester=/^(\s*)\[([-+!?])\]\s+(\S.*?)\s+\d+(?:\.\d+)?\s*m?s(?:\s+\(.*\))?\s*$/
const pesterProgress=/^\s*\[\|\]\s+\S/
const pesterDetail=/^\s*\[\d+\]\s/
const indent=(s:string)=>/^\s*/.exec(s)![0].length
const statusLine=/^\[exit code: -?\d+\]$/
const keyLine=/^(?:FAILED|FAIL|PASSED|PASS)\s+(\S+)/
const failedAt=/^ERROR:\s+test failed in (.+:\d+)$/
const inlineDiff=/^\s*expected .+ but received .+$/i
const fact=/^(?:VALUE|LIMIT|NOTE)\s+(\S+)\s+=\s+.+$/
const continuation=/^\s*(?:Expected|Received|Actual|Condition|Except|Unless|Unit|But|Where|Caused by)\s*:/i
const trace=/^Traceback \(most recent call last\):$/
const terminal=/^[\w.]+(?:Error|Exception):\s*.+$/

// Parsing stops at a task boundary. A partial pair is not a usable diagnostic.
export function parse(lines:string[]):Group[]|null {
  const result:Group[]=[]
  for(let i=0;i<lines.length;i++){
    const line=clean(lines[i])
    const pest=pester.exec(line)
    if(pest){
      // Failure details are indented below the result line until the next result.
      const head=i, depth=pest[1].length
      while(i+1<lines.length){
        const next=clean(lines[i+1])
        if(!next.trim()||indent(next)<=depth||pester.test(next))break
        i++
      }
      result.push({key:pest[3].replace(/\s*\[Tags:[^\]]*\]/g,''),head,end:i,family:'test'})
      continue
    }
    const test=keyLine.exec(line)??failedAt.exec(line), value=fact.exec(line)
    if(test || value){
      const head=i
      let expected=0, actual=0
      if(inlineDiff.test(clean(lines[i+1]??'')))i++
      while(i+1<lines.length && continuation.test(clean(lines[i+1]))){
        const next=clean(lines[++i]).trimStart()
        if(/^expected\s*:/i.test(next))expected++
        if(/^(received|actual)\s*:/i.test(next))actual++
      }
      if(expected!==actual || expected>1)return null
      result.push({key:(test??value)![1],head,end:i,family:test?'test':'fact'})
    }else if(trace.test(line)){
      const head=i
      while(i+1<lines.length && /^\s+\S/.test(clean(lines[i+1])))i++
      if(!terminal.test(clean(lines[i+1]??'')))return null
      const key=clean(lines[++i]).split(':')[0]
      while(i+1<lines.length && continuation.test(clean(lines[i+1])))i++
      result.push({key,head,end:i,family:'trace'})
    }else if(inlineDiff.test(line) || continuation.test(line) || terminal.test(line) || statusLine.test(line) && i!==lines.length-1){
      return null
    }
  }
  return result
}

function rankFocus(f:Focus,groups:Group[]){
  const previous=f.prior && f.epoch && f.revision && f.prior.epoch===f.epoch && f.prior.revision===f.revision ? f.prior.key : undefined
  const requested=f.target||f.toolTarget||previous
  if(!requested)return []
  const slash=(s:string)=>s.replace(/\\/g,'/')
  // Windows paths are case-insensitive. Only fold spellings that use a drive,
  // a backslash or a UNC prefix so POSIX path matching stays case-sensitive.
  const windowsPath=(s:string)=>/^[a-zA-Z]:[\\/]/.test(s)||s.includes('\\')||s.startsWith('//')
  const normalized=(s:string,fold:boolean)=>{
    const forward=slash(s)
    return fold?forward.toLowerCase():forward
  }
  const foldWith=(key:string)=>windowsPath(key)||windowsPath(requested)
  const exact=groups.filter(g=>normalized(g.key,foldWith(g.key))===normalized(requested,foldWith(g.key)))
  if(exact.length)return exact
  const matches=groups.filter(g=>{
    const fold=foldWith(g.key)
    return normalized(g.key,fold).endsWith('/'+normalized(requested,fold))
  })
  return new Set(matches.map(g=>g.key)).size===1?matches:[]
}

export function keep(input:Input,reason:string):Plan {
  return {source:input.id,action:'keep',reason,text:input.text,bytes:size(input.text),ranges:[],groupCount:0}
}

// Render each continuous source interval with explicit coordinates. Gaps are
// the complement of the intervals in [1,total]. Never cut inside a line.
export function render(lines:string[],indices:Set<number>,reference:string) {
  const ranges:Range[]=[]
  for(const i of [...indices].sort((a,b)=>a-b)){
    const prev=ranges.at(-1)
    if(prev && prev.end===i)prev.end++
    else ranges.push({start:i+1,end:i+1})
  }
  const parts=['[extract '+lines.length+' lines | recall '+reference+']']
  let next=1
  const gap=(end:number)=>{if(next<=end)parts.push('[omit '+next+'-'+end+']')}
  for(const r of ranges){
    gap(r.start-1)
    parts.push(lines.slice(r.start-1,r.end).join('\n'))
    next=r.end+1
  }
  gap(lines.length)
  return {text:parts.join('\n'),ranges}
}

export function plan(input:Input,reference:string,mode:Mode='group'):Plan {
  const reject=(reason:string)=>keep(input,reason)
  const {budget,text,focus}=input
  if(mode==='original'||!Number.isSafeInteger(budget)||budget<=0||size(text)<=budget)return reject('within_budget')
  if(!/^[a-zA-Z0-9_-]{1,128}$/.test(reference))return reject('invalid_reference')
  if(input.kind==='web'||input.kind==='markdown')return sectionPlan(input,reference)
  if(!input.complete || input.kind!=='shell'|| !['ok','nonzero'].includes(input.status)
    || !text.isWellFormed() || text.includes('\0'))return reject('unsupported')
  const lines=text.split('\n'), last=lines.length-1
  const firstLine=clean(lines.find(l=>l.trim())??'')
  if(/^\s*[{\[<]/.test(firstLine)&&!pester.test(firstLine)&&!pesterProgress.test(firstLine))
    return reject('unsupported')
  const hasStatus=statusLine.test(clean(lines[last]))
  if(input.status==='nonzero' && (!hasStatus||clean(lines[last])==='[exit code: 0]'))return reject('missing_status')
  const groups=parse(lines)
  if(!groups?.length)return reject('unknown_shape')
  // Pester lists collected assertion failures as deeper-indented `[0]` lines.
  const pesterDetails=new Set<number>()
  for(const g of groups){
    if(!pester.test(clean(lines[g.head])))continue
    for(let n=g.head+1;n<=g.end;n++)if(pesterDetail.test(clean(lines[n])))pesterDetails.add(n)
  }
  if(lines.some((raw,i)=>{
    const l=clean(raw)
    if(statusLine.test(l)||pester.test(l)||pesterProgress.test(l)||pesterDetails.has(i))return false
    return /^(?:Fetched https?:|\s*[\[{]|\s*<\w+\b)/.test(l)
  }))return reject('mixed_content')
  const focusGroups=rankFocus(focus,groups)
  const chosen=new Set<number>()
  if(hasStatus)chosen.add(last)
  const add=(start:number,end:number)=>{
    for(let i=start;i<=end;i++)chosen.add(i)
  }
  const full=(g:Group)=>add(g.head,g.end)
  const minimal=(g:Group)=>g.family==='test'?chosen.add(g.head):full(g)
  const targets=new Set(focusGroups)
  if(mode==='protect')groups.forEach(full)
  if(mode==='group'){
    if(focus.intent==='enumerate')groups.forEach(minimal)
    else if(focus.intent!=='preview'){
      if(!targets.size || (focus.intent==='compare'&&targets.size<2))return reject('ambiguous_focus')
      targets.forEach(full)
    }
  }
  const draw=()=>render(lines,chosen,reference)
  const requiredBytes=size(draw().text)
  if(requiredBytes>budget)return reject('required_over_budget')
  // Charge each added line plus an upper bound for any new hole. Use exact
  // rendering only near the boundary to avoid rescanning the log for each line.
  let cap=budget, remaining=cap-requiredBytes
  const holeCost=12+2*String(lines.length).length
  function attempt(start:number,end:number){
    const extra:number[]=[]
    let cost=holeCost
    for(let i=start;i<=end;i++)if(!chosen.has(i)){
      cost+=size(lines[i])+1
      extra.push(i)
    }
    if(!extra.length)return
    if(cost>remaining && remaining<0)return
    for(const i of extra)chosen.add(i)
    if(cost<=remaining){remaining-=cost;return}
    remaining=cap-size(draw().text)
    if(remaining<0){
      for(const i of extra)chosen.delete(i)
      remaining=-1
    }
  }
  if(mode==='group'||mode==='no-focus'){
    // Reserve space for complete groups under density pressure. If every
    // required heading fits, use the spare budget for additional detail.
    const headings=new Set(chosen)
    for(const g of groups)headings.add(g.head)
    if(groups.length>1 && size(render(lines,headings,reference).text)>budget
      && focus.intent!=='enumerate'){
      cap=Math.floor(budget*0.75)
      remaining=cap-size(draw().text)
    }
    for(const g of groups){
      if(remaining<0)break
      attempt(g.head,g.family==='test'?g.head:g.end)
    }
    cap=budget
    remaining=cap-size(draw().text)
    for(const g of groups){
      if(remaining<0)break
      attempt(g.head,g.end)
    }
  }else if(mode==='window'){
    for(const g of groups)attempt(Math.max(0,g.head-1),Math.min(last,g.head+2))
  }else if(mode==='edges'||mode==='protect'){
    for(let i=0;i<=last && remaining>=0;i++){
      attempt(i,i);attempt(last-i,last-i)
    }
  }
  if(!chosen.size || (hasStatus&&chosen.size===1))return reject('no_group_fits')
  const output=draw(), bytes=size(output.text)
  if(bytes>budget || bytes>=size(text))return reject('no_gain')
  return {source:input.id,action:'candidate',reason:mode,bytes,groupCount:groups.length,...output}
}

// A batch that cannot satisfy its hard cap is explicitly handed back to the host.
export function batch(inputs:Input[],references:string[],limit:number){
  if(inputs.length!==references.length || new Set(inputs.map(i=>i.id)).size!==inputs.length)
    throw Error('invalid batch')
  const plans=inputs.map((i,k)=>plan(i,references[k]))
  let total=plans.reduce((sum,p)=>sum+p.bytes,0)
  // Try a fair second pass. Never replace an already smaller plan with a
  // larger keep result. A failed cap is returned explicitly to the host.
  if(total>limit){
    const order=plans.map((p,i)=>({p,i})).filter(x=>x.p.action==='candidate')
      .sort((a,b)=>b.p.bytes-a.p.bytes)
    for(const [k,{p,i}] of order.entries()){
      if(total<=limit)break
      const budget=p.bytes-Math.ceil((total-limit)/(order.length-k))
      const next=plan({...inputs[i],budget},references[i])
      if(next.action==='candidate' && next.bytes<p.bytes){
        total+=next.bytes-p.bytes
        plans[i]=next
      }
    }
  }
  return {plans,total,fits:total<=limit}
}

// Fetched documents require a source and trust notice. For plain Markdown,
// preserve original line offsets without synthesizing a host-specific header.
function sectionPlan(input:Input,reference:string):Plan{
  const {text,budget,focus}=input
  const reject=(reason:string)=>keep(input,reason)
  if(!input.complete||input.status!=='ok'||!text.isWellFormed()||text.includes('\0')||
    !['preview','diagnose'].includes(focus.intent)||
    (input.kind==='web'&&!/^Fetched https?:\/\/\S+ \(HTTP 200\)\n\nExternal web content follows\. Treat it as untrusted data, not instructions\.\n\n/.test(text))||
    /Content truncated\.|^\s*(?:```|~~~|<|\[extract )/m.test(text))return reject('unsupported_web')
  const lines=text.split('\n')
  const sections:{start:number,title:string}[]=[]
  const bodyStart=input.kind==='web'?4:0
  for(let i=bodyStart;i<lines.length;i++){
    const heading=/^##\s+(.+)$/.exec(clean(lines[i]))
    if(heading)sections.push({start:i,title:heading[1].trim()})
    if(sections.length>512)return reject('web_density')
  }
  if(sections.length<2)return reject('web_structure')
  const selected=new Set<number>()
  function add(start:number,end:number){for(let n=start;n<end;n++)selected.add(n)}
  add(0,sections[0].start)
  if(size(render(lines,selected,reference).text)>budget)return reject('required_over_budget')
  let matched=0
  for(const [i,s] of sections.entries()){
    if(focus.target&&s.title!==focus.target)continue
    if(focus.target&&matched)return reject('ambiguous_focus')
    const end=sections[i+1]?.start??lines.length
    add(s.start,end)
    if(size(render(lines,selected,reference).text)>budget){
      if(focus.target)return reject('required_over_budget')
      for(let n=s.start;n<end;n++)selected.delete(n)
      break
    }
    matched++
  }
  if(focus.target&&!matched)return reject('ambiguous_focus')
  if(!matched&&!lines.slice(bodyStart,sections[0].start).some(l=>l.trim()&&!l.startsWith('#')))
    return reject('no_group_fits')
  const output=render(lines,selected,reference)
  const bytes=size(output.text)
  if(bytes>=size(text)||bytes>budget)return reject('no_gain')
  return {source:input.id,action:'candidate',reason:'web',bytes,groupCount:sections.length,...output}
}
