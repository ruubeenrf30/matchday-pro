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
  validateLocalBackup,
} from './localApi'
import { addLiveEvent, getLiveEvents, resetCurrentLiveSet, saveLiveSession, undoLastLiveEvent } from './liveMatchStore'
import { clearTodayConvocation, getTodayConvocation, saveTodayConvocation } from './todayConvocation'

async function addTestPlayers(count=8,sport:'PADEL'|'FUTBOL7'='FUTBOL7') {
  await localDb.players.bulkAdd(Array.from({length:count},(_,index)=>({
    id:index+1,
    name:`Fixture ${index+1}`,
    nickname:null,
    preferred_sport:sport,
    elo:index===0?88:index===4?91:50,
    position:null,
    created_at:'2026-01-01T00:00:00.000Z',
  })))
}

async function addLegacyDemoSnapshot() {
  const rows=[
    ['Álex Martín','Alex','PADEL',88,'Revés'],['Nerea López','Neri','PADEL',82,'Drive'],
    ['Carlos Ruiz','Carlitos','PADEL',79,'Revés'],['Marta Vidal','MV','PADEL',85,'Drive'],
    ['Hugo Sánchez','El Muralla','FUTBOL7',91,'Portero'],['Lucía Torres','Lu','FUTBOL7',84,'Delantero'],
    ['Javier Gil','Javi','FUTBOL7',76,'Medio'],['Sofía Ramos','Sofi','FUTBOL7',81,'Defensa'],
    ['Diego Navarro','El Cohete','FUTBOL7',89,'Delantero'],['Paula Castro','Pau','PADEL',73,'Revés'],
    ['Marcos León','Mark','PADEL',77,'Drive'],['Irene Molina','Irene','FUTBOL7',80,'Medio'],
    ['Rubén Vega','Rube','FUTBOL7',86,'Defensa'],['Clara Ortiz','Clau','PADEL',83,'Drive'],
    ['Pablo Serrano','Pablo','FUTBOL7',75,'Portero'],['Andrea Peña','Andy','PADEL',78,'Revés'],
  ] as const
  await localDb.players.bulkAdd(rows.map(([name,nickname,preferred_sport,elo,position],index)=>({
    id:index+1,name,nickname,preferred_sport,elo,position,created_at:'2026-01-01T00:00:00.000Z',
  })))
  await localDb.events.add({id:1,name:'Liga de Viernes',sport:'PADEL',format:'LIGA',status:'ACTIVO',created_at:'2026-01-01T00:00:00.000Z'})
  await localDb.teams.bulkAdd(['Los Hurricanes','Smash Brothers','Redes Negras','Punto de Oro'].map((name,index)=>({
    id:index+1,event_id:1,name,sport:'PADEL',created_at:'2026-01-01T00:00:00.000Z',
  })))
  await localDb.teamMembers.bulkAdd(Array.from({length:8},(_,index)=>({
    id:`${Math.floor(index/2)+1}:${index+1}`,team_id:Math.floor(index/2)+1,player_id:index+1,
  })))
  await localDb.eventParticipants.bulkAdd(Array.from({length:4},(_,index)=>({
    id:`1:${index+1}:null`,event_id:1,team_id:index+1,player_id:null,
  })))
  await localDb.matches.bulkAdd([
    {id:1,event_id:1,round_name:'Jornada 1',home_team_id:1,away_team_id:2,home_score:6,away_score:4,sport_score:'6-3, 6-4',status:'FINALIZADO',mvp_player_id:1,played_at:null,created_at:'2026-01-01T00:00:00.000Z'},
    {id:2,event_id:1,round_name:'Jornada 2',home_team_id:3,away_team_id:4,home_score:3,away_score:6,sport_score:'4-6, 5-7',status:'FINALIZADO',mvp_player_id:7,played_at:null,created_at:'2026-01-01T00:00:00.000Z'},
    {id:3,event_id:1,round_name:'Jornada 3',home_team_id:1,away_team_id:3,home_score:0,away_score:0,sport_score:null,status:'PROGRAMADO',mvp_player_id:null,played_at:null,created_at:'2026-01-01T00:00:00.000Z'},
  ])
  await localDb.matchStats.bulkAdd([
    {id:1,match_id:1,player_id:1,goals:0,assists:0,yellow_cards:0,red_cards:0,points_won:14},
    {id:2,match_id:1,player_id:2,goals:0,assists:0,yellow_cards:0,red_cards:0,points_won:12},
    {id:3,match_id:2,player_id:7,goals:0,assists:0,yellow_cards:0,red_cards:0,points_won:10},
  ])
}

