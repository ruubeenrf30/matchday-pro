import { localDb, type LiveEventKind, type LiveEventRecord, type LiveSessionRecord } from './localDb'

export async function getLiveEvents(matchId: number): Promise<LiveEventRecord[]> {
  return (await localDb.liveEvents.where('match_id').equals(matchId).toArray())
    .sort((a,b)=>a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id))
}

export async function addLiveEvent(
  input: Omit<LiveEventRecord, 'id' | 'created_at'>,
): Promise<LiveEventRecord> {
  const event: LiveEventRecord = { ...input, id: crypto.randomUUID(), created_at:'' }
  await localDb.transaction('rw', localDb.liveEvents, localDb.syncQueue, async () => {
    const previous=await localDb.liveEvents.where('match_id').equals(event.match_id).toArray()
    const latest=previous.reduce((value,row)=>Math.max(value,Date.parse(row.created_at)),0)
    event.created_at=new Date(Math.max(Date.now(),latest+1)).toISOString()
    await localDb.liveEvents.add(event)
    await localDb.syncQueue.add({
      method:'POST',
      path:`/matches/${event.match_id}/live-events`,
      body:JSON.stringify(event),
      created_at:event.created_at,
    })
  })
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('matchday-local-change'))
  return event
}

export async function undoLastLiveEvent(matchId: number): Promise<LiveEventRecord | undefined> {
  const events=await getLiveEvents(matchId)
  const last=events[events.length-1]
  if (!last) return undefined
  await localDb.transaction('rw', localDb.liveEvents, localDb.syncQueue, async () => {
    await localDb.liveEvents.delete(last.id)
    await localDb.syncQueue.add({
      method:'DELETE',
      path:`/matches/${matchId}/live-events/${last.id}`,
      body:JSON.stringify({ event_id:last.id }),
      created_at:new Date().toISOString(),
    })
  })
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('matchday-local-change'))
  return last
}

export async function resetCurrentLiveSet(matchId: number): Promise<LiveEventRecord[]> {
  const events=await getLiveEvents(matchId)
  let boundary=-1
  for(let index=0;index<events.length;index++){
    if(events[index].kind==='SET')boundary=index
  }
  const removed=events.slice(boundary+1).filter(event=>event.kind==='GAME')
  if(!removed.length)return []
  await localDb.transaction('rw',localDb.liveEvents,localDb.syncQueue,async()=>{
    await localDb.liveEvents.bulkDelete(removed.map(event=>event.id))
    await localDb.syncQueue.bulkAdd(removed.map(event=>({
      method:'DELETE',
      path:`/matches/${matchId}/live-events/${event.id}`,
      body:JSON.stringify({event_id:event.id}),
      created_at:new Date().toISOString(),
    })))
  })
  if(typeof window!=='undefined')window.dispatchEvent(new Event('matchday-local-change'))
  return removed
}

export async function saveLiveSession(session: LiveSessionRecord): Promise<void> {
  await localDb.liveSessions.put(session)
}

export async function removeLiveSession(matchId: number): Promise<void> {
  await localDb.liveSessions.delete(matchId)
}

export function isLiveEventKind(value: string): value is LiveEventKind {
  return ['GOAL','ASSIST','YELLOW_CARD','RED_CARD','GAME','SET'].includes(value)
}
