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
  }
}

export const localDb = new MatchdayLocalDatabase()
const tableNames = [
  'players', 'events', 'teams', 'team_members', 'event_participants',
  'matches', 'match_stats', 'elo_history',
  'live_events',
] as const

export function isLocalBackup(value: unknown): value is LocalBackup {
  if (!value || typeof value !== 'object') return false
  const backup = value as Partial<LocalBackup>
  const requiredTables=tableNames.filter(name=>name!=='live_events')
  return backup.version === 1 && !!backup.data &&
    requiredTables.every(name => Array.isArray(backup.data?.[name])) &&
    (backup.data.live_events===undefined||Array.isArray(backup.data.live_events))
}

export async function getLocalBackup(): Promise<LocalBackup> {
  const [players, events, teams, teamMembers, eventParticipants, matches, matchStats, eloHistory, liveEvents] =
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

export async function initializeLocalDatabase(apiBase: string): Promise<'server' | 'seed' | 'existing'> {
  const initialized = await localDb.meta.get('initialized')
  if (initialized?.value === true) return 'existing'

  const currentPlayers = await localDb.players.count()
  if (currentPlayers > 0) {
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
          const normalized={...backup,data:{...backup.data,live_events:backup.data.live_events??[]}}
          await replaceLocalData(normalized.data)
          await setSyncBase(normalized)
          await localDb.meta.put({ key: 'nextId', value: Math.floor(Date.now() * 1000) })
          await localDb.meta.put({ key: 'initialized', value: true })
          return 'server'
        }
      }
    } catch {
      // The local seed is the first-run fallback when the server is unavailable.
    }
  }

  await replaceLocalData(createOfflineSeed())
  await setSyncBase(null)
  await localDb.meta.put({ key: 'nextId', value: Math.floor(Date.now() * 1000) })
  await localDb.meta.put({ key: 'initialized', value: true })
  return 'seed'
}

function createOfflineSeed(): BackupData {
  const timestamp = new Date().toISOString()
  const playerRows: Array<Omit<PlayerRecord, 'created_at'>> = [
    { id:1, name:'Álex Martín', nickname:'Alex', preferred_sport:'PADEL', elo:88, position:'Revés' },
    { id:2, name:'Nerea López', nickname:'Neri', preferred_sport:'PADEL', elo:82, position:'Drive' },
    { id:3, name:'Carlos Ruiz', nickname:'Carlitos', preferred_sport:'PADEL', elo:79, position:'Revés' },
    { id:4, name:'Marta Vidal', nickname:'MV', preferred_sport:'PADEL', elo:85, position:'Drive' },
    { id:5, name:'Hugo Sánchez', nickname:'El Muralla', preferred_sport:'FUTBOL7', elo:91, position:'Portero' },
    { id:6, name:'Lucía Torres', nickname:'Lu', preferred_sport:'FUTBOL7', elo:84, position:'Delantero' },
    { id:7, name:'Javier Gil', nickname:'Javi', preferred_sport:'FUTBOL7', elo:76, position:'Medio' },
    { id:8, name:'Sofía Ramos', nickname:'Sofi', preferred_sport:'FUTBOL7', elo:81, position:'Defensa' },
    { id:9, name:'Diego Navarro', nickname:'El Cohete', preferred_sport:'FUTBOL7', elo:89, position:'Delantero' },
    { id:10, name:'Paula Castro', nickname:'Pau', preferred_sport:'PADEL', elo:73, position:'Revés' },
    { id:11, name:'Marcos León', nickname:'Mark', preferred_sport:'PADEL', elo:77, position:'Drive' },
    { id:12, name:'Irene Molina', nickname:'Irene', preferred_sport:'FUTBOL7', elo:80, position:'Medio' },
    { id:13, name:'Rubén Vega', nickname:'Rube', preferred_sport:'FUTBOL7', elo:86, position:'Defensa' },
    { id:14, name:'Clara Ortiz', nickname:'Clau', preferred_sport:'PADEL', elo:83, position:'Drive' },
    { id:15, name:'Pablo Serrano', nickname:'Pablo', preferred_sport:'FUTBOL7', elo:75, position:'Portero' },
    { id:16, name:'Andrea Peña', nickname:'Andy', preferred_sport:'PADEL', elo:78, position:'Revés' },
  ]
  const teamNames = ['Los Hurricanes', 'Smash Brothers', 'Redes Negras', 'Punto de Oro']
  const matchInfo = [
    { id:1, home:1, away:2, home_score:6, away_score:4, sport_score:'6-3, 6-4', status:'FINALIZADO' as const, mvp:1 },
    { id:2, home:3, away:4, home_score:3, away_score:6, sport_score:'4-6, 5-7', status:'FINALIZADO' as const, mvp:7 },
    { id:3, home:1, away:3, home_score:0, away_score:0, sport_score:null, status:'PROGRAMADO' as const, mvp:null },
  ]
  return {
    players: playerRows.map(player => ({ ...player, created_at: timestamp })),
    events: [{ id:1, name:'Liga de Viernes', sport:'PADEL', format:'LIGA', status:'ACTIVO', created_at:timestamp }],
    teams: teamNames.map((name,index) => ({ id:index+1, event_id:1, name, sport:'PADEL', created_at:timestamp })),
    team_members: Array.from({ length:8 }, (_,index) => ({
      team_id: Math.floor(index / 2) + 1,
      player_id: index + 1,
    })),
    event_participants: teamNames.map((_,index) => ({ event_id:1, team_id:index+1, player_id:null })),
    matches: matchInfo.map(match => ({
      id:match.id, event_id:1, round_name:`Jornada ${match.id}`,
      home_team_id:match.home, away_team_id:match.away,
      home_score:match.home_score, away_score:match.away_score,
      sport_score:match.sport_score, status:match.status,
      mvp_player_id:match.mvp, played_at:null, created_at:timestamp,
    })),
    match_stats: [
      { id:1, match_id:1, player_id:1, goals:0, assists:0, yellow_cards:0, red_cards:0, points_won:14 },
      { id:2, match_id:1, player_id:2, goals:0, assists:0, yellow_cards:0, red_cards:0, points_won:12 },
      { id:3, match_id:2, player_id:7, goals:0, assists:0, yellow_cards:0, red_cards:0, points_won:10 },
    ],
    elo_history: [],
    live_events: [],
  }
}

