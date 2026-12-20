// Gold lines are maintained independently of the parser. Line numbers start at 1.
const quiet='worker started background check '.repeat(4)
const filler=Array(60).fill(quiet)
const focus={intent:'diagnose',epoch:'cart',revision:'r2'}
export function input(lines, overrides={}){
  return {id:'run',text:lines.join('\n'),budget:520,focus,status:'ok',complete:true,kind:'shell',...overrides}
}
const suite=[
  ['sparse',['FAILED cart',' Expected: 18',' Received: 17',' Condition: promo'],[1,2,3,4],'cart'],
  ['dense',Array.from({length:80},(_,i)=>'FAILED test-'+i),[47],'test-46'],
  ['interleaved',['FAILED A',' Expected: 2','FAILED B',' Received: 3'],[1,2,3,4],'A','keep'],
  ['trace',['Traceback (most recent call last):','  File "a", line 2','ValueError: none','Caused by: TypeError'],[1,2,3,4],'ValueError'],
  ['exit',['FAILED shell',' Expected: 0',' Received: 1'],[1,2,3],'shell'],
  ['same-name',['FAILED current/foo',' Expected: 2',' Received: 1','PASSED old/foo'],[1,2,3],'current/foo'],
  ['prior',['FAILED A','FAILED B'],[2],'B'],
  ['revision',['FAILED A','PASSED B'],[1,2],'B','keep'],
  ['units',['VALUE rent = 21',' Unit: CNY',' Condition: per day'],[1,2,3],'rent'],
  ['negation',['LIMIT available = yes',' Unless: expired'],[1,2],'available'],
  ['json',['Fetched example','{"name":"demo"}'],[1,2],'value','keep'],
  ['truncated',['FAILED partial'],[1],'partial','keep']
]
export function seeds(){
  return suite.map(([name,body,required,key,action='candidate'])=>{
    const lines=[...filler,...body,...filler]
    const wanted=required.map(n=>n+filler.length)
    const f={...focus,target:key}
    if(name==='exit'){lines.push('[exit code: 1]'); wanted.push(lines.length)}
    if(name==='prior'||name==='revision'){
      delete f.target
      f.prior={key,epoch:'cart',revision:name==='revision'?'r1':'r2'}
    }
    const sample=input(lines,{id:name,focus:f,kind:name==='json'?'data':'shell',
      status:name==='exit'?'nonzero':'ok',complete:name!=='truncated'})
    return {sample,wanted,action}
  })
}

export function paired(){
  const rows=[]
  for(let i=0;i<20;i++){
    const lines=Array.from({length:400},(_,k)=>'progress item '+k+' finished successfully')
    const pos=10+20*i
    lines.splice(pos,0,'FAILED check',' Expected: blue',' Received: green')
    for(const target of ['check','tax']){
      const all=lines.concat(filler,['FAILED tax',' Expected: 77',' Received: 71'],filler)
      const first=target==='tax'?lines.length+filler.length+1:pos+1
      const sample=input(all,{id:target+'-'+i,budget:4000,focus:{...focus,target}})
      rows.push({sample,wanted:[first,first+1,first+2]})
    }
  }
  return rows
}
export function dense(){
  const text=[],gold=[]
  for(let i=0;i<80;i++){
    const n=text.length+2
    text.push('progress item '+i,'FAILED src/cart.ts:'+i,' Expected: blue',' Received: green','extra diagnostic info')
    gold.push([n,n+1,n+2])
  }
  return {sample:input(text,{budget:4000,focus:{...focus,intent:'preview'}}),gold}
}

export function crowded(){
  const lines=Array.from({length:45},(_,i)=>['FAILED item-'+i,' Expected: '+i,' Received: '+(i+1),'running next'].join('\n')).join('\n').split('\n')
  return Array.from({length:20},(_,i)=>{
    const n=i+20
    return {sample:input(lines,{focus:{...focus,target:'item-'+n},budget:560}),wanted:[n*4+1,n*4+2,n*4+3]}
  })
}
export function legacyDensity(){
  const rows=[],gold=[]
  for(let i=0;i<80;i++){
    const n=rows.length+2
    rows.push('progress item '+i+' finished successfully','ERROR: test failed in src/Foo.js:'+i,
      '    expected blue but received green for case '+i,'additional diagnostic information')
    gold.push([n,n+1])
  }
  return {sample:input(rows,{budget:4000,focus:{...focus,intent:'preview'}}),gold}
}
