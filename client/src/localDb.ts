import Dexie, { type Table } from 'dexie'
import { Capacitor } from '@capacitor/core'

export type Sport = 'PADEL' | 'FUTBOL7'
export type PlayerRecord = {
  id: number
  name: string
  nickname: string | null
  preferred_sport: Sport
  elo: number
  position: string | null
  created_at: string
}
export type EventRecord = {
  id: number
  name: string
  sport: Sport
  format: 'LIGA' | 'ELIMINATORIA' | 'AMERICANO_PADEL'
  status: 'ACTIVO' | 'FINALIZADO' | 'BORRADOR'
  created_at: string
}
export type TeamRecord = {
  id: number
  event_id: number | null
  name: string
  sport: Sport
  created_at: string
}
export type TeamMemberRecord = { id: string; team_id: number; player_id: number }
export type EventParticipantRecord = {
  id: string
  event_id: number
  team_id: number | null
  player_id: number | null
}
export type MatchRecord = {
  id: number
  event_id: number | null
  round_name: string
  home_team_id: number | null
  away_team_id: number | null
  home_score: number
  away_score: number
  sport_score: string | null
  status: 'PROGRAMADO' | 'EN_CURSO' | 'FINALIZADO' | 'CANCELADO'
  mvp_player_id: number | null
  played_at: string | null
  created_at: string
}
export type MatchStatRecord = {
  id: number
  match_id: number
  player_id: number
  goals: number
  assists: number
  yellow_cards: number
  red_cards: number
  points_won: number
}
export type EloHistoryRecord = {
  id: number
  player_id: number
  match_id: number
  elo_before: number
  elo_after: number
  delta: number
  created_at: string
}
export type LiveEventKind = 'GOAL' | 'ASSIST' | 'YELLOW_CARD' | 'RED_CARD' | 'GAME' | 'SET'
export type LiveEventRecord = {
  id: string
  match_id: number
  kind: LiveEventKind
  side: 'home' | 'away'
  player_id: number | null
  period: string
  elapsed_seconds: number
  created_at: string
}
export type LiveSessionRecord = {
  match_id: number
  period: string
  elapsed_seconds: number
  half_minutes: number
  extra_time: boolean
  penalties: boolean
  point_rule: 'golden' | 'advantage'
}
export type SeasonPodiumEntry = { rank:number; team_id:number; name:string; points:number; goal_difference:number }
export type SeasonArchiveRecord = {
  id:string
  source_event_id:number
  name:string
  sport:Sport
  format:EventRecord['format']
  started_at:string
  ended_at:string
  podium:SeasonPodiumEntry[]
  next_event_id:number|null
}
export type BackupData = {
  players: PlayerRecord[]
  events: EventRecord[]
  teams: TeamRecord[]
  team_members: Array<{ team_id: number; player_id: number }>
  event_participants: Array<{ event_id: number; team_id: number | null; player_id: number | null }>
  matches: MatchRecord[]
  match_stats: MatchStatRecord[]
  elo_history: EloHistoryRecord[]
  live_events: LiveEventRecord[]
  season_archives: SeasonArchiveRecord[]
}
export type LocalBackup = { version: 1; exportedAt: string; revision?: string; data: BackupData }
export type SyncQueueItem = {
  id?: number
  method: string
  path: string
  body?: string
  created_at: string
}
export type MetaRecord = { key: string; value: unknown }

class MatchdayLocalDatabase extends Dexie {
  players!: Table<PlayerRecord, number>
  events!: Table<EventRecord, number>
  teams!: Table<TeamRecord, number>
  teamMembers!: Table<TeamMemberRecord, string>
  eventParticipants!: Table<EventParticipantRecord, string>
  matches!: Table<MatchRecord, number>
  matchStats!: Table<MatchStatRecord, number>
  eloHistory!: Table<EloHistoryRecord, number>
  liveEvents!: Table<LiveEventRecord, string>
  liveSessions!: Table<LiveSessionRecord, number>
  seasonArchives!: Table<SeasonArchiveRecord, string>
  meta!: Table<MetaRecord, string>
  syncQueue!: Table<SyncQueueItem, number>

