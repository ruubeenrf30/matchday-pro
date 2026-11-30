import {
  clearSyncQueue,
  getLocalBackup,
  getSyncBase,
  initializeLocalDatabase,
  isLocalBackup,
  localDb,
  replaceLocalData,
  setSyncBase,
  type BackupData,
  type EventRecord,
  type LocalBackup,
  type MatchRecord,
  type MatchStatRecord,
  type PlayerRecord,
  type SeasonArchiveRecord,
  type Sport,
  type TeamRecord,
} from './localDb'
import {
  calculateEloDeltas,
  calculateHeadToHead,
  calculatePlayerBadges,
  calculatePlayerProfile,
  calculateStandings,
  generateAmericanRounds,
  generateRoundRobin,
} from './localDomain'

const now = () => new Date().toISOString()
const localMutationTables = [
  localDb.players, localDb.events, localDb.teams, localDb.teamMembers,
  localDb.eventParticipants, localDb.matches, localDb.matchStats,
  localDb.eloHistory, localDb.liveEvents, localDb.seasonArchives, localDb.meta, localDb.syncQueue,
]

async function mutate<T>(method: string, path: string, body: unknown, action: () => Promise<T>): Promise<T> {
  const result = await localDb.transaction('rw', localMutationTables, async () => {
    const value = await action()
    await localDb.syncQueue.add({
      method,
      path,
      body: path === '/backup/import' ? '{"snapshotImported":true}' : body === undefined ? undefined : JSON.stringify(body),
      created_at: now(),
    })
    return value
  })
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('matchday-local-change'))
  return result
}

async function allocateId(): Promise<number> {
  const stored = await localDb.meta.get('nextId')
  const id = typeof stored?.value === 'number' ? stored.value : Math.floor(Date.now() * 1000)
  await localDb.meta.put({ key:'nextId', value:id + 1 })
  return id
}

function requireText(value: unknown, field: string, min: number, max: number): string {
  if (typeof value !== 'string' || value.trim().length < min || value.trim().length > max) {
    throw new Error(`${field} debe tener entre ${min} y ${max} caracteres`)
  }
  return value.trim()
}

function requireSport(value: unknown): Sport {
  if (value !== 'PADEL' && value !== 'FUTBOL7') throw new Error('Deporte inválido')
  return value
}

function requireInteger(value: unknown, field: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isSafeInteger(value) || Number(value) < min || Number(value) > max) {
    throw new Error(`${field} debe ser un número entero válido`)
  }
  return Number(value)
}

async function listTeams(eventId?: number): Promise<TeamRecord[]> {
  const teams = await localDb.teams.toArray()
  return teams.filter(team =>
    !team.name.startsWith('AUTO_AMERICANO_') && (eventId === undefined || team.event_id === eventId),
  )
}

async function memberIds(teamId: number | null): Promise<number[]> {
  if (teamId === null) return []
  return (await localDb.teamMembers.where('team_id').equals(teamId).toArray()).map(row => row.player_id)
}

function displayTeamName(team: TeamRecord | undefined): string | null {
  if (!team) return null
  const separator = team.name.indexOf(' · ')
  return team.name.startsWith('AUTO_AMERICANO_') && separator >= 0
    ? team.name.slice(separator + 3)
    : team.name
}

async function matchesForDisplay(rows?: MatchRecord[]) {
  const matches = rows ?? await localDb.matches.toArray()
  const [teams, events, members] = await Promise.all([
    localDb.teams.toArray(), localDb.events.toArray(), localDb.teamMembers.toArray(),
  ])
  const teamsById = new Map(teams.map(team => [team.id, team]))
  const eventsById = new Map(events.map(event => [event.id, event]))
  const playersByTeam = new Map<number, number[]>()
  for (const member of members) {
    const players = playersByTeam.get(member.team_id) ?? []
    players.push(member.player_id)
    playersByTeam.set(member.team_id, players)
  }
  return matches
    .sort((a,b) => b.id-a.id)
    .map(match => ({
      ...match,
      home_name:displayTeamName(teamsById.get(match.home_team_id ?? -1)),
      away_name:displayTeamName(teamsById.get(match.away_team_id ?? -1)),
      home_player_ids:playersByTeam.get(match.home_team_id ?? -1) ?? [],
      away_player_ids:playersByTeam.get(match.away_team_id ?? -1) ?? [],
      event_name:match.event_id == null ? null : eventsById.get(match.event_id)?.name ?? null,
      sport:match.event_id == null ? teamsById.get(match.home_team_id ?? -1)?.sport ?? 'PADEL' : eventsById.get(match.event_id)?.sport ?? 'PADEL',
    }))
}

async function insertTeam(input: {
  event_id?: number | null
  name: string
  sport: Sport
  player_ids?: number[]
}, includeEventParticipant = true): Promise<TeamRecord> {
  const team: TeamRecord = {
    id:await allocateId(),
    event_id:input.event_id ?? null,
    name:requireText(input.name, 'El nombre del equipo', 2, 100),
    sport:requireSport(input.sport),
    created_at:now(),
  }
  if (team.event_id !== null && !await localDb.events.get(team.event_id)) throw new Error('Competición no encontrada')
  const ids = [...new Set(input.player_ids ?? [])]
  for (const id of ids) {
    if (!await localDb.players.get(id)) throw new Error(`Jugador ${id} no encontrado`)
  }
  await localDb.teams.add(team)
  await localDb.teamMembers.bulkPut(ids.map(player_id => ({ id:`${team.id}:${player_id}`, team_id:team.id, player_id })))
  if (team.event_id !== null && includeEventParticipant) {
    await localDb.eventParticipants.put({
      id:`${team.event_id}:${team.id}:null`,
      event_id:team.event_id,
      team_id:team.id,
      player_id:null,
    })
  }
  return team
}

