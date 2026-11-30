import { localDb, type Sport } from './localDb'

const keyFor = (sport:Sport) => `todayConvocation:${sport}`

export async function getTodayConvocation(sport:Sport):Promise<number[]> {
  const record=await localDb.meta.get(keyFor(sport))
  if (!Array.isArray(record?.value)) return []
  return [...new Set(record.value.filter((id):id is number=>Number.isSafeInteger(id)&&id>0))]
}

export async function saveTodayConvocation(sport:Sport,playerIds:number[]):Promise<void> {
  const uniqueIds=[...new Set(playerIds.filter(id=>Number.isSafeInteger(id)&&id>0))]
  await localDb.meta.put({key:keyFor(sport),value:uniqueIds})
}

export async function clearTodayConvocation(sport:Sport):Promise<void> {
  await localDb.meta.delete(keyFor(sport))
}
