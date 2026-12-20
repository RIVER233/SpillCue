import type {Focus} from './index.ts'

type Partition={workspace:string,session:string,branch:string,agent:string,grant:string}
type Mention={key:string,turn:number,seq:number,epoch:string,revision:string}
function bucket(p:Partition){
  const parts=[p.workspace,p.session,p.branch,p.agent,p.grant]
  if(parts.some(x=>!x))throw Error('missing partition')
  return JSON.stringify(parts)
}

// A caller records an unambiguous, already completed target only. No raw tool
// output is stored here. Forks and permission changes get separate histories.
export class RecentTargets {
  private rows=new Map<string,Mention[]>()
  remember(p:Partition,m:Mention){
    const k=bucket(p)
    if(!m.revision||!m.epoch||!m.key)return
    const list=this.rows.get(k)??[]
    if(list.some(e=>e.seq>=m.seq))return
    list.push({...m})
    this.rows.set(k,list.filter(e=>e.epoch===m.epoch&&e.revision===m.revision&&e.turn>=m.turn-3).slice(-128))
  }
  resolve(p:Partition,f:Focus,turn:number,beforeSeq:number):Focus{
    const {prior:_,...current}=f
    if(f.target||f.toolTarget)return current
    const hit=this.rows.get(bucket(p))?.findLast(m=>m.turn<turn && turn-m.turn<=3 &&
      m.seq<beforeSeq && m.epoch===f.epoch && m.revision===f.revision)
    return hit?{...current,prior:{key:hit.key,epoch:hit.epoch,revision:hit.revision}}:current
  }
  clear(p:Partition){this.rows.delete(bucket(p))}
}
