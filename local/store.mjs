import {mkdirSync,lstatSync} from 'node:fs'
import {homedir} from 'node:os'
import {isAbsolute,join} from 'node:path'
import {Archive} from '../dist/storage/archive.js'

// Single-user storage. A model argument must never select a database.
export function openLocal(host){
  if(!['cli','pi'].includes(host))throw Error('Unsupported host')
  const root=process.env.SPILLCUE_HOME||join(homedir(),'.spillcue')
  if(!isAbsolute(root))throw Error('SPILLCUE_HOME must be absolute')
  mkdirSync(root,{recursive:true,mode:0o700})
  const dir=lstatSync(root)
  if(!dir.isDirectory()||process.getuid&&(dir.uid!==process.getuid()||(dir.mode&0o077)!==0))
    throw Error('Expected a private directory')
  const path=join(root,host+'.sqlite')
  const file=lstatSync(path,{throwIfNoEntry:false})
  if(file&&!file.isFile())throw Error('Invalid archive file')
  const db=new Archive(path)
  try{db.sweep();return db}catch(e){db.close();throw e}
}
export const ttlMs=24*60*60*1000
export const maxBytes=4*1024*1024
export function checkRange(ref,first,last){
  return typeof ref==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(ref)&&
    Number.isSafeInteger(first)&&Number.isSafeInteger(last)&&first>0&&last>=first&&last-first<80
}
