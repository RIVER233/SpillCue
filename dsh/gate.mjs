// DSH rc.2 logs the summary and its surface replacement separately.
// Track only a complete, non-command transaction in this session.
export function advance(state,event){
  const {type,data,seq}=event
  const tx=state.tx
  switch(type){
    case 'compaction/start':
      state.open=true
      state.tx=Number.isSafeInteger(data.turn)&&data.turn>=0&&data.compactionId!=null&&
        data.sourceCommandId===undefined
        ? {id:data.compactionId,turn:data.turn,start:seq}:undefined
      break
    case 'compaction/summary':
      if(tx&&data.compactionId===tx.id&&data.sourceCommandId===undefined&&data.summary?.length)
        tx.summary=seq
      else state.tx=undefined
      break
    case 'user/message':
      if(tx&&seq===tx.summary+1&&event.surfaceOp?.op==='replace'&&
        event.sourceEventSeqs?.[0]===tx.start&&event.sourceEventSeqs[1]===tx.summary)
        tx.replaced=true
      break
    case 'compaction/end':
      if(tx?.replaced&&tx.id===data.compactionId&&tx.turn===data.turn&&
        data.error===undefined&&data.sourceCommandId===undefined)state.enabled=true
      state.open=false
      state.tx=undefined
  }
}

export async function restore(session,end,signal){
  const state={}
  for(let from=0;from<end;from+=128){
    signal.throwIfAborted()
    const rows=await session.readEvents(from,Math.min(from+128,end))
    for(const event of rows)if(session.isOwnSeq(event.seq))advance(state,event)
  }
  return state
}