  constructor() {
    super('matchday-pro-local')
    this.version(1).stores({
      players: 'id,name,preferred_sport',
      events: 'id,name,sport,format',
      teams: 'id,event_id,sport,name',
      teamMembers: '&id,team_id,player_id,&[team_id+player_id]',
      eventParticipants: '&id,event_id,team_id,player_id',
      matches: 'id,event_id,status,home_team_id,away_team_id',
      matchStats: 'id,match_id,player_id,&[match_id+player_id]',
      eloHistory: 'id,player_id,match_id,&[player_id+match_id]',
      meta: '&key',
      syncQueue: '++id,created_at,path',
    })
    this.version(2).stores({
      players: 'id,name,preferred_sport',
      events: 'id,name,sport,format',
      teams: 'id,event_id,sport,name',
      teamMembers: '&id,team_id,player_id,&[team_id+player_id]',
      eventParticipants: '&id,event_id,team_id,player_id',
      matches: 'id,event_id,status,home_team_id,away_team_id',
      matchStats: 'id,match_id,player_id,&[match_id+player_id]',
      eloHistory: 'id,player_id,match_id,&[player_id+match_id]',
      liveEvents: '&id,match_id,created_at',
      liveSessions: '&match_id',
      meta: '&key',
      syncQueue: '++id,created_at,path',
    })
    this.version(3).stores({
      players: 'id,name,preferred_sport',
      events: 'id,name,sport,format',
      teams: 'id,event_id,sport,name',
      teamMembers: '&id,team_id,player_id,&[team_id+player_id]',
      eventParticipants: '&id,event_id,team_id,player_id',
      matches: 'id,event_id,status,home_team_id,away_team_id',
      matchStats: 'id,match_id,player_id,&[match_id+player_id]',
      eloHistory: 'id,player_id,match_id,&[player_id+match_id]',
      liveEvents: '&id,match_id,created_at',
      liveSessions: '&match_id',
      seasonArchives: '&id,source_event_id,ended_at',
      meta: '&key',
      syncQueue: '++id,created_at,path',
    })
  }
}

export const localDb = new MatchdayLocalDatabase()
const tableNames = [
  'players', 'events', 'teams', 'team_members', 'event_participants',
  'matches', 'match_stats', 'elo_history',
  'live_events', 'season_archives',
] as const

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isPositiveId = (value: unknown): boolean => Number.isSafeInteger(value) && Number(value) > 0
const isNullableId = (value: unknown): boolean => value === null || isPositiveId(value)
const isNonNegativeInteger = (value: unknown): boolean =>
  Number.isSafeInteger(value) && Number(value) >= 0