async function insertMatch(input: Partial<MatchRecord> & Pick<MatchRecord, 'round_name'>): Promise<MatchRecord> {
  const match: MatchRecord = {
    id:await allocateId(),
    event_id:input.event_id ?? null,
    round_name:requireText(input.round_name, 'La ronda', 1, 80),
    home_team_id:input.home_team_id ?? null,
    away_team_id:input.away_team_id ?? null,
    home_score:input.home_score ?? 0,
    away_score:input.away_score ?? 0,
    sport_score:input.sport_score ?? null,
    status:input.status ?? 'PROGRAMADO',
    mvp_player_id:input.mvp_player_id ?? null,
    played_at:input.played_at ?? null,
    created_at:input.created_at ?? now(),
  }
  if (!['PROGRAMADO','EN_CURSO','CANCELADO'].includes(match.status)) {
    throw new Error('Los resultados finalizados deben registrarse desde el acta')
  }
  for (const teamId of [match.home_team_id, match.away_team_id]) {
    if (teamId !== null && !await localDb.teams.get(teamId)) throw new Error(`Equipo ${teamId} no encontrado`)
  }
  if (match.event_id !== null && !await localDb.events.get(match.event_id)) throw new Error('Competición no encontrada')
  await localDb.matches.add(match)
  return match
}

async function removeEvent(eventId: number): Promise<void> {
  const teamIds = (await localDb.teams.where('event_id').equals(eventId).toArray()).map(row => row.id)
  const matchIds = (await localDb.matches.where('event_id').equals(eventId).toArray()).map(row => row.id)
  await localDb.eloHistory.where('match_id').anyOf(matchIds).delete()
  await localDb.matchStats.where('match_id').anyOf(matchIds).delete()
  await localDb.matches.where('event_id').equals(eventId).delete()
  await localDb.liveEvents.where('match_id').anyOf(matchIds).delete()
  await localDb.liveSessions.bulkDelete(matchIds)
  await localDb.teamMembers.where('team_id').anyOf(teamIds).delete()
  await localDb.teams.where('event_id').equals(eventId).delete()
  await localDb.eventParticipants.where('event_id').equals(eventId).delete()
  await localDb.events.delete(eventId)
}

async function calculateDashboard() {
  const [players, events, matches] = await Promise.all([
    localDb.players.count(), localDb.events.toArray(), localDb.matches.toArray(),
  ])
  return {
    players,
    events:events.length,
    matches:matches.length,
    finished:matches.filter(match => match.status === 'FINALIZADO').length,
    recentEvents:await Promise.all(events.sort((a,b) => b.created_at.localeCompare(a.created_at)).slice(0,5).map(async event => ({
      ...event,
      team_count:(await listTeams(event.id)).length,
    }))),
  }
}

async function eventDetail(eventId: number) {
  const event = await localDb.events.get(eventId)
  if (!event) throw new Error('Evento no encontrado')
  const [teams, matches, players] = await Promise.all([
    listTeams(eventId),
    localDb.matches.where('event_id').equals(eventId).toArray(),
    localDb.players.toArray(),
  ])
  const playersById = new Map(players.map(player => [player.id, player]))
  const teamRows = await Promise.all(teams.map(async team => {
    const members = await memberIds(team.id)
    return {
      ...team,
      members:JSON.stringify(members.map(id => {
        const player = playersById.get(id)
        return { id, name:player?.name, nickname:player?.nickname, elo:player?.elo }
      })),
    }
  }))
  return { event, teams:teamRows, matches:(await matchesForDisplay(matches)).sort((a,b) => a.id-b.id) }
}

async function individualStandings(eventId: number) {
  const event = await localDb.events.get(eventId)
  if (!event) throw new Error('Evento no encontrado')
  if (event.format !== 'AMERICANO_PADEL') throw new Error('La clasificación individual solo aplica al americano de pádel')
  const teams = await listTeams(eventId)
  const teamIds = new Set(teams.map(team => team.id))
  const members = (await localDb.teamMembers.toArray()).filter(member => teamIds.has(member.team_id))
  const playerIds = [...new Set(members.map(member => member.player_id))]
  const matches = (await localDb.matches.where('event_id').equals(eventId).toArray())
    .filter(match => match.status === 'FINALIZADO')
  const matchIds = new Set(matches.map(match => match.id))
  const stats = (await localDb.matchStats.toArray()).filter(stat => matchIds.has(stat.match_id))
  const players = await localDb.players.bulkGet(playerIds)
  return playerIds.map(id => {
    const player = players.find(row => row?.id === id)
    const playerMatches = matches.filter(match =>
      members.some(member => member.player_id === id && member.team_id === match.home_team_id) ||
      members.some(member => member.player_id === id && member.team_id === match.away_team_id),
    )
    return {
      player_id:id,
      name:player?.name ?? 'Jugador',
      points:stats.filter(stat => stat.player_id === id).reduce((sum,stat) => sum + stat.points_won,0),
      played:playerMatches.length,
    }
  }).sort((a,b) => b.points-a.points || b.played-a.played || a.name.localeCompare(b.name))
}

