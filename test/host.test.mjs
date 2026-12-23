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
  const args=['plain','with space','a&b|c','100% and %PATH%','a"b','trail\\','中文 🧪']
  const path=process.env.PATH
  try{
    writeFileSync(join(dir,'echo.mjs'),'process.stdout.write(JSON.stringify(process.argv.slice(2)))')
    writeFileSync(join(dir,name+'.cmd'),
      `@echo off\r\n"${process.execPath}" "%~dp0echo.mjs" %*\r\n`)
    process.env.PATH=dir+';'+(path??'')
    const result=spawnHost(name,args,{encoding:'utf8'})
    assert.equal(result.error,undefined)
    assert.equal(result.status,0)
    assert.deepEqual(JSON.parse(result.stdout),args)
    const broken=spawnHost(name,['one\ntwo'],{encoding:'utf8'})
    assert.match(broken.error?.message??'',/line breaks/)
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