describe('offline data layer', () => {
  beforeEach(async () => {
    await localDb.delete()
    await localDb.open()
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    await localDb.delete()
  })

  it('boots with empty collections when the API is unavailable and persists the empty state', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))

    await expect(initializeAppData('/api')).resolves.toBe('empty')
    await expect(localApiRequest<Array<{ id:number }>>('/players')).resolves.toEqual([])
    await expect(localApiRequest<Array<{ id:number }>>('/events')).resolves.toEqual([])
    await expect(localApiRequest<Array<{ id:number }>>('/teams')).resolves.toEqual([])
    await expect(localApiRequest<Array<{ id:number }>>('/matches')).resolves.toEqual([])
    await expect(localApiRequest<{players:number;events:number;matches:number;finished:number}>('/dashboard'))
      .resolves.toMatchObject({players:0,events:0,matches:0,finished:0})
    await expect(initializeAppData('/api')).resolves.toBe('existing')
  })

  it('preserves local records even when the player collection is empty', async () => {
    const event = {
      id:91,name:'Liga propia',sport:'FUTBOL7' as const,format:'LIGA' as const,
      status:'ACTIVO' as const,created_at:'2026-01-01T00:00:00.000Z',
    }
    await localDb.events.add(event)
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))

    await expect(initializeAppData('/api')).resolves.toBe('existing')
    await expect(localDb.events.get(event.id)).resolves.toEqual(event)
    await expect(localDb.players.count()).resolves.toBe(0)
  })

  it('removes only the unchanged legacy demo snapshot from an existing installation', async()=>{
    await addLegacyDemoSnapshot()
    await localDb.matches.update(2,{mvp_player_id:2})
    await localDb.liveSessions.put({
      match_id:3,period:'Partido',elapsed_seconds:0,half_minutes:25,
      extra_time:false,penalties:false,point_rule:'golden',
    })
    await localDb.meta.put({key:'legacyDemoCleaned',value:true})
    await localDb.meta.put({key:'initialized',value:true})
    vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new TypeError('offline')))

    await expect(initializeAppData('/api')).resolves.toBe('empty')
    await expect(localDb.players.count()).resolves.toBe(0)
    await expect(localDb.events.count()).resolves.toBe(0)
    await expect(localDb.teams.count()).resolves.toBe(0)
    await expect(localDb.matches.count()).resolves.toBe(0)
    await expect(localDb.matchStats.count()).resolves.toBe(0)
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

  it('persists a per-sport today convocation locally without creating a sync operation',async()=>{
    await saveTodayConvocation('PADEL',[4,2,4,0,-1])
    await saveTodayConvocation('FUTBOL7',[8,7])

    await expect(getTodayConvocation('PADEL')).resolves.toEqual([4,2])
    await expect(getTodayConvocation('FUTBOL7')).resolves.toEqual([8,7])
    await clearTodayConvocation('PADEL')
    await expect(getTodayConvocation('PADEL')).resolves.toEqual([])
    await expect(getPendingSyncCount()).resolves.toBe(0)
  })

  it('generates local league fixtures and stores match results, ELO, and pending operations', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await initializeAppData('/api')
    await addTestPlayers()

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
    await addTestPlayers(8,'PADEL')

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

  it('validates imported backups before replacement and preserves current local data on failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
    await initializeAppData('/api')
    await addTestPlayers(1)
    const backup = await getLocalBackup()
    const validBackup = validateLocalBackup(backup)
    expect(validBackup.data.live_events).toEqual([])
    expect(validBackup.data.season_archives).toEqual([])

    const invalidBackup = structuredClone(backup)
    invalidBackup.data.players[0].elo = 1000
    expect(() => validateLocalBackup(invalidBackup)).toThrow(/formato MatchDay Pro/)
    const before = await localDb.players.count()
    await expect(localApiRequest('/backup/import', {
      method:'POST',
      body:JSON.stringify({ confirmation:'RESTAURAR', backup:invalidBackup }),
    })).rejects.toThrow(/formato MatchDay Pro/)
    expect(await localDb.players.count()).toBe(before)
  })

  it('creates a weekly match locally with balanced team membership', async()=>{
    vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new TypeError('offline')))
    await initializeAppData('/api')
    await addTestPlayers(4,'PADEL')
    const match=await localApiRequest<{id:number;sport:string;home_team_id:number;away_team_id:number}>('/quick-match',{
      method:'POST',
      body:JSON.stringify({sport:'PADEL',home_player_ids:[1,2],away_player_ids:[3,4],round_name:'Viernes'}),
    })
    expect(match).toMatchObject({sport:'PADEL',home_name:'Equipo Local',away_name:'Equipo Visitante',round_name:'Viernes'})
    expect(await localDb.teamMembers.where('team_id').equals(match.home_team_id).count()).toBe(2)
    const headToHead=await localApiRequest<{against:{played:number}}>(`/head-to-head?left=1&right=3`)
    expect(headToHead.against.played).toBe(0)
    await expect(localApiRequest('/quick-match',{
      method:'POST',body:JSON.stringify({sport:'PADEL',home_player_ids:[1,2],away_player_ids:[2,3]}),
    })).rejects.toThrow(/un solo equipo/)
  })

  it('archives a completed season, clones its roster, soft-resets ELO, and exports its podium', async()=>{
    vi.stubGlobal('fetch',vi.fn().mockRejectedValue(new TypeError('offline')))
    await initializeAppData('/api')
    await addTestPlayers()
    const event=await localApiRequest<{id:number}>('/events',{
      method:'POST',body:JSON.stringify({name:'Temporada de verano',sport:'FUTBOL7',format:'LIGA'}),
    })
    const home=await localApiRequest<{id:number}>('/teams',{
      method:'POST',body:JSON.stringify({event_id:event.id,name:'Los Locales',sport:'FUTBOL7',player_ids:[5,6]}),
    })
    const away=await localApiRequest<{id:number}>('/teams',{
      method:'POST',body:JSON.stringify({event_id:event.id,name:'Los Visitantes',sport:'FUTBOL7',player_ids:[7,8]}),
    })
    const [fixture]=await localApiRequest<Array<{id:number}>>(`/events/${event.id}/generate-fixtures`,{
      method:'POST',body:JSON.stringify({}),
    })
    await localApiRequest(`/matches/${fixture.id}/result`,{
      method:'POST',body:JSON.stringify({home_score:2,away_score:0}),
    })
    const archive=await localApiRequest<{id:string;podium:Array<{name:string}>}>('/seasons/archive',{
      method:'POST',body:JSON.stringify({event_id:event.id}),
    })
    expect(archive.podium[0].name).toBe('Los Locales')
    const next=await localApiRequest<{id:number}>('/seasons/start',{
      method:'POST',body:JSON.stringify({archive_id:archive.id,name:'Temporada de otoño',elo_reset:'soft'}),
    })
    expect(await localDb.teams.where('event_id').equals(next.id).count()).toBe(2)
    expect((await localDb.players.get(5))?.elo).toBe(99)
    expect((await localDb.players.get(1))?.elo).toBe(88)
    expect((await localDb.events.get(event.id))?.status).toBe('FINALIZADO')
    expect((await getLocalBackup()).data.season_archives[0].next_event_id).toBe(next.id)
    const snapshot=await getLocalBackup()
    await localApiRequest('/backup/import',{
      method:'POST',body:JSON.stringify({confirmation:'RESTAURAR',backup:snapshot}),
    })
    expect(await localDb.seasonArchives.get(archive.id)).toMatchObject({next_event_id:next.id,name:'Temporada de verano'})
    await expect(localApiRequest('/seasons/start',{
      method:'POST',body:JSON.stringify({archive_id:archive.id,name:'Duplicada',elo_reset:'keep'}),
    })).rejects.toThrow(/Ya se inició/)
    expect(home.id).not.toBe(away.id)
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
    await addTestPlayers(3)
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
