#!/usr/bin/env node
import {fileURLToPath} from 'node:url'
import {spawnHost} from './local/host.mjs'

const [cmd,...args]=process.argv.slice(2)
if(cmd==='preview'||cmd==='recall'){
  const {run}=await import('./local/pipe.mjs')
  try{await run(cmd,args)}catch(e){console.error(e.message);process.exitCode=1}
}else if(cmd==='pi'){
  const entry=fileURLToPath(new URL('./pi/index.js',import.meta.url))
  const mode=['--observe','--on','--recover'].includes(args[0])?args.shift().slice(2):'observe'
  let rate=process.env.SPILLCUE_RATE
  const idx=args.indexOf('--rate')
  if(idx>=0){rate=args[idx+1];args.splice(idx,2);if(!rate)throw Error('Supply a tariff name after --rate')}
  const env={...process.env,SPILLCUE_PI:mode,...(rate?{SPILLCUE_RATE:rate}:{})}
  const child=spawnHost('pi',['-e',entry,...args],{stdio:'inherit',env})
  if(child.error)console.error(child.error.code==='ENOENT'
    ? 'Could not launch pi. Check that the Pi coding agent is on PATH.'
    : 'Could not launch pi: '+child.error.message)
  process.exitCode=child.status??1
}else if(!cmd||cmd==='--help'||cmd==='help'){
  console.log(`SpillCue · reversible tool output previews
Standalone
  spillcue preview --session ID [--kind shell|markdown] [--focus TARGET] [--budget BYTES] [--json] < input
  spillcue recall --session ID REF FIRST LAST
Pi
  spillcue pi [--observe|--on|--recover] [Pi options]
DeepSeek Harness
  spillcue run [--session-id ID] "task"
  spillcue recover --session-id ID "task"
  spillcue status | preset | use NAME | save NAME | patch
  spillcue set bash|webfetch observe|on|off|auto [BYTES]
  spillcue set bash|webfetch adaptive RATE [BYTES]
  spillcue qa fixture | qa RATE BEFORE AFTER
Costs
  spillcue cost RATE BEFORE [AFTER] | cost --list`)
}else{
  await import('./dsh/cli.mjs')
}