async function generateFixtures(eventId: number) {
  const event = await localDb.events.get(eventId)
  if (!event) throw new Error('Evento no encontrado')
  const teams = await listTeams(eventId)
  if (teams.length < 2) throw new Error('Se necesitan al menos dos equipos')
  const created: MatchRecord[] = []
  if (event.format === 'LIGA') {
    if (await localDb.matches.where('event_id').equals(eventId).count()) {
      throw new Error('La competición ya tiene partidos; no se puede regenerar el calendario')
    }
    for (const fixture of generateRoundRobin(teams.map(team => team.id))) {
      created.push(await insertMatch({
        event_id:eventId, round_name:`Jornada ${fixture.round}`,
        home_team_id:fixture.home, away_team_id:fixture.away,
      }))
    }
  } else if (event.format === 'AMERICANO_PADEL') {
    const teamIds = new Set(teams.map(team => team.id))
    const playerIds = [...new Set((await localDb.teamMembers.toArray())
      .filter(member => teamIds.has(member.team_id)).map(member => member.player_id))]
    const rounds = generateAmericanRounds(playerIds)
    const scheduled = (await localDb.matches.where('event_id').equals(eventId).toArray())
      .filter(match => match.status === 'PROGRAMADO')
    for (const match of scheduled) await localDb.matches.delete(match.id)
    const autoTeams = (await localDb.teams.where('event_id').equals(eventId).toArray())
      .filter(team => team.name.startsWith('AUTO_AMERICANO_'))
    for (const team of autoTeams) {
      const referenced = await localDb.matches.filter(match =>
        match.home_team_id === team.id || match.away_team_id === team.id,
      ).count()
      if (!referenced) {
        await localDb.teamMembers.where('team_id').equals(team.id).delete()
        await localDb.teams.delete(team.id)
      }
    }
    const players = new Map((await localDb.players.toArray()).map(player => [player.id, player.name]))
    for (const round of rounds) {
      for (const game of round.matches) {
        const createPair = async (side: 'H'|'A', ids: [number,number]) => {
          const names = ids.map(id => players.get(id) ?? 'Jugador').join(' + ')
          return insertTeam({
            event_id:eventId,
            name:`AUTO_AMERICANO_${round.round}_${side} · ${names}`,
            sport:'PADEL',
            player_ids:ids,
          },false)
        }
        const home = await createPair('H',game.home)
        const away = await createPair('A',game.away)
        created.push(await insertMatch({
          event_id:eventId,
          round_name:`Ronda ${round.round} · Pista ${game.court}`,
          home_team_id:home.id,
          away_team_id:away.id,
        }))
      }
    }
  } else {
    const scheduled = (await localDb.matches.where('event_id').equals(eventId).toArray())
      .filter(match => match.status === 'PROGRAMADO')
    for (const match of scheduled) await localDb.matches.delete(match.id)
    for (let index = 0; index < teams.length; index += 2) {
      if (teams[index + 1]) {
        created.push(await insertMatch({
          event_id:eventId,
          round_name:teams.length <= 4 ? 'Semifinal' : 'Cuartos',
          home_team_id:teams[index].id,
          away_team_id:teams[index+1].id,
        }))
      }
    }
  }
  return matchesForDisplay(created)
}

async function advanceBracket(match: MatchRecord, winnerId: number) {
  const event = match.event_id == null ? undefined : await localDb.events.get(match.event_id)
  if (event?.format !== 'ELIMINATORIA') return
  const nextRound = match.round_name === 'Cuartos' ? 'Semifinal'
    : match.round_name === 'Semifinal' ? 'Final' : null
  if (!nextRound) return
  const nextMatches = (await localDb.matches.where('event_id').equals(event.id).toArray())
    .filter(row => row.round_name === nextRound && row.status === 'PROGRAMADO')
    .sort((a,b) => a.id-b.id)
  let next = nextMatches.find(row => row.home_team_id === null || row.away_team_id === null)
  if (!next && match.round_name === 'Cuartos') {
    next = await insertMatch({ event_id:event.id, round_name:nextRound, home_team_id:winnerId })
  } else if (!next && match.round_name === 'Semifinal') {
    next = await insertMatch({ event_id:event.id, round_name:'Final', home_team_id:winnerId })
  } else if (!next && match.round_name === 'Cuartos') {
    return
  }
  if (!next) return
  if (next.home_team_id === null) await localDb.matches.update(next.id, { home_team_id:winnerId })
  else if (next.away_team_id === null) await localDb.matches.update(next.id, { away_team_id:winnerId })
}

async function saveMatchResult(matchId: number, body: Record<string, unknown>) {
  const match = await localDb.matches.get(matchId)
  if (!match) throw new Error('Partido no encontrado')
  if (match.status === 'FINALIZADO') throw new Error('El resultado ya fue registrado')
  const homeScore = requireInteger(body.home_score, 'Marcador local', 0)
  const awayScore = requireInteger(body.away_score, 'Marcador visitante', 0)
  const mvp = body.mvp_player_id == null ? null : requireInteger(body.mvp_player_id, 'MVP', 1)
  const homePlayers = await memberIds(match.home_team_id)
  const awayPlayers = await memberIds(match.away_team_id)
  const participants = new Set([...homePlayers,...awayPlayers])
  if (mvp !== null && !participants.has(mvp)) throw new Error('El MVP debe ser participante del partido')
  const suppliedStats = Array.isArray(body.stats) ? body.stats as Array<Record<string, unknown>> : []
  for (const stat of suppliedStats) {
    const playerId = requireInteger(stat.player_id, 'Jugador de estadísticas', 1)
    if (!participants.has(playerId)) throw new Error('Las estadísticas solo pueden asignarse a participantes del partido')
  }
  const saved: MatchRecord = {
    ...match,
    home_score:homeScore,
    away_score:awayScore,
    sport_score:body.sport_score == null ? null : requireText(body.sport_score, 'Marcador deportivo', 0, 200),
    status:'FINALIZADO',
    mvp_player_id:mvp,
    played_at:now(),
  }
  await localDb.matches.put(saved)
  for (const stat of suppliedStats) {
    const playerId = Number(stat.player_id)
    const existing = await localDb.matchStats.where('[match_id+player_id]').equals([matchId,playerId]).first()
    const row: MatchStatRecord = {
      id:existing?.id ?? await allocateId(),
      match_id:matchId,
      player_id:playerId,
      goals:requireInteger(stat.goals ?? 0, 'Goles', 0),
      assists:requireInteger(stat.assists ?? 0, 'Asistencias', 0),
      yellow_cards:requireInteger(stat.yellow_cards ?? 0, 'Tarjetas amarillas', 0, 2),
      red_cards:requireInteger(stat.red_cards ?? 0, 'Tarjetas rojas', 0, 1),
      points_won:requireInteger(stat.points_won ?? 0, 'Puntos ganados', 0),
    }
    await localDb.matchStats.put(row)
  }
  const deltas = calculateEloDeltas(homeScore,awayScore,mvp,homePlayers,awayPlayers)
  for (const [playerId,delta] of deltas) {
    const player = await localDb.players.get(playerId)
    if (!player) throw new Error(`Jugador ${playerId} no encontrado`)
    const updatedElo = Math.max(1,Math.min(100,player.elo+delta))
    await localDb.players.update(playerId,{ elo:updatedElo })
    await localDb.eloHistory.add({
      id:await allocateId(), player_id:playerId, match_id:matchId,
      elo_before:player.elo, elo_after:updatedElo, delta:updatedElo-player.elo, created_at:now(),
    })
  }
  const winner = homeScore > awayScore ? match.home_team_id : match.away_team_id
  if (winner !== null) await advanceBracket(saved,winner)
  return saved
}

