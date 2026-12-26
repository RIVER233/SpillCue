import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { keep, plan, size } from '../core/index.ts'
import type { Input } from '../core/index.ts'

export type Scope={workspace:string,session:string,branch:string,grant:string}
export type Spill={
  saveText(input:{owner:{sessionId:string}, source:{kind:'tool',toolName:string,callId:string},
    suggestedName:string, content:string}):Promise<{locator:string,bytes:number}>
  readText(locator:string):Promise<string>
}
export type Cache={
  get(key:string):Promise<string|null>
  set(key:string,value:string,ttl:number):Promise<void>
  del(key:string):Promise<void>
}
const digest=(s:string)=>createHash('sha256').update(s).digest('hex')
function owner(s:Scope){
  const parts=[s.workspace,s.session,s.branch,s.grant]
  if(parts.some(x=>typeof x!=='string'||!x.trim()))throw Error('missing scope')
  return digest(JSON.stringify(parts))
}
const cacheKey=(scope:string,id:string)=>'evidence:v1:'+scope+':'+id
type Options={spill?:Spill,cache?:Cache,clock?:()=>number,cacheTimeoutMs?:number}
type Row={hash:string,expires:number,locator:string|null}

const busyMs=500
const startupMs=2000, startupSliceMs=50
const pause=new Int32Array(new SharedArrayBuffer(4))
function initialize(db:DatabaseSync){
  // A lock upgrade (notably journal_mode=WAL) can return SQLITE_BUSY without
  // invoking SQLite's busy handler. Retry only these idempotent startup steps.
  // Schema creation can instead spend the entire busy timeout in SQLite.
  // Keep each native wait short so a slow cold writer leaves room for retries.
  const deadline=performance.now()+startupMs
  let wait=2,remaining=startupMs
  for(;;){
    db.exec('PRAGMA busy_timeout='+Math.min(startupSliceMs,remaining))
    try{
      db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;')
      db.exec('CREATE TABLE IF NOT EXISTS entries ('+
        'id TEXT PRIMARY KEY, scope TEXT NOT NULL, expires INTEGER NOT NULL, hash TEXT NOT NULL, '+
        'body TEXT, locator TEXT, CHECK ((locator IS NULL) != (body IS NULL)));'+
        'CREATE INDEX IF NOT EXISTS expiry ON entries(expires)')
      break
    }catch(e){
      // The low byte also covers extended SQLITE_BUSY codes such as BUSY_RECOVERY.
      if(!(e instanceof Error)||!('errcode' in e)||typeof e.errcode!=='number'||(e.errcode&255)!==5)throw e
      if(performance.now()+wait>=deadline)throw e
      Atomics.wait(pause,0,0,wait)
      remaining=Math.floor(deadline-performance.now())
      if(remaining<=0)throw e
      wait=Math.min(wait*2,32)
    }
  }
  db.exec('PRAGMA busy_timeout='+busyMs)
}

