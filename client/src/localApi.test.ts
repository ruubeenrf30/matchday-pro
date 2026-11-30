import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getLocalBackup,
  getPendingSyncCount,
  localDb,
} from './localDb'
import {
  initializeAppData,
  localApiRequest,
  planBackupMerge,
  resolveBackupConflicts,
  synchronizeLocalData,
} from './localApi'
import { addLiveEvent, getLiveEvents, resetCurrentLiveSet, saveLiveSession, undoLastLiveEvent } from './liveMatchStore'

describe('offline data layer', () => {
  beforeEach(async () => {
    await localDb.delete()
    await localDb.open()
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    await localDb.delete()
  })

  it('boots from the local seed when the API is unavailable and persists it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))

    await expect(initializeAppData('/api')).resolves.toBe('seed')
    await expect(localApiRequest<Array<{ id:number }>>('/players')).resolves.toHaveLength(16)
    await expect(localApiRequest<Array<{ name:string }>>('/events')).resolves.toEqual(
      expect.arrayContaining([expect.objectContaining({ name:'Liga de Viernes' })]),
    )
    await expect(initializeAppData('/api')).resolves.toBe('existing')
  })

  it('persists live match actions and timer preferences locally with undo in the sync queue', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await initializeAppData('/api')
    const event=await addLiveEvent({
      match_id:1,kind:'GOAL',side:'home',player_id:1,period:'1.ª parte',elapsed_seconds:347,
    })
    await saveLiveSession({
      match_id:1,period:'1.ª parte',elapsed_seconds:347,half_minutes:25,
      extra_time:true,penalties:false,point_rule:'golden',
    })
    expect(await getLiveEvents(1)).toEqual([expect.objectContaining({id:event.id,elapsed_seconds:347})])
    expect(await localDb.liveSessions.get(1)).toMatchObject({elapsed_seconds:347,extra_time:true})
    expect(await getPendingSyncCount()).toBe(1)

    await expect(undoLastLiveEvent(1)).resolves.toMatchObject({id:event.id})
    expect(await getLiveEvents(1)).toEqual([])
    expect(await getPendingSyncCount()).toBe(2)

    await addLiveEvent({match_id:1,kind:'GAME',side:'home',player_id:null,period:'Partido',elapsed_seconds:400})
    await addLiveEvent({match_id:1,kind:'GAME',side:'away',player_id:null,period:'Partido',elapsed_seconds:430})
    await addLiveEvent({match_id:1,kind:'SET',side:'home',player_id:null,period:'Partido',elapsed_seconds:500})
    await addLiveEvent({match_id:1,kind:'GAME',side:'away',player_id:null,period:'Partido',elapsed_seconds:520})
    const reset=await resetCurrentLiveSet(1)
    expect(reset).toHaveLength(1)
    expect(await getLiveEvents(1)).toHaveLength(3)
    expect(await getPendingSyncCount()).toBe(7)
  })

  it('generates local league fixtures and stores match results, ELO, and pending operations', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await initializeAppData('/api')

    const event = await localApiRequest<{ id:number }>('/events', {
      method:'POST',
      body:JSON.stringify({ name:'Liga local', sport:'FUTBOL7', format:'LIGA' }),
    })
    const home = await localApiRequest<{ id:number }>('/teams', {
      method:'POST',
      body:JSON.stringify({ event_id:event.id, name:'Local', sport:'FUTBOL7', player_ids:[5,6] }),
    })
    const away = await localApiRequest<{ id:number }>('/teams', {
      method:'POST',
      body:JSON.stringify({ event_id:event.id, name:'Visitante', sport:'FUTBOL7', player_ids:[7,8] }),
    })
    const fixtures = await localApiRequest<Array<{ id:number; home_team_id:number; away_team_id:number }>>(
      `/events/${event.id}/generate-fixtures`,
      { method:'POST', body:JSON.stringify({}) },
    )

    expect(fixtures).toHaveLength(1)
    expect(fixtures[0]).toMatchObject({ home_team_id:home.id, away_team_id:away.id })
    await localApiRequest(`/matches/${fixtures[0].id}/result`, {
      method:'POST',
      body:JSON.stringify({ home_score:2, away_score:0, mvp_player_id:5, stats:[{ player_id:5, goals:1 }] }),
    })

    const players = await localApiRequest<Array<{ id:number; elo:number }>>('/players')
    expect(players.find(player => player.id === 5)?.elo).toBe(99)
    expect((await getLocalBackup()).data.elo_history).toHaveLength(4)
    expect(await getPendingSyncCount()).toBe(5)
  })

  it('creates local americano rotations and restores validated JSON backups', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await initializeAppData('/api')

    const event = await localApiRequest<{ id:number }>('/events', {
      method:'POST',
      body:JSON.stringify({ name:'Americano local', sport:'PADEL', format:'AMERICANO_PADEL' }),
    })
    for (const [name, player_ids] of [
      ['Grupo A',[1,2,3,4]],
      ['Grupo B',[5,6,7,8]],
    ] as const) {
      await localApiRequest('/teams', {
        method:'POST',
        body:JSON.stringify({ event_id:event.id, name, sport:'PADEL', player_ids }),
      })
    }
    const fixtures = await localApiRequest<Array<{ home_team_id:number; away_team_id:number }>>(
      `/events/${event.id}/generate-fixtures`,
      { method:'POST', body:JSON.stringify({}) },
    )
    expect(fixtures).toHaveLength(14)

    const backup = await getLocalBackup()
    backup.data.players[0].name = 'Nombre restaurado'
    await localApiRequest('/backup/import', {
      method:'POST',
      body:JSON.stringify({ confirmation:'RESTAURAR', backup }),
    })
    expect((await localApiRequest<Array<{ id:number; name:string }>>('/players'))
      .find(player => player.id === 1)?.name).toBe('Nombre restaurado')
  })

  it('publishes the merged snapshot with a server revision and clears the sync queue', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await initializeAppData('/api')
    await localApiRequest('/players', {
      method:'POST',
      body:JSON.stringify({ name:'Jugador local', preferred_sport:'PADEL', elo:50 }),
    })
    const remote = await getLocalBackup()
    remote.revision = 'a'.repeat(64)
    const fetchMock = vi.fn(async (_input:RequestInfo|URL, init?:RequestInit) => {
      if (!init?.method) return new Response(JSON.stringify(remote), { status:200 })
      return new Response(JSON.stringify({ ok:true }), { status:200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(synchronizeLocalData('/api')).resolves.toEqual({ status:'synced' })
    const importCall = fetchMock.mock.calls.find(([,init]) => init?.method === 'POST')
    expect(JSON.parse(String(importCall?.[1]?.body)).expectedRevision).toBe('a'.repeat(64))
    expect(await getPendingSyncCount()).toBe(0)
    expect(await localDb.players.where('name').equals('Jugador local').count()).toBe(1)
  })

  it('flags divergent edits while merging independent changes automatically', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await initializeAppData('/api')
    const base = await getLocalBackup()
    const local = structuredClone(base)
    const remote = structuredClone(base)
    local.data.players[0].name = 'Cambio local'
    remote.data.players[0].name = 'Cambio remoto'
    local.data.players[1].name = 'Solo local'
    remote.data.players[2].name = 'Solo servidor'

    const plan = planBackupMerge(base, local, remote)

    expect(plan.conflicts).toEqual([
      expect.objectContaining({ table:'players', key:'1' }),
    ])
    expect(plan.automatic.players).toEqual(expect.arrayContaining([
      expect.objectContaining({ id:2, name:'Solo local' }),
      expect.objectContaining({ id:3, name:'Solo servidor' }),
    ]))
    expect(resolveBackupConflicts(plan, { 'players:1':'remote' }).players)
      .toEqual(expect.arrayContaining([expect.objectContaining({ id:1, name:'Cambio remoto' })]))
  })
})