async function read(path: string): Promise<unknown> {
  if (path === '/backup') return getLocalBackup()
  if (path === '/dashboard') return calculateDashboard()
  if (path === '/players') return (await localDb.players.toArray())
    .sort((a,b) => b.elo-a.elo || a.name.localeCompare(b.name))
  if (path === '/events') {
    const events = await localDb.events.toArray()
    return Promise.all(events.sort((a,b) => b.created_at.localeCompare(a.created_at)).map(async event => ({
      ...event,
      team_count:(await listTeams(event.id)).length,
      match_count:await localDb.matches.where('event_id').equals(event.id).count(),
    })))
  }
  if (path === '/teams') {
    const [teams,events,members] = await Promise.all([
      listTeams(), localDb.events.toArray(), localDb.teamMembers.toArray(),
    ])
    const eventsById = new Map(events.map(event => [event.id,event.name]))
    const memberCounts = new Map<number,number>()
    for (const member of members) memberCounts.set(member.team_id,(memberCounts.get(member.team_id) ?? 0)+1)
    return teams.sort((a,b) => b.id-a.id).map(team => ({
      ...team, event_name:team.event_id == null ? null : eventsById.get(team.event_id) ?? null,
      member_count:memberCounts.get(team.id) ?? 0,
    }))
  }
  if (path === '/matches') return matchesForDisplay()
  if (path.startsWith('/head-to-head')) {
    const url=new URL(path,'http://matchday.local')
    const left=(url.searchParams.get('left')??'').split(',').filter(Boolean).map(Number)
    const right=(url.searchParams.get('right')??'').split(',').filter(Boolean).map(Number)
    const [matches,members]=await Promise.all([localDb.matches.toArray(),localDb.teamMembers.toArray()])
    return calculateHeadToHead(left,right,matches,members)
  }
  if (path === '/seasons') return (await localDb.seasonArchives.toArray()).sort((a,b)=>b.ended_at.localeCompare(a.ended_at))
  if (path === '/match-stats') {
    const [stats,players] = await Promise.all([localDb.matchStats.toArray(),localDb.players.toArray()])
    const playersById = new Map(players.map(player => [player.id,player]))
    return stats.sort((a,b) => b.match_id-a.match_id).map(stat => ({
      ...stat, player_name:playersById.get(stat.player_id)?.name ?? 'Jugador',
      nickname:playersById.get(stat.player_id)?.nickname ?? null,
    }))
  }

  const eventDetailMatch = path.match(/^\/events\/(\d+)$/)
  if (eventDetailMatch) return eventDetail(Number(eventDetailMatch[1]))
  const standingMatch = path.match(/^\/events\/(\d+)\/standings$/)
  if (standingMatch) {
    const eventId = Number(standingMatch[1])
    if (!await localDb.events.get(eventId)) throw new Error('Evento no encontrado')
    const teams = await listTeams(eventId)
    const matches = await localDb.matches.where('event_id').equals(eventId).toArray()
    return calculateStandings(teams,matches)
  }
  const individualMatch = path.match(/^\/events\/(\d+)\/individual-standings$/)
  if (individualMatch) return individualStandings(Number(individualMatch[1]))
  const profileMatch = path.match(/^\/players\/(\d+)\/profile$/)
  if (profileMatch) {
    const playerId = Number(profileMatch[1])
    const player = await localDb.players.get(playerId)
    if (!player) throw new Error('Jugador no encontrado')
    const [players,members,matches,histories,stats] = await Promise.all([
      localDb.players.toArray(), localDb.teamMembers.toArray(),
      localDb.matches.toArray(), localDb.eloHistory.toArray(),localDb.matchStats.toArray(),
    ])
    return {
      ...calculatePlayerProfile(player,players,matches,members,histories),
      badges:calculatePlayerBadges(playerId,players,matches,members,stats),
    }
  }
  throw new Error(`Lectura local no implementada: ${path}`)
}

