import {readFile} from 'node:fs/promises'
import {isAbsolute,relative} from 'node:path'
import type {Cache,Spill} from './archive.ts'

// Requires a private, host-controlled spill root. Locators never come from text.
type Writer=(args:{root:string,sessionId:string,suggestedName:string,content:string})=>
  Promise<{path:string,bytes:number}>
export function spillFiles(root:string,write:Writer):Spill{
  return {
    async saveText({owner,suggestedName,content}){
      const result=await write({root,sessionId:owner.sessionId,suggestedName,content})
      return {locator:result.path,bytes:result.bytes}
    },
    readText(path){
      const child=relative(root,path)
      if(!isAbsolute(path)||!child||child.startsWith('..')||isAbsolute(child))throw Error('invalid locator')
      return readFile(path,'utf8')
    }
  }
}

// Caller owns connection, credentials and teardown. Only an optional cache.
export function redisCache(client:{
  get(key:string):Promise<string|null>,
  set(key:string,value:string,options:{PX:number}):Promise<unknown>,
  del(key:string):Promise<unknown>
}):Cache{
  return {
    get:key=>client.get(key),
    set:async(key,body,ttl)=>{await client.set(key,body,{PX:ttl})},
    del:async key=>{await client.del(key)}
  }
}