export function isLocalBackup(value: unknown): value is LocalBackup {
  if (!isRecord(value)) return false
  const backup = value as Partial<LocalBackup>
  if (typeof backup.exportedAt !== 'string' || Number.isNaN(Date.parse(backup.exportedAt))) return false
  if (!isRecord(backup.data)) return false
  const requiredTables=tableNames.filter(name=>name!=='live_events'&&name!=='season_archives')
  const data = backup.data as Partial<BackupData>
  if (backup.version !== 1 ||
    !requiredTables.every(name => Array.isArray(data[name]) && data[name].every(isRecord)) ||
    (data.live_events !== undefined && (!Array.isArray(data.live_events) || !data.live_events.every(isRecord))) ||
    (data.season_archives !== undefined && (!Array.isArray(data.season_archives) || !data.season_archives.every(isRecord)))) {
    return false
  }
  const records = data as BackupData
  const sports = (sport: unknown) => sport === 'PADEL' || sport === 'FUTBOL7'
  return records.players.every(row =>
    isPositiveId(row.id) && typeof row.name === 'string' && row.name.trim().length >= 2 &&
    (row.nickname === null || typeof row.nickname === 'string') && sports(row.preferred_sport) &&
    isNonNegativeInteger(row.elo) && row.elo >= 1 && row.elo <= 100 &&
    (row.position === null || typeof row.position === 'string') && typeof row.created_at === 'string',
  ) && records.events.every(row =>
    isPositiveId(row.id) && typeof row.name === 'string' && row.name.trim().length >= 2 &&
    sports(row.sport) && ['LIGA','ELIMINATORIA','AMERICANO_PADEL'].includes(row.format) &&
    ['ACTIVO','FINALIZADO','BORRADOR'].includes(row.status) && typeof row.created_at === 'string',
  ) && records.teams.every(row =>
    isPositiveId(row.id) && isNullableId(row.event_id) && typeof row.name === 'string' &&
    row.name.trim().length >= 2 && sports(row.sport) && typeof row.created_at === 'string',
  ) && records.team_members.every(row => isPositiveId(row.team_id) && isPositiveId(row.player_id)) &&
    records.event_participants.every(row =>
      isPositiveId(row.event_id) && isNullableId(row.team_id) && isNullableId(row.player_id) &&
      ((row.team_id === null) !== (row.player_id === null)),
    ) && records.matches.every(row =>
      isPositiveId(row.id) && isNullableId(row.event_id) && typeof row.round_name === 'string' &&
      isNullableId(row.home_team_id) && isNullableId(row.away_team_id) &&
      isNonNegativeInteger(row.home_score) && isNonNegativeInteger(row.away_score) &&
      (row.sport_score === null || typeof row.sport_score === 'string') &&
      ['PROGRAMADO','EN_CURSO','FINALIZADO','CANCELADO'].includes(row.status) &&
      isNullableId(row.mvp_player_id) && (row.played_at === null || typeof row.played_at === 'string') &&
      typeof row.created_at === 'string',
    ) && records.match_stats.every(row =>
      isPositiveId(row.id) && isPositiveId(row.match_id) && isPositiveId(row.player_id) &&
      isNonNegativeInteger(row.goals) && isNonNegativeInteger(row.assists) &&
      isNonNegativeInteger(row.yellow_cards) && row.yellow_cards <= 2 &&
      isNonNegativeInteger(row.red_cards) && row.red_cards <= 1 &&
      isNonNegativeInteger(row.points_won),
    ) && records.elo_history.every(row =>
      isPositiveId(row.id) && isPositiveId(row.player_id) && isPositiveId(row.match_id) &&
      isNonNegativeInteger(row.elo_before) && row.elo_before >= 1 && row.elo_before <= 100 &&
      isNonNegativeInteger(row.elo_after) && row.elo_after >= 1 && row.elo_after <= 100 &&
      Number.isSafeInteger(row.delta) && typeof row.created_at === 'string',
    ) && (records.live_events ?? []).every(row =>
      typeof row.id === 'string' && isPositiveId(row.match_id) &&
      ['GOAL','ASSIST','YELLOW_CARD','RED_CARD','GAME','SET'].includes(row.kind) &&
      (row.side === 'home' || row.side === 'away') && isNullableId(row.player_id) &&
      typeof row.period === 'string' && isNonNegativeInteger(row.elapsed_seconds) &&
      typeof row.created_at === 'string',
    ) && (records.season_archives ?? []).every(row =>
      typeof row.id === 'string' && isPositiveId(row.source_event_id) &&
      typeof row.name === 'string' && sports(row.sport) &&
      ['LIGA','ELIMINATORIA','AMERICANO_PADEL'].includes(row.format) &&
      typeof row.started_at === 'string' && typeof row.ended_at === 'string' &&
      Array.isArray(row.podium) && row.podium.every(isRecord) &&
      (row.next_event_id === null || isPositiveId(row.next_event_id)),
    )
}