export class Archive {
  private db:DatabaseSync
  private opt:Options
  private now:()=>number
  stats={hit:0,miss:0,cacheError:0,invalid:0,archiveReads:0}
  constructor(path:string,opt:Options={}){
    this.opt=opt
    this.now=opt.clock??Date.now
    this.db=new DatabaseSync(path)
    try{initialize(this.db)}
    catch(e){this.db.close();throw e}
  }
  private async cached<T>(fn:(c:Cache)=>Promise<T>){
    if(!this.opt.cache)return
    let timer:NodeJS.Timeout|undefined
    try{
      return await Promise.race([fn(this.opt.cache),new Promise<never>((_,reject)=>{
        timer=setTimeout(()=>reject(Error('cache timeout')),this.opt.cacheTimeoutMs??100)
      })])
    }catch{this.stats.cacheError++}
    finally{clearTimeout(timer)}
  }
  async put(scope:Scope,callId:string,text:string,ttlMs:number,toolName='bash'){
    const id=randomUUID(), key=owner(scope), expires=this.now()+ttlMs
    if(!text.isWellFormed() || text.includes('\0') || !callId || !Number.isSafeInteger(ttlMs)
        || ttlMs<1 || !Number.isSafeInteger(expires))throw Error('invalid archive input')
    let locator:string|null=null
    if(this.opt.spill){
      const ref=await this.opt.spill.saveText({owner:{sessionId:scope.session},
        source:{kind:'tool',toolName,callId},suggestedName:'result.txt',content:text})
      if(!ref.locator || ref.bytes!==size(text))throw Error('invalid spill')
      locator=ref.locator
    }
    if(this.now()>=expires)throw Error('expired')
    this.db.prepare('INSERT INTO entries VALUES(?,?,?,?,?,?)')
      .run(id,key,expires,digest(text),locator===null?text:null,locator)
    return id
  }
  async read(scope:Scope,id:string,range?:{first:number,last:number},onMissing?:()=>Promise<string|null>):Promise<string|null>{
    const key=owner(scope)
    const query=this.db.prepare('SELECT hash,expires,locator FROM entries WHERE id=? AND scope=? AND expires>?')
    const row=query.get(id,key,this.now()) as Row|undefined
    if(!row)return null
    const name=cacheKey(key,id)
    let text=await this.cached(c=>c.get(name))
    if(text!=null && digest(text)!==row.hash){this.stats.invalid++;text=null}
    if(text==null){
      if(this.opt.cache)this.stats.miss++
      this.stats.archiveReads++
      if(row.locator!==null){
        if(!this.opt.spill)return null
        try{text=await this.opt.spill.readText(row.locator)}catch(error){
          // A missing host file may have a separately authorized copy in the
          // same session. Never use this for denial, corruption or expiry.
          if((error as NodeJS.ErrnoException)?.code!=='ENOENT'||!onMissing)return null
          text=await onMissing()
        }
      }else{
        text=this.db.prepare('SELECT body FROM entries WHERE id=? AND scope=?').get(id,key)?.body as string|undefined
      }
      if(typeof text!=='string'||digest(text)!==row.hash){this.stats.invalid++;return null}
      const body=text
      if(row.expires>this.now())await this.cached(c=>c.set(name,body,Math.max(1,row.expires-this.now())))
    }else this.stats.hit++
    if(!query.get(id,key,this.now()))return null
    if(!range)return text
    const {first,last}=range
    if(!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first<1||last<first)throw Error('bad range')
    // Bound allocations to the returned span, preserving CR and trailing empty lines.
    let start=0
    for(let n=1;n<first;n++){
      const pos=text.indexOf('\n',start)
      if(pos<0)return null
      start=pos+1
    }
    let end=start-1
    for(let n=first;n<=last;n++){
      end=text.indexOf('\n',end+1)
      if(end<0)return n===last?text.slice(start):null
    }
    return text.slice(start,end)
  }
  async revoke(scope:Scope,id:string){
    const key=owner(scope)
    const changed=this.db.prepare('DELETE FROM entries WHERE id=? AND scope=?').run(id,key).changes
    if(changed)await this.cached(c=>c.del(cacheKey(key,id)))
    return changed
  }
  sweep(){return this.db.prepare('DELETE FROM entries WHERE expires<=?').run(this.now()).changes}
  close(){this.db.close()}
}

// Adapter boundary: caller must supply a trusted scope, a working
// recall tool and permission check. No mutation of any host message here.
export async function preview(archive:Archive,scope:Scope,input:Input,
  opts:{live?:boolean,canRecall?:()=>boolean,ttlMs?:number,accept?:(trial:Readonly<ReturnType<typeof plan>>)=>boolean}={}){
  if(!opts.live)return keep(input,'observe')
  const trial=plan(input,'0'.repeat(36))
  if(trial.action==='keep')return trial
  let id:string|undefined
  try{
    if(opts.accept&&!opts.accept(trial))return keep(input,'adaptive_hold')
    if(!opts.canRecall?.())return keep(input,'no_recovery')
    const {text,kind}=input
    id=await archive.put(scope,input.id,text,opts.ttlMs??3600000,kind==='web'?'web_fetch':kind==='markdown'?'markdown':'bash')
    // The trial's UUID placeholder and actual UUID have equal ASCII length.
    // Substitute only the reference in the generated first line.
    if(await archive.read(scope,id)===text&&opts.canRecall()){
      const header=/^\[extract \d+ lines \| recall 0{36}\]/
      if(header.test(trial.text)){
        const projected=trial.text.replace(header,h=>h.slice(0,-37)+id+']')
        return {...trial,text:projected,action:'ready' as const,reference:id}
      }
    }
  }catch{ /* fail open to the original tool result */ }
  if(id)try{await archive.revoke(scope,id)}catch{ /* expired metadata can be swept */ }
  return keep(input,'verification_failed')
}
