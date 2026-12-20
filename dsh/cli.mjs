#!/usr/bin/env node
import {rates} from '../pricing/index.mjs'
import {spawnSync} from 'node:child_process'
import {accessSync,readFileSync,writeFileSync,mkdirSync,renameSync,lstatSync,unlinkSync} from 'node:fs'
import {createReadStream} from 'node:fs'
import {createInterface} from 'node:readline'
import {homedir} from 'node:os'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'

const root=resolve(process.env.DSH_HOME||join(homedir(),'.dsh'),'spillcue')
const path=join(root,'preferences.json')
const file=join(root,'counts.jsonl')
const choices={observe:'observe',on:'live',auto:'after-compact',off:'off',adaptive:'adaptive'}
function policies(bash,web){
  return {bash:{mode:bash,budget:4000},web_fetch:{mode:web,budget:6000}}
}
const defaults={
  observe:policies('observe','observe'),
  debug:policies('live','observe'),
  research:policies('observe','live'),
  auto:policies('after-compact','after-compact'),
  off:policies('off','off')
}
const help=`SpillCue · 留迹
  spillcue status                        查看模式、预算和累计字节数
  spillcue preset                        列出全部预设
  spillcue use observe|debug|research|auto|off|NAME
  spillcue set bash|webfetch observe|on|off|auto [512..8000]
  spillcue set bash|webfetch adaptive RATE [512..8000]
  spillcue save NAME                     保存当前组合
  spillcue run [--session-id ID] "任务"   调用本机 DSH headless
  spillcue recover --session-id ID "任务" 仅回查
  spillcue patch                         输出一次性 DSH 补丁
  spillcue cost RATE BEFORE [AFTER]      查询费用或比较节省额
  spillcue qa fixture                     输出自测日志
  spillcue qa RATE BEFORE AFTER            比较两份自测 JSONL 的 5 项答案与步骤费用
  spillcue cost --list                   查看单价
默认双工具观察。设置仅影响下次 run 或重新生成的 patch。`