function parseBackup(input: unknown): BackupData {
  if (!isLocalBackup(input)) throw new Error('La copia no tiene el formato MatchDay Pro v1')
  const data = input.data
  const keys = {
    players:new Set<number>(), events:new Set<number>(), teams:new Set<number>(),
    matches:new Set<number>(), stats:new Set<string>(), history:new Set<string>(),
  }
  const uniqueIds = (rows: Array<{id:number}>, table: string, target: Set<number>) => {
    for (const row of rows) {
      if (!Number.isSafeInteger(row.id) || row.id <= 0 || target.has(row.id)) throw new Error(`Identificador inválido o duplicado en ${table}`)
      target.add(row.id)
    }
  }
  uniqueIds(data.players,'players',keys.players)
  uniqueIds(data.events,'events',keys.events)
  uniqueIds(data.teams,'teams',keys.teams)
  uniqueIds(data.matches,'matches',keys.matches)
  uniqueIds(data.match_stats,'match_stats',new Set<number>())
  uniqueIds(data.elo_history,'elo_history',new Set<number>())
  const memberPairs = new Set<string>()
  for (const member of data.team_members) {
    const key = `${member.team_id}:${member.player_id}`
    if (memberPairs.has(key) || !keys.teams.has(member.team_id) || !keys.players.has(member.player_id)) {
      throw new Error('La copia contiene miembros duplicados o referencias inválidas')
    }
    memberPairs.add(key)
  }
  for (const team of data.teams) {
    if (team.event_id !== null && !keys.events.has(team.event_id)) throw new Error('Equipo referencia una competición inexistente')
  }
  for (const row of data.event_participants) {
    const hasTeam = row.team_id !== null
    const hasPlayer = row.player_id !== null
    if (!keys.events.has(row.event_id) || hasTeam === hasPlayer ||
      (row.team_id !== null && !keys.teams.has(row.team_id)) ||
      (row.player_id !== null && !keys.players.has(row.player_id))) {
      throw new Error('La copia contiene participantes inválidos')
    }
  }
  for (const match of data.matches) {
    if ((match.event_id !== null && !keys.events.has(match.event_id)) ||
      (match.home_team_id !== null && !keys.teams.has(match.home_team_id)) ||
      (match.away_team_id !== null && !keys.teams.has(match.away_team_id)) ||
      (match.mvp_player_id !== null && !keys.players.has(match.mvp_player_id))) {
      throw new Error('La copia contiene partidos con referencias inválidas')
    }
  }
  for (const row of data.match_stats) {
    const key = `${row.match_id}:${row.player_id}`
    if (keys.stats.has(key) || !keys.matches.has(row.match_id) || !keys.players.has(row.player_id)) {
      throw new Error('La copia contiene estadísticas duplicadas o referencias inválidas')
    }
    keys.stats.add(key)
  }
  for (const row of data.elo_history) {
    const key = `${row.player_id}:${row.match_id}`
    if (keys.history.has(key) || !keys.matches.has(row.match_id) || !keys.players.has(row.player_id)) {
      throw new Error('La copia contiene historial ELO duplicado o referencias inválidas')
    }
    keys.history.add(key)
  }
  const liveEventIds = new Set<string>()
  for (const row of data.live_events ?? []) {
    if (typeof row.id !== 'string' || liveEventIds.has(row.id) || !keys.matches.has(row.match_id) ||
      (row.player_id !== null && !keys.players.has(row.player_id)) ||
      !['GOAL','ASSIST','YELLOW_CARD','RED_CARD','GAME','SET'].includes(row.kind) ||
      !['home','away'].includes(row.side) || !Number.isSafeInteger(row.elapsed_seconds) || row.elapsed_seconds < 0) {
      throw new Error('La copia contiene acciones en directo inválidas')
    }
    liveEventIds.add(row.id)
  }
  const seasonIds=new Set<string>()
  for(const season of data.season_archives??[]) {
    if(typeof season.id!=='string'||seasonIds.has(season.id)||
      !Number.isSafeInteger(season.source_event_id)||season.source_event_id<=0||
      typeof season.name!=='string'||typeof season.started_at!=='string'||typeof season.ended_at!=='string'||
      !['PADEL','FUTBOL7'].includes(season.sport)||
      !['LIGA','ELIMINATORIA','AMERICANO_PADEL'].includes(season.format)||
      !Array.isArray(season.podium)||season.podium.length>3||
      season.podium.some(row=>!Number.isSafeInteger(row.team_id)||row.team_id<=0||
        typeof row.name!=='string'||!Number.isSafeInteger(row.points)||row.points<0||
        !Number.isSafeInteger(row.goal_difference)||!Number.isSafeInteger(row.rank)||row.rank<1||row.rank>3)||
      (season.next_event_id!==null&&(!Number.isSafeInteger(season.next_event_id)||season.next_event_id<=0))) {
      throw new Error('La copia contiene temporadas archivadas inválidas')
    }
    seasonIds.add(season.id)
  }
  return { ...data, live_events:data.live_events??[], season_archives:data.season_archives??[] }
}

export function validateLocalBackup(input: unknown): LocalBackup {
  const data = parseBackup(input)
  const backup = input as LocalBackup
  return { ...backup, data }
}