export async function getLocalBackup(): Promise<LocalBackup> {
  const [players, events, teams, teamMembers, eventParticipants, matches, matchStats, eloHistory, liveEvents, seasonArchives] =
    await Promise.all([
      localDb.players.toArray(),
      localDb.events.toArray(),
      localDb.teams.toArray(),
      localDb.teamMembers.toArray(),
      localDb.eventParticipants.toArray(),
      localDb.matches.toArray(),
      localDb.matchStats.toArray(),
      localDb.eloHistory.toArray(),
      localDb.liveEvents.toArray(),
      localDb.seasonArchives.toArray(),
    ])
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    data: {
      players,
      events,
      teams,
      team_members: teamMembers.map(({ team_id, player_id }) => ({ team_id, player_id })),
      event_participants: eventParticipants.map(({ event_id, team_id, player_id }) => ({ event_id, team_id, player_id })),
      matches,
      match_stats: matchStats,
      elo_history: eloHistory,
      live_events: liveEvents,
      season_archives: seasonArchives,
    },
  }
}

export async function replaceLocalData(data: BackupData): Promise<void> {
  await localDb.transaction(
    'rw',
    [
      localDb.players,
      localDb.events,
      localDb.teams,
      localDb.teamMembers,
      localDb.eventParticipants,
      localDb.matches,
      localDb.matchStats,
      localDb.eloHistory,
      localDb.liveEvents,
      localDb.seasonArchives,
    ],
    async () => {
      await Promise.all([
        localDb.players.clear(),
        localDb.events.clear(),
        localDb.teams.clear(),
        localDb.teamMembers.clear(),
        localDb.eventParticipants.clear(),
        localDb.matches.clear(),
        localDb.matchStats.clear(),
        localDb.eloHistory.clear(),
        localDb.liveEvents.clear(),
        localDb.seasonArchives.clear(),
      ])
      await Promise.all([
        localDb.players.bulkPut(data.players),
        localDb.events.bulkPut(data.events),
        localDb.teams.bulkPut(data.teams),
        localDb.teamMembers.bulkPut(data.team_members.map(row => ({
          ...row,
          id: `${row.team_id}:${row.player_id}`,
        }))),
        localDb.eventParticipants.bulkPut(data.event_participants.map(row => ({
          ...row,
          id: `${row.event_id}:${row.team_id ?? 'null'}:${row.player_id ?? 'null'}`,
        }))),
        localDb.matches.bulkPut(data.matches),
        localDb.matchStats.bulkPut(data.match_stats),
        localDb.eloHistory.bulkPut(data.elo_history),
        localDb.liveEvents.bulkPut(data.live_events ?? []),
        localDb.seasonArchives.bulkPut(data.season_archives ?? []),
      ])
    },
  )
}

export async function getPendingSyncCount(): Promise<number> {
  return localDb.syncQueue.count()
}

export async function getSyncBase(): Promise<LocalBackup | null> {
  return (await localDb.meta.get('syncBase'))?.value as LocalBackup | null ?? null
}

export async function setSyncBase(backup: LocalBackup | null): Promise<void> {
  await localDb.meta.put({ key: 'syncBase', value: backup })
}

export async function clearSyncQueue(): Promise<void> {
  await localDb.syncQueue.clear()
}