function validName(name){
  if(!/^[a-z][a-z0-9_-]{0,31}$/.test(name??'')||name in defaults)throw Error('请输入未占用的英文预设名')
}
function validate(tools){
  if(!tools||Object.keys(tools).length!==2)throw Error('预设需要两个工具')
  for(const k of ['bash','web_fetch']){
    const p=tools[k]
    if(p?.mode==='adaptive'&&!Object.hasOwn(rates,p.rate))throw Error('请从 spillcue cost --list 选择计费档')
    if(!Object.values(choices).includes(p?.mode)||!Number.isSafeInteger(p.budget)||
       p.budget<512||p.budget>8000)throw Error('请选择有效模式和 512–8000 字节的预算')
  }
  return tools
}
function checkDir(){
  const dir=lstatSync(root)
  if(!dir.isDirectory()||process.getuid&&(dir.uid!==process.getuid()||(dir.mode&0o077)!==0))
    throw Error('SpillCue 需要当前用户专用目录')
}
function settings(){
  try{
    checkDir()
    if(!lstatSync(path).isFile())throw Error('预设文件无效')
    const prefs=JSON.parse(readFileSync(path,'utf8'))
    validate(prefs.tools)
    for(const [k,t] of Object.entries(prefs.saved)){validName(k);validate(t)}
    return prefs
  }catch(e){
    if(e.code!=='ENOENT')throw e
    return {tools:structuredClone(defaults.observe),saved:{}}
  }
}
function persist(prefs){
  validate(prefs.tools)
  mkdirSync(root,{recursive:true,mode:0o700})
  checkDir()
  const tmp=path+'.'+randomUUID()
  writeFileSync(tmp,JSON.stringify(prefs,null,2)+'\n',{flag:'wx',mode:0o600})
  renameSync(tmp,path)
}
function show(tools){
  return ['bash','web_fetch'].map(k=>{
    const p=tools[k]
    const mode=Object.keys(choices).find(x=>choices[x]===p.mode)
    return (k==='bash'?'bash':'webfetch')+' '+mode+(p.mode==='adaptive'?' '+p.rate:'')+' '+p.budget+' B'
  }).join('   ')
}
async function status(tools){
  console.log(show(tools))
  const totals={}
  let bad=0
  try{
    if(!lstatSync(file).isFile())throw Error('统计文件无效')
    for await(const line of createInterface({input:createReadStream(file),crlfDelay:Infinity})){
      try{
        for(const [k,n] of Object.entries(JSON.parse(line))){
          if(/^(bash|web_fetch)\./.test(k)&&Number.isSafeInteger(n))totals[k]=(totals[k]??0)+n
        }
      }catch{bad++}
    }
  }catch(e){if(e.code!=='ENOENT')throw e}
  console.log('当前 DSH_HOME 累计 · 工具正文 UTF-8 字节')
  for(const k of ['bash','web_fetch']){
    const n=f=>totals[k+'.'+f]??0
    console.log(k,'收到',n('samples'),'份','观察候选',n('candidates'),'份 / 可减',n('potential'),'B',
      '已剪',n('replaced'),'份 / 已减',n('saved'),'B')
    if(n('admitted')+n('margin')+n('unknown'))console.log('  自适应通过',n('admitted'),'收益不足',n('margin'),'用量不足',n('unknown'))
  }
  if(bad)console.log('跳过损坏的统计记录',bad)
  console.log('切换示例  spillcue set bash on   ·   spillcue set webfetch off')
}
function patch(tools,recover){
  accessSync(new URL('../dist/storage/archive.js',import.meta.url))
  const name=fileURLToPath(new URL('./index.mjs',import.meta.url))
  const config=recover?{mode:'recover',audit:true}:{tools,audit:true}
  return JSON.stringify([{insert:[{id:'spillcue',name,config}]}],null,2)
}
function run(tools,args,recover){
  if(!args.length||args.some(s=>/^--(patch|profile)(=|$)/.test(s)))throw Error(help)
  const data=patch(tools,recover)
  mkdirSync(root,{recursive:true,mode:0o700})
  checkDir()
  const tmp=join(root,'run-'+randomUUID()+'.yml')
  writeFileSync(tmp,data,{flag:'wx',mode:0o600})
  try{
    const result=spawnSync('dsh',['--profile','headless','--patch',tmp,...args],{stdio:'inherit'})
    if(result.error)throw result.error
    process.exitCode=result.status??1
  }finally{unlinkSync(tmp)}
}
async function main([cmd,...args]){
  if(!cmd||cmd==='--help'||cmd==='help')return console.log(help)
  if(cmd==='qa')return import('../eval/qa.mjs')
  if(cmd==='cost'){
    process.argv.splice(2,1)
    return import('../pricing/cli.mjs')
  }
  const prefs=settings()
  const {tools,saved}=prefs
  const all={...defaults,...saved}
  const [name,mode]=args
  const adaptive=mode==='adaptive'
  const budget=args[adaptive?3:2]
  if(cmd==='run'||cmd==='recover')return run(tools,args,cmd==='recover')
  if(cmd==='patch'&&!args.length)return console.log(patch(tools,false))
  if(cmd==='status'&&!args.length)return status(tools)
  if(cmd==='preset'&&!args.length){
    for(const [k,t] of Object.entries(all))console.log(k.padEnd(12),show(t))
    return
  }
  if(cmd==='set'&&(adaptive?[3,4]:[2,3]).includes(args.length)&&['bash','webfetch','web_fetch'].includes(name)&&Object.hasOwn(choices,mode)){
    const p=tools[name==='bash'?name:'web_fetch']
    p.mode=choices[mode]
    if(adaptive)p.rate=args[2]
    else delete p.rate
    if(budget!==undefined)p.budget=Number(budget)
  }else if(cmd==='use'&&args.length===1&&Object.hasOwn(all,name)){
    prefs.tools=structuredClone(all[name])
  }else if(cmd==='save'&&args.length===1){
    validName(name)
    if(Object.hasOwn(saved,name))throw Error('已有该预设，请换一个名称')
    saved[name]=structuredClone(tools)
  }else throw Error(help)
  persist(prefs)
  console.log(show(prefs.tools))
}
try{await main(process.argv.slice(2))}
catch(e){console.error(e.code??(e instanceof SyntaxError?'预设 JSON 格式错误':e.message));process.exitCode=1}
