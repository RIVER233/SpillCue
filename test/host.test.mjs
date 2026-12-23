import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {spawnHost} from '../local/host.mjs'

test('host commands launch directly or through a Windows .cmd shim',t=>{
  if(process.platform!=='win32'){
    const result=spawnHost(process.execPath,['-e',"process.stdout.write('ok')"],{encoding:'utf8'})
    assert.equal(result.status,0)
    assert.equal(result.stdout,'ok')
    return
  }
  const dir=mkdtempSync(join(tmpdir(),'spillcue-host-'))
  const name='spillcue-host-'+process.pid
  const dotted='spillcue.tool-'+process.pid
  const args=['plain','with space','a\tb','a&b|c','quotes " and metachar & |','100% and %PATH%',
    'a"b','trail\\','中文 🧪','']
  const path=process.env.PATH
  try{
    writeFileSync(join(dir,'echo.mjs'),'process.stdout.write(JSON.stringify(process.argv.slice(2)))')
    const shim=`@echo off\r\n"${process.execPath}" "%~dp0echo.mjs" %*\r\n`
    writeFileSync(join(dir,name+'.cmd'),shim)
    writeFileSync(join(dir,dotted+'.cmd'),shim)
    process.env.PATH=dir+';'+(path??'')
    const result=spawnHost(name,args,{encoding:'utf8'})
    assert.equal(result.error,undefined)
    assert.equal(result.status,0)
    assert.deepEqual(JSON.parse(result.stdout),args)
    // A dot in an npm command name is not necessarily a file extension.
    const viaDotted=spawnHost(dotted,['dotted command'],{encoding:'utf8'})
    assert.equal(viaDotted.error,undefined)
    assert.deepEqual(JSON.parse(viaDotted.stdout),['dotted command'])
    // Plain environment objects may spell PATH as Path, as Windows does.
    const custom=spawnHost(name,['supplied environment'],{encoding:'utf8',env:{
      Path:dir+';'+(path??''),PATHEXT:'.CMD',ComSpec:process.env.ComSpec,
      SystemRoot:process.env.SystemRoot,windir:process.env.windir
    }})
    assert.equal(custom.error,undefined)
    assert.deepEqual(JSON.parse(custom.stdout),['supplied environment'])
    for(const [bad,pattern] of [['one\ntwo',/line breaks/],['one\rtwo',/line breaks/],
      ['null\0byte',/control characters/],['\x1b[31mred',/control characters/],['nel\u0085line',/control characters/]]){
      const rejected=spawnHost(name,[bad],{encoding:'utf8'})
      assert.equal(rejected.status,null)
      assert.match(rejected.error?.message??'',pattern)
    }
    // cmd.exe silently truncates long lines; reject them before they can
    // alter quoting or drop the closing quote.
    const tooLong=spawnHost(name,['x'.repeat(9000)],{encoding:'utf8'})
    assert.equal(tooLong.status,null)
    assert.match(tooLong.error?.message??'',/exceeds .*cmd\.exe limit/)
  }finally{
    if(path===undefined)delete process.env.PATH
    else process.env.PATH=path
    rmSync(dir,{recursive:true,force:true})
  }
})

test('a missing host still reports ENOENT',()=>{
  const result=spawnHost('spillcue-missing-'+process.pid,[])
  assert.equal(result.error?.code,'ENOENT')
})