async function write(path: string, method: string, body: Record<string, unknown>): Promise<unknown> {
  if (path === '/backup/import' && method === 'POST') {
    if (body.confirmation !== 'RESTAURAR') throw new Error('Confirma la restauración escribiendo RESTAURAR')
    const backup = body.backup as LocalBackup
    const data = parseBackup(backup)
    return mutate(method,path,body,async () => {
      await replaceLocalData(data)
      return { ok:true, counts:Object.fromEntries(Object.entries(data).map(([key,rows]) => [key,rows.length])) }
    })
  }
  if(path==='/quick-match'&&method==='POST') {
    return mutate(method,path,body,async()=>{
      const sport=requireSport(body.sport)
      const homeIds=Array.isArray(body.home_player_ids)?body.home_player_ids.map(id=>requireInteger(id,'Jugador',1)):[]
      const awayIds=Array.isArray(body.away_player_ids)?body.away_player_ids.map(id=>requireInteger(id,'Jugador',1)):[]
      if(!homeIds.length||!awayIds.length||new Set([...homeIds,...awayIds]).size!==homeIds.length+awayIds.length) {
        throw new Error('Cada jugador debe estar en un solo equipo')
      }
      const home=await insertTeam({name:'Equipo Local',sport,player_ids:homeIds})
      const away=await insertTeam({name:'Equipo Visitante',sport,player_ids:awayIds})
      const match=await insertMatch({round_name:requireText(body.round_name??'Pachanga','La ronda',1,80),home_team_id:home.id,away_team_id:away.id})
      return (await matchesForDisplay([match]))[0]
    })
  }
  if(path==='/seasons/archive'&&method==='POST') {
    return mutate(method,path,body,async()=>{
      const eventId=requireInteger(body.event_id,'Competición',1)
      const event=await localDb.events.get(eventId)
      if(!event||event.status!=='ACTIVO')throw new Error('Selecciona una competición activa')
      const [teams,matches]=await Promise.all([listTeams(eventId),localDb.matches.where('event_id').equals(eventId).toArray()])
      if(!matches.length||matches.some(match=>match.status!=='FINALIZADO'))throw new Error('Todos los partidos deben estar finalizados para cerrar la temporada')
      if(await localDb.seasonArchives.filter(archive=>archive.source_event_id===eventId).count()) {
        throw new Error('La temporada ya se archivó')
      }
      const standings=calculateStandings(teams,matches)
      const archive:SeasonArchiveRecord={
        id:crypto.randomUUID(),source_event_id:event.id,name:requireText(body.name??event.name,'Temporada',2,100),
        sport:event.sport,format:event.format,started_at:event.created_at,ended_at:now(),
        podium:standings.slice(0,3).map((row,index)=>({
          rank:index+1,team_id:row.team_id,name:row.name,points:row.puntos,goal_difference:row.dif,
        })),
        next_event_id:null,
      }
      await localDb.seasonArchives.add(archive)
      await localDb.events.update(eventId,{status:'FINALIZADO'})
      return archive
    })
  }
  if(path==='/seasons/start'&&method==='POST') {
    return mutate(method,path,body,async()=>{
      const archiveId=requireText(body.archive_id,'Temporada archivada',1,80)
      const archive=await localDb.seasonArchives.get(archiveId)
      if(!archive)throw new Error('No se encontró la temporada archivada')
      if(archive.next_event_id!==null)throw new Error('Ya se inició una nueva temporada')
      const source=await localDb.events.get(archive.source_event_id)
      if(!source)throw new Error('No se encontró la competición archivada')
      const name=requireText(body.name,'El nombre de la temporada',2,100)
      if(body.elo_reset!=='keep'&&body.elo_reset!=='soft')throw new Error('Selecciona una opción de ELO válida')
      const sourceTeams=await listTeams(source.id)
      const seasonPlayerIds=new Set<number>()
      for(const team of sourceTeams)for(const id of await memberIds(team.id))seasonPlayerIds.add(id)
      if(body.elo_reset==='soft') {
        for(const playerId of seasonPlayerIds) {
          const player=await localDb.players.get(playerId)
          if(!player)continue
          const elo=Math.max(1,Math.round(100+(player.elo-100)*0.25))
          await localDb.players.update(player.id,{elo})
        }
      }
      const event:EventRecord={
        id:await allocateId(),name,sport:source.sport,format:source.format,status:'ACTIVO',created_at:now(),
      }
      await localDb.events.add(event)
      for(const team of sourceTeams) {
        const ids=await memberIds(team.id)
        await insertTeam({event_id:event.id,name:team.name,sport:team.sport,player_ids:ids})
      }
      await localDb.seasonArchives.update(archive.id,{next_event_id:event.id})
      return event
    })
  }
  if (path === '/events' && method === 'POST') {
    return mutate(method,path,body,async () => {
      const format = body.format
      if (!['LIGA','ELIMINATORIA','AMERICANO_PADEL'].includes(String(format))) throw new Error('Formato inválido')
      const sport = requireSport(body.sport)
      if (format === 'AMERICANO_PADEL' && sport !== 'PADEL') throw new Error('El americano solo está disponible para pádel')
      const event: EventRecord = {
        id:await allocateId(), name:requireText(body.name,'El nombre',2,100), sport,
        format:format as EventRecord['format'],
        status:body.status === 'FINALIZADO' || body.status === 'BORRADOR' ? body.status : 'ACTIVO',
        created_at:now(),
      }
      await localDb.events.add(event)
      return event
    })
  }
  const eventMutation = path.match(/^\/events\/(\d+)$/)
  if (eventMutation && (method === 'PUT' || method === 'DELETE')) {
    const id = Number(eventMutation[1])
    return mutate(method,path,body,async () => {
      const current = await localDb.events.get(id)
      if (!current) throw new Error('Evento no encontrado')
      if (method === 'DELETE') {
        await removeEvent(id)
        return undefined
      }
      const updated: EventRecord = {
        ...current,
        name:requireText(body.name,'El nombre',2,100),
        sport:requireSport(body.sport),
        format:body.format as EventRecord['format'],
        status:(body.status ?? 'ACTIVO') as EventRecord['status'],
      }
      if (!['LIGA','ELIMINATORIA','AMERICANO_PADEL'].includes(updated.format) ||
        !['ACTIVO','FINALIZADO','BORRADOR'].includes(updated.status)) throw new Error('Formato o estado inválido')
      await localDb.events.put(updated)
      return updated
    })
  }
  if (path === '/players' && method === 'POST') {
    return mutate(method,path,body,async () => {
      const player: PlayerRecord = {
        id:await allocateId(),
        name:requireText(body.name,'El nombre',2,80),
        nickname:body.nickname == null || body.nickname === '' ? null : requireText(body.nickname,'El apodo',1,40),
        preferred_sport:requireSport(body.preferred_sport),
        elo:requireInteger(body.elo,'ELO',1,100),
        position:body.position == null || body.position === '' ? null : requireText(body.position,'La posición',1,40),
        created_at:now(),
      }
      await localDb.players.add(player)
      return player
    })
  }
  const playerMutation = path.match(/^\/players\/(\d+)$/)
  if (playerMutation && (method === 'PUT' || method === 'DELETE')) {
    const id = Number(playerMutation[1])
    return mutate(method,path,body,async () => {
      const player = await localDb.players.get(id)
      if (!player) throw new Error('Jugador no encontrado')
      if (method === 'DELETE') {
        await localDb.players.delete(id)
        await localDb.teamMembers.where('player_id').equals(id).delete()
        await localDb.eventParticipants.where('player_id').equals(id).delete()
        await localDb.matchStats.where('player_id').equals(id).delete()
        await localDb.eloHistory.where('player_id').equals(id).delete()
        const liveActions=await localDb.liveEvents.filter(event=>event.player_id===id).toArray()
        await localDb.liveEvents.bulkPut(liveActions.map(event=>({...event,player_id:null})))
        const affected = await localDb.matches.filter(match => match.mvp_player_id === id).toArray()
        await Promise.all(affected.map(match => localDb.matches.update(match.id,{mvp_player_id:null})))
        return undefined
      }
      const updated: PlayerRecord = {
        ...player,
        name:requireText(body.name,'El nombre',2,80),
        nickname:body.nickname == null || body.nickname === '' ? null : requireText(body.nickname,'El apodo',1,40),
        preferred_sport:requireSport(body.preferred_sport),
        elo:requireInteger(body.elo,'ELO',1,100),
        position:body.position == null || body.position === '' ? null : requireText(body.position,'La posición',1,40),
      }
      await localDb.players.put(updated)
      return updated
    })
  }
  if (path === '/teams' && method === 'POST') {
    return mutate(method,path,body,() => insertTeam(body as Parameters<typeof insertTeam>[0]))
  }
  const teamMutation = path.match(/^\/teams\/(\d+)$/)
  if (teamMutation && method === 'DELETE') {
    const id = Number(teamMutation[1])
    return mutate(method,path,body,async () => {
      if (!await localDb.teams.get(id)) throw new Error('Equipo no encontrado')
      await localDb.teams.delete(id)
      await localDb.teamMembers.where('team_id').equals(id).delete()
      await localDb.eventParticipants.where('team_id').equals(id).delete()
      const affected = await localDb.matches.filter(match => match.home_team_id === id || match.away_team_id === id).toArray()
      await Promise.all(affected.map(match => localDb.matches.update(match.id,{
        home_team_id:match.home_team_id === id ? null : match.home_team_id,
        away_team_id:match.away_team_id === id ? null : match.away_team_id,
      })))
      return undefined
    })
  }
  if (path === '/matches' && method === 'POST') {
    return mutate(method,path,body,() => insertMatch(body as Partial<MatchRecord> & Pick<MatchRecord,'round_name'>))
  }
  const resultRoute = path.match(/^\/matches\/(\d+)\/result$/)
  if (resultRoute && method === 'POST') {
    const matchId = Number(resultRoute[1])
    return mutate(method,path,body,() => saveMatchResult(matchId,body))
  }
  const fixtureRoute = path.match(/^\/events\/(\d+)\/generate-fixtures$/)
  if (fixtureRoute && method === 'POST') {
    const eventId = Number(fixtureRoute[1])
    return mutate(method,path,body,() => generateFixtures(eventId))
  }
  const matchMutation = path.match(/^\/matches\/(\d+)$/)
  if (matchMutation && (method === 'PUT' || method === 'DELETE')) {
    const id = Number(matchMutation[1])
    return mutate(method,path,body,async () => {
      const current = await localDb.matches.get(id)
      if (!current) throw new Error('Partido no encontrado')
      if (method === 'DELETE') {
        await localDb.matches.delete(id)
        await localDb.matchStats.where('match_id').equals(id).delete()
        await localDb.eloHistory.where('match_id').equals(id).delete()
        await localDb.liveEvents.where('match_id').equals(id).delete()
        await localDb.liveSessions.delete(id)
        return undefined
      }
      if (current.status === 'FINALIZADO') throw new Error('Un resultado finalizado no se puede editar')
      const updated: MatchRecord = {
        ...current,
        event_id:body.event_id == null ? null : requireInteger(body.event_id,'Competición',1),
        round_name:requireText(body.round_name,'La ronda',1,80),
        home_team_id:body.home_team_id == null ? null : requireInteger(body.home_team_id,'Equipo local',1),
        away_team_id:body.away_team_id == null ? null : requireInteger(body.away_team_id,'Equipo visitante',1),
        home_score:body.home_score == null ? 0 : requireInteger(body.home_score,'Marcador local',0),
        away_score:body.away_score == null ? 0 : requireInteger(body.away_score,'Marcador visitante',0),
        sport_score:body.sport_score == null ? null : requireText(body.sport_score,'Marcador deportivo',0,200),
        status:(body.status ?? 'PROGRAMADO') as MatchRecord['status'],
        mvp_player_id:body.mvp_player_id == null ? null : requireInteger(body.mvp_player_id,'MVP',1),
        played_at:body.played_at == null ? null : String(body.played_at),
      }
      if (updated.status === 'FINALIZADO') throw new Error('Registra los marcadores finalizados mediante el acta')
      await localDb.matches.put(updated)
      return updated
    })
  }
  if (path === '/match-stats' && method === 'POST') {
    return mutate(method,path,body,async () => {
      const matchId = requireInteger(body.match_id,'Partido',1)
      const playerId = requireInteger(body.player_id,'Jugador',1)
      const match = await localDb.matches.get(matchId)
      if (!match) throw new Error('Partido no encontrado')
      if (!await localDb.players.get(playerId)) throw new Error('Jugador no encontrado')
      const existing = await localDb.matchStats.where('[match_id+player_id]').equals([matchId,playerId]).first()
      const row: MatchStatRecord = {
        id:existing?.id ?? await allocateId(), match_id:matchId, player_id:playerId,
        goals:requireInteger(body.goals ?? 0,'Goles',0),
        assists:requireInteger(body.assists ?? 0,'Asistencias',0),
        yellow_cards:requireInteger(body.yellow_cards ?? 0,'Tarjetas amarillas',0,2),
        red_cards:requireInteger(body.red_cards ?? 0,'Tarjetas rojas',0,1),
        points_won:requireInteger(body.points_won ?? 0,'Puntos ganados',0),
      }
      await localDb.matchStats.put(row)
      return row
    })
  }
  throw new Error(`Escritura local no implementada: ${method} ${path}`)
}

