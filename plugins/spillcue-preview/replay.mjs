import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve,dirname,basename} from 'node:path'
import {SpillCue} from './index.mjs'

const node=process.execPath, cli=process.env.SPILLCUE_CLI
if (!cli) throw Error('Set SPILLCUE_CLI to the absolute path of spillcue/cli.mjs.')
const tmp=mkdtempSync(join(tmpdir(),'spillcue-replay-'))
try {
  const other=join(tmp,'other')
  mkdirSync(other)
  process.env.SPILLCUE_HOME=join(tmp,'archive')
  process.env.SPILLCUE_NODE=node
  const cmd=(args,input,cwd=tmp)=>spawnSync(node,args,{cwd,input,encoding:'utf8',timeout:12000,windowsHide:true})
  const fixture=cmd([cli,'qa','fixture'])
  assert.equal(fixture.status,0)
  const text=fixture.stdout
  assert.ok(Buffer.byteLength(text)>4000)
  const target=fileURLToPath(new URL('./claude.mjs',import.meta.url))
  const cc=(overrides={})=>{
    const event={hook_event_name:'PostToolUse',tool_name:'Bash',session_id:'fixture',cwd:tmp,
      tool_input:{command:'npm test'},tool_response:{stdout:text,stderr:'',interrupted:false,isImage:false},...overrides}
    const run=cmd([target],JSON.stringify(event))
    assert.equal(run.status,0)
    return run.stdout?JSON.parse(run.stdout).hookSpecificOutput.updatedToolOutput.stdout:null
  }
  const oc=await SpillCue({directory:tmp})
  const preview=async (changes={})=>{
    const out={output:text,title:'Tests',metadata:{exit:0,...changes}}
    await oc['tool.execute.after']({tool:'bash',sessionID:'fixture',callID:'1',args:{command:'npm test'}},out)
    return out.output
  }
  delete process.env.SPILLCUE_PREVIEW
  assert.equal(cc(),null); assert.equal(await preview(),text)
  process.env.SPILLCUE_PREVIEW='on'
  assert.equal(cc({tool_name:'Read'}),null)
  assert.equal(cc({session_id:''}),null)
  assert.equal(cc({tool_response:{stdout:text,stderr:'problem'}}),null)
  assert.equal(cc({tool_input:{command:'spillcue recall --session demo'}}),null)
  assert.equal(await preview({truncated:true}),text)
  assert.equal(await preview({exit:1}),text)
  const ids=[]
  for(const result of [cc(),await preview()]){
    assert.match(result,/FAILED tests\/cart/)
    assert.ok(Buffer.byteLength(result)<Buffer.byteLength(text))
    const [,session,ref]=result.match(/--session ([a-z0-9-]+) ([a-f0-9-]+) FIRST LAST/)
    ids.push(session)
    const recall=[cli,'recall','--session',session,ref,'1','1']
    const answer=cmd(recall)
    assert.equal(answer.status,0)
    assert.equal(answer.stdout.trimEnd(),text.split('\n')[0].trimEnd())
    assert.notEqual(cmd(recall,undefined,other).status,0)
    recall[3]+='-other'
    assert.notEqual(cmd(recall).status,0)
    console.log(session.split('-')[0],Buffer.byteLength(text),'->',Buffer.byteLength(result),'bytes; recall and isolation OK')
  }
  assert.notEqual(ids[0],ids[1])
  process.env.SPILLCUE_CLI=join(tmp,'absent.mjs')
  assert.equal(cc(),null)
  assert.equal(await preview(),text)
  console.log('Opt-in, input guards and unavailable CLI fallback OK')
} finally {
  assert.equal(dirname(resolve(tmp)), resolve(tmpdir()))
  assert.match(basename(tmp),/^spillcue-replay-[a-z0-9]{6}$/i)
  rmSync(tmp,{recursive:true,force:true})
}