async function removeLegacyDemoSnapshot(): Promise<boolean> {
  if ((await localDb.meta.get('legacyDemoCleaned'))?.value === 'v2') return false

  const [players, events, teams, teamMembers, eventParticipants, matches, matchStats, eloHistory, liveEvents, liveSessions, seasonArchives, syncQueue] =
    await Promise.all([
      localDb.players.toArray(), localDb.events.toArray(), localDb.teams.toArray(),
      localDb.teamMembers.toArray(), localDb.eventParticipants.toArray(), localDb.matches.toArray(),
      localDb.matchStats.toArray(), localDb.eloHistory.toArray(), localDb.liveEvents.toArray(),
      localDb.liveSessions.toArray(), localDb.seasonArchives.toArray(), localDb.syncQueue.toArray(),
    ])
  const playerSignature = [
    [1,'Álex Martín','Alex','PADEL',88,'Revés'],[2,'Nerea López','Neri','PADEL',82,'Drive'],
    [3,'Carlos Ruiz','Carlitos','PADEL',79,'Revés'],[4,'Marta Vidal','MV','PADEL',85,'Drive'],
    [5,'Hugo Sánchez','El Muralla','FUTBOL7',91,'Portero'],[6,'Lucía Torres','Lu','FUTBOL7',84,'Delantero'],
    [7,'Javier Gil','Javi','FUTBOL7',76,'Medio'],[8,'Sofía Ramos','Sofi','FUTBOL7',81,'Defensa'],
    [9,'Diego Navarro','El Cohete','FUTBOL7',89,'Delantero'],[10,'Paula Castro','Pau','PADEL',73,'Revés'],
    [11,'Marcos León','Mark','PADEL',77,'Drive'],[12,'Irene Molina','Irene','FUTBOL7',80,'Medio'],
    [13,'Rubén Vega','Rube','FUTBOL7',86,'Defensa'],[14,'Clara Ortiz','Clau','PADEL',83,'Drive'],
    [15,'Pablo Serrano','Pablo','FUTBOL7',75,'Portero'],[16,'Andrea Peña','Andy','PADEL',78,'Revés'],
  ]
  const actualPlayers = players.map(({ id,name,nickname,preferred_sport,elo,position }) =>
    [id,name,nickname,preferred_sport,elo,position])
  const actualTeams = teams.map(({ id,event_id,name,sport }) => [id,event_id,name,sport])
  const actualMembers = teamMembers
    .map(({ team_id,player_id }) => [team_id,player_id])
    .sort((a,b) => Number(a[0])-Number(b[0]) || Number(a[1])-Number(b[1]))
  const expectedMembers = Array.from({length:8},(_,index) => [Math.floor(index/2)+1,index+1])
  const actualMatches = matches.map(({ id,event_id,round_name,home_team_id,away_team_id,home_score,away_score,sport_score,status }) =>
    [id,event_id,round_name,home_team_id,away_team_id,home_score,away_score,sport_score,status])
  const expectedMatches = [
    [1,1,'Jornada 1',1,2,6,4,'6-3, 6-4','FINALIZADO'],
    [2,1,'Jornada 2',3,4,3,6,'4-6, 5-7','FINALIZADO'],
    [3,1,'Jornada 3',1,3,0,0,null,'PROGRAMADO'],
  ]
  const actualStats = matchStats.map(({ id,match_id,player_id,goals,assists,yellow_cards,red_cards,points_won }) =>
    [id,match_id,player_id,goals,assists,yellow_cards,red_cards,points_won])
  const expectedStats = [[1,1,1,0,0,0,0,14],[2,1,2,0,0,0,0,12],[3,2,7,0,0,0,0,10]]
  const exactLegacySnapshot =
    players.length===16 && events.length===1 && teams.length===4 &&
    teamMembers.length===8 && eventParticipants.length===4 && matches.length===3 &&
    matchStats.length===3 && !eloHistory.length && !seasonArchives.length && !syncQueue.length &&
    JSON.stringify(actualPlayers)===JSON.stringify(playerSignature) &&
    JSON.stringify(events.map(({ id,name,sport,format,status }) => [id,name,sport,format,status]))===
      JSON.stringify([[1,'Liga de Viernes','PADEL','LIGA','ACTIVO']]) &&
    JSON.stringify(actualTeams)===JSON.stringify([
      [1,1,'Los Hurricanes','PADEL'],[2,1,'Smash Brothers','PADEL'],
      [3,1,'Redes Negras','PADEL'],[4,1,'Punto de Oro','PADEL'],
    ]) &&
    JSON.stringify(actualMembers)===JSON.stringify(expectedMembers) &&
    JSON.stringify(eventParticipants.map(({ event_id,team_id,player_id }) => [event_id,team_id,player_id]))===
      JSON.stringify([[1,1,null],[1,2,null],[1,3,null],[1,4,null]]) &&
    JSON.stringify(actualMatches)===JSON.stringify(expectedMatches) &&
    JSON.stringify(actualStats)===JSON.stringify(expectedStats) &&
    matches.every(match=>match.mvp_player_id===null||players.some(player=>player.id===match.mvp_player_id)) &&
    liveEvents.every(event=>matches.some(match=>match.id===event.match_id)) &&
    liveSessions.every(session=>matches.some(match=>match.id===session.match_id))

  if (exactLegacySnapshot) {
    await localDb.transaction('rw', [
      localDb.players,localDb.events,localDb.teams,localDb.teamMembers,
      localDb.eventParticipants,localDb.matches,localDb.matchStats,localDb.eloHistory,
      localDb.liveEvents,localDb.liveSessions,localDb.seasonArchives,localDb.syncQueue,localDb.meta,
    ], async () => {
      await Promise.all([
        localDb.players.clear(),localDb.events.clear(),localDb.teams.clear(),localDb.teamMembers.clear(),
        localDb.eventParticipants.clear(),localDb.matches.clear(),localDb.matchStats.clear(),
        localDb.eloHistory.clear(),localDb.liveEvents.clear(),localDb.liveSessions.clear(),
        localDb.seasonArchives.clear(),localDb.syncQueue.clear(),localDb.meta.delete('syncBase'),
        localDb.meta.put({key:'legacyDemoCleaned',value:'v2'}),
      ])
    })
    return true
  }

  await localDb.meta.put({key:'legacyDemoCleaned',value:'v2'})
  return false
}