export async function initializeAppData(apiBase: string): Promise<'server' | 'empty' | 'existing'> {
  return initializeLocalDatabase(apiBase)
}

export async function localApiRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const method = options?.method?.toUpperCase() ?? 'GET'
  const normalizedPath = path.startsWith('/head-to-head?')?path:path.split('?')[0]
  let body: Record<string, unknown> = {}
  if (options?.body && typeof options.body === 'string') {
    try { body = JSON.parse(options.body) as Record<string, unknown> }
    catch { throw new Error('El cuerpo de la solicitud local no es JSON válido') }
  }
  const result = method === 'GET' ? await read(normalizedPath) : await write(normalizedPath,method,body)
  return result as T
}

export type SyncConflictPlan = {
  base: LocalBackup | null
  local: LocalBackup
  remote: LocalBackup
  conflicts: Array<{ key: string; table: keyof BackupData; label: string; local: unknown; remote: unknown }>
  automatic: BackupData
}

const mergeKeys: Record<keyof BackupData, (row: Record<string, unknown>) => string> = {
  players:row => String(row.id),
  events:row => String(row.id),
  teams:row => String(row.id),
  team_members:row => `${row.team_id}:${row.player_id}`,
  event_participants:row => `${row.event_id}:${row.team_id ?? 'null'}:${row.player_id ?? 'null'}`,
  matches:row => String(row.id),
  match_stats:row => `${row.match_id}:${row.player_id}`,
  elo_history:row => `${row.player_id}:${row.match_id}`,
  live_events:row => String(row.id),
  season_archives:row => String(row.id),
}

