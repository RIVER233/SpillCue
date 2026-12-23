import {spawnSync} from 'node:child_process'
import {statSync} from 'node:fs'
import {delimiter, extname, isAbsolute, join} from 'node:path'

const windows=process.platform==='win32'
const batch=/\.(?:cmd|bat)$/i
const maxCommandLine=8191

function setting(env,name){
  const key=Object.keys(env).find(key=>key.toLowerCase()===name.toLowerCase())
  return key===undefined?undefined:env[key]
}

function isFile(path){
  try{return statSync(path).isFile()}catch{return false}
}

// npm installs CLIs as .cmd shims on Windows. cmd.exe must start those shims,
// and it needs their full path so %~dp0 still points at the package directory.
function find(name,env){
  const exts=(setting(env,'PATHEXT')??'.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
  // Try the PATHEXT spelling and its lowercase form: npm writes `.cmd`, while
  // PATHEXT usually contains `.CMD`, and some Windows directories are
  // case-sensitive.
  // A dot in a command name does not prove it already has an extension:
  // npm can install `my.tool` as `my.tool.cmd`. Try the literal spelling for
  // explicit extensions, then all PATHEXT alternatives.
  const extended=exts.flatMap(ext=>[...new Set([name+ext,name+ext.toLowerCase()])])
  const names=extname(name)?[...new Set([name,...extended])]:extended
  const files=dir=>names.map(file=>join(dir,file)).find(isFile)
  if(isAbsolute(name)||/[\\/]/.test(name))return files('')??undefined
  for(const dir of (setting(env,'PATH')??'').split(delimiter)){
    const path=dir.replace(/^"(.*)"$/,'$1')
    if(!path)continue
    const found=files(path)
    if(found)return found
  }
}

// cmd.exe expands %VAR% even inside quotes. An empty substring of %cd%
// interrupts that expansion without changing the argument. Cross-spawn uses
// the same trick; see its escape.js for the rationale.
const escapePercent=value=>value.replace(/%/g,'%%cd:~,%')

// A batch file usually forwards %* to its target, so cmd.exe parses arguments
// a second time. Quoting both times and doubling embedded quotes keeps them
// literal through both parses.
function batchArgument(value){
  const text=String(value)
  if(/[\r\n]/.test(text))throw Error('Host command arguments cannot contain line breaks on Windows')
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/.test(text))
    throw Error('Host command arguments cannot contain control characters on Windows')
  let quoted='"', backslashes=0
  for(const char of text){
    if(char==='\\')backslashes++
    else if(char==='"'){quoted+='\\'.repeat(backslashes*2)+'""';backslashes=0}
    else{quoted+='\\'.repeat(backslashes)+char;backslashes=0}
  }
  return escapePercent(quoted+'\\'.repeat(backslashes*2)+'"')
}

// Run a host agent command. On Windows, npm .cmd shims cannot be started
// directly; native .exe binaries are still spawned directly.
export function spawnHost(name,args,options={}){
  if(!windows||options.shell)return spawnSync(name,args,options)
  const env=options.env??process.env
  const file=find(name,env)
  if(!file)return spawnSync(name,args,options)
  if(!batch.test(file))return spawnSync(file,args,options)
  try{
    const comspec=setting(env,'ComSpec')??process.env.ComSpec??'cmd.exe'
    const line='"'+escapePercent(file)+'" '+args.map(batchArgument).join(' ')
    const command='/d /e:on /v:off /s /c "'+line+'"'
    // cmd.exe truncates long command lines. Fail before spawning rather than
    // letting a truncated quote or argument change what reaches the shim.
    if(comspec.length+1+command.length>maxCommandLine)
      throw Error('Host command line exceeds the Windows cmd.exe limit')
    return spawnSync(comspec,
      ['/d','/e:on','/v:off','/s','/c','"'+line+'"'],
      {...options,windowsVerbatimArguments:true})
  }catch(error){
    // Keep the spawn-shaped result so callers report the existing error path.
    return {pid:undefined,output:null,stdout:null,stderr:null,status:null,signal:null,error}
  }
}