export async function initializeLocalDatabase(apiBase: string): Promise<'server' | 'empty' | 'existing'> {
  if (await removeLegacyDemoSnapshot()) return 'empty'
  const initialized = await localDb.meta.get('initialized')
  if (initialized?.value === true) return 'existing'

  const localRecords = await Promise.all([
    localDb.players.count(), localDb.events.count(), localDb.teams.count(),
    localDb.teamMembers.count(), localDb.eventParticipants.count(), localDb.matches.count(),
    localDb.matchStats.count(), localDb.eloHistory.count(), localDb.liveEvents.count(),
    localDb.liveSessions.count(), localDb.seasonArchives.count(), localDb.syncQueue.count(),
  ])
  if (localRecords.some(count => count > 0)) {
    await localDb.meta.put({ key: 'initialized', value: true })
    return 'existing'
  }

  if (!(Capacitor.isNativePlatform() && apiBase === '/api')) {
    try {
      const response = await fetch(`${apiBase}/backup`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(2500),
      })
      if (response.ok) {
        const backup: unknown = await response.json()
        if (isLocalBackup(backup)) {
          const normalized={...backup,data:{...backup.data,live_events:backup.data.live_events??[],season_archives:backup.data.season_archives??[]}}
          await replaceLocalData(normalized.data)
          await setSyncBase(normalized)
          await localDb.meta.put({ key: 'nextId', value: Math.floor(Date.now() * 1000) })
          await localDb.meta.put({ key: 'initialized', value: true })
          return 'server'
        }
      }
    } catch {
      // Local storage remains usable when the backend is unavailable.
    }
  }

  await replaceLocalData({
    players:[], events:[], teams:[], team_members:[], event_participants:[],
    matches:[], match_stats:[], elo_history:[], live_events:[], season_archives:[],
  })
  await setSyncBase(null)
  await localDb.meta.put({ key: 'nextId', value: Math.floor(Date.now() * 1000) })
  await localDb.meta.put({ key: 'initialized', value: true })
  return 'empty'
}