function semanticRow(table: keyof BackupData, row: Record<string, unknown> | undefined): string | null {
  if (!row) return null
  const normalized = { ...row }
  delete normalized.created_at
  if (table === 'match_stats' || table === 'elo_history') delete normalized.id
  return JSON.stringify(normalized,Object.keys(normalized).sort())
}

function rowLabel(table: keyof BackupData, row: Record<string, unknown>): string {
  if ('name' in row) return String(row.name)
  if (table === 'team_members') return `Equipo ${row.team_id} · jugador ${row.player_id}`
  if (table === 'event_participants') return `Participante de competición ${row.event_id}`
  if (table === 'match_stats') return `Estadística del partido ${row.match_id}`
  if (table === 'elo_history') return `Historial ELO · partido ${row.match_id}`
  if (table === 'live_events') return `Acción del partido ${row.match_id}`
  if (table === 'season_archives') return `Temporada ${row.name}`
  return `Registro ${String(row.id ?? '')}`
}

export function planBackupMerge(base: LocalBackup | null, local: LocalBackup, remote: LocalBackup): SyncConflictPlan {
  const automatic = {} as BackupData
  const conflicts: SyncConflictPlan['conflicts'] = []
  for (const table of Object.keys(mergeKeys) as Array<keyof BackupData>) {
    const keyFor = mergeKeys[table]
    const toMap = (backup: LocalBackup | null) => new Map(
      ((backup?.data[table] ?? []) as Array<Record<string, unknown>>).map(row => [keyFor(row),row]),
    )
    const baseRows = toMap(base)
    const localRows = toMap(local)
    const remoteRows = toMap(remote)
    const merged = new Map<string,Record<string,unknown>>()
    const allKeys = new Set([...baseRows.keys(),...localRows.keys(),...remoteRows.keys()])
    for (const key of allKeys) {
      const baseRow = baseRows.get(key)
      const localRow = localRows.get(key)
      const remoteRow = remoteRows.get(key)
      const localChanged = semanticRow(table,localRow) !== semanticRow(table,baseRow)
      const remoteChanged = semanticRow(table,remoteRow) !== semanticRow(table,baseRow)
      if (localChanged && remoteChanged && semanticRow(table,localRow) !== semanticRow(table,remoteRow)) {
        conflicts.push({
          key, table, label:rowLabel(table,localRow ?? remoteRow ?? {}),
          local:localRow ?? null, remote:remoteRow ?? null,
        })
      } else {
        const chosen = localChanged ? localRow : remoteRow ?? localRow
        if (chosen) merged.set(key,chosen)
      }
    }
    automatic[table] = [...merged.values()] as never
  }
  return { base, local, remote, conflicts, automatic }
}

export function resolveBackupConflicts(
  plan: SyncConflictPlan,
  choices: Record<string,'local'|'remote'>,
): BackupData {
  const resolved = Object.fromEntries(
    (Object.keys(plan.automatic) as Array<keyof BackupData>).map(table => [table,[...plan.automatic[table]]]),
  ) as unknown as BackupData
  for (const conflict of plan.conflicts) {
    const choice = choices[`${conflict.table}:${conflict.key}`]
    if (!choice) throw new Error('Resuelve todos los conflictos antes de sincronizar')
    const row = conflict[choice]
    const rows = resolved[conflict.table] as unknown as Array<Record<string,unknown>>
    const keyFor = mergeKeys[conflict.table]
    const index = rows.findIndex(candidate => keyFor(candidate) === conflict.key)
    if (index >= 0) rows.splice(index,1)
    if (row) rows.push(row as Record<string,unknown>)
  }
  return resolved
}

export async function synchronizeLocalData(
  apiBase: string,
  plan?: SyncConflictPlan,
  choices?: Record<string,'local'|'remote'>,
): Promise<{ status:'synced'|'conflicts'; plan?:SyncConflictPlan }> {
  let activePlan = plan
  if (!activePlan) {
    const response = await fetch(`${apiBase}/backup`,{cache:'no-store',signal:AbortSignal.timeout(10000)})
    if (!response.ok) throw new Error(`El servidor rechazó la lectura de la copia (${response.status})`)
    const rawRemote = await response.json() as LocalBackup
    if (!isLocalBackup(rawRemote)) throw new Error('El servidor devolvió una copia con formato inválido')
    if (!rawRemote.revision) throw new Error('El servidor no admite sincronización segura; actualiza el backend')
    if (!Array.isArray(rawRemote.data.live_events)) {
      throw new Error('Actualiza el backend para sincronizar las cronologías de partidos en directo.')
    }
    const remote={...rawRemote,data:{...rawRemote.data,season_archives:rawRemote.data.season_archives??[]}}
    const [base,local] = await Promise.all([getSyncBase(),getLocalBackup()])
    activePlan = planBackupMerge(base,local,remote)
  }
  if (activePlan.conflicts.length && !choices) return { status:'conflicts', plan:activePlan }
  const data = activePlan.conflicts.length
    ? resolveBackupConflicts(activePlan,choices ?? {})
    : activePlan.automatic
  const outgoing: LocalBackup = { version:1, exportedAt:now(), data }
  const response = await fetch(`${apiBase}/backup/import`,{
    method:'POST',
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({
      confirmation:'RESTAURAR',
      expectedRevision:activePlan.remote.revision,
      backup:outgoing,
    }),
    signal:AbortSignal.timeout(15000),
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as {error?:string}|null
    if (response.status === 409) {
      throw new Error(payload?.error ?? 'El servidor cambió durante la sincronización. Vuelve a sincronizar para comparar los cambios.')
    }
    throw new Error(payload?.error ?? `No se pudo sincronizar con el servidor (${response.status})`)
  }
  await replaceLocalData(data)
  await setSyncBase(outgoing)
  await clearSyncQueue()
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('matchday-local-change'))
  return { status:'synced' }
}
