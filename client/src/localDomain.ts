import type {
  EloHistoryRecord,
  MatchRecord,
  PlayerRecord,
  TeamRecord,
  TeamMemberRecord,
} from './localDb'

export type Fixture = { home: number; away: number; round: number }
export type AmericanMatch = { home: [number, number]; away: [number, number]; court: number }
export type AmericanRound = { round: number; matches: AmericanMatch[] }
export type Standing = { team_id:number; name:string; pj:number; pg:number; pe:number; pp:number; gf:number; gc:number; dif:number; puntos:number }

export function generateRoundRobin(teamIds: number[]): Fixture[] {
  if (new Set(teamIds).size !== teamIds.length) throw new Error('Los equipos deben ser únicos')
  if (teamIds.length < 2) throw new Error('Se necesitan al menos dos equipos')
  const teams: Array<number | null> = [...teamIds]
  if (teams.length % 2) teams.push(null)
  const fixtures: Fixture[] = []
  for (let round = 0; round < teams.length - 1; round++) {
    for (let index = 0; index < teams.length / 2; index++) {
      const home = teams[index]
      const away = teams[teams.length - 1 - index]
      if (home !== null && away !== null) {
        fixtures.push({ home: round % 2 ? away : home, away: round % 2 ? home : away, round: round + 1 })
      }
    }
    const last = teams.pop()
    if (last !== undefined) teams.splice(1, 0, last)
  }
  return fixtures
}

export function generateAmericanRounds(playerIds: number[]): AmericanRound[] {
  if (new Set(playerIds).size !== playerIds.length) throw new Error('Los jugadores deben ser únicos')
  if (playerIds.length < 4 || playerIds.length % 4 !== 0) {
    throw new Error('El americano requiere un mínimo de 4 jugadores y grupos de 4')
  }
  const players = [...playerIds]
  const rounds: AmericanRound[] = []
  for (let round = 0; round < players.length - 1; round++) {
    const pairs = Array.from({ length: players.length / 2 }, (_, index) =>
      [players[index], players[players.length - 1 - index]] as [number, number])
    const matches: AmericanMatch[] = []
    for (let index = 0; index < pairs.length; index += 2) {
      matches.push({ home:pairs[index], away:pairs[index + 1], court:index / 2 + 1 })
    }
    rounds.push({ round:round + 1, matches })
    const last = players.pop()
    if (last !== undefined) players.splice(1, 0, last)
  }
  return rounds
}

export function calculateStandings(
  teams: Array<Pick<TeamRecord, 'id' | 'name'>>,
  matches: MatchRecord[],
): Standing[] {
  const rows = teams.map(team => ({
    team_id:team.id, name:team.name, pj:0, pg:0, pe:0, pp:0, gf:0, gc:0, dif:0, puntos:0,
  }))
  const byId = new Map(rows.map(row => [row.team_id, row]))
  for (const match of matches) {
    if (match.status !== 'FINALIZADO' || match.home_team_id == null || match.away_team_id == null) continue
    const home = byId.get(match.home_team_id)
    const away = byId.get(match.away_team_id)
    if (!home || !away || home === away) continue
    home.pj++; away.pj++
    home.gf += match.home_score; home.gc += match.away_score
    away.gf += match.away_score; away.gc += match.home_score
    if (match.home_score > match.away_score) {
      home.pg++; away.pp++; home.puntos += 3
    } else if (match.home_score < match.away_score) {
      away.pg++; home.pp++; away.puntos += 3
    } else {
      home.pe++; away.pe++; home.puntos++; away.puntos++
    }
  }
  for (const row of rows) row.dif = row.gf - row.gc
  return rows.sort((a,b) => b.puntos-a.puntos || b.dif-a.dif || b.gf-a.gf || a.name.localeCompare(b.name))
}

export function calculateEloDeltas(
  homeScore: number,
  awayScore: number,
  mvpPlayerId: number | null,
  homePlayers: number[],
  awayPlayers: number[],
): Map<number, number> {
  const deltas = new Map<number, number>()
  const homeDelta = homeScore > awayScore ? 3 : homeScore < awayScore ? -2 : 1
  const awayDelta = awayScore > homeScore ? 3 : awayScore < homeScore ? -2 : 1
  for (const id of homePlayers) deltas.set(id, (deltas.get(id) ?? 0) + homeDelta)
  for (const id of awayPlayers) deltas.set(id, (deltas.get(id) ?? 0) + awayDelta)
  if (mvpPlayerId !== null) deltas.set(mvpPlayerId, (deltas.get(mvpPlayerId) ?? 0) + 5)
  return deltas
}

export function calculatePlayerProfile(
  player: PlayerRecord,
  allPlayers: PlayerRecord[],
  matches: MatchRecord[],
  members: TeamMemberRecord[],
  histories: EloHistoryRecord[],
) {
  const memberships = new Map<number, number[]>()
  for (const member of members) {
    const list = memberships.get(member.team_id) ?? []
    list.push(member.player_id)
    memberships.set(member.team_id, list)
  }
  const contexts = matches
    .filter(match => match.status === 'FINALIZADO')
    .flatMap(match => {
      const home = match.home_team_id == null ? [] : memberships.get(match.home_team_id) ?? []
      const away = match.away_team_id == null ? [] : memberships.get(match.away_team_id) ?? []
      const isHome = home.includes(player.id)
      if (!isHome && !away.includes(player.id)) return []
      const ownScore = isHome ? match.home_score : match.away_score
      const rivalScore = isHome ? match.away_score : match.home_score
      return [{
        match,
        teamId:isHome ? match.home_team_id : match.away_team_id,
        rivalTeamId:isHome ? match.away_team_id : match.home_team_id,
        outcome:ownScore > rivalScore ? 'W' : ownScore < rivalScore ? 'L' : 'D',
      }]
    })
    .sort((a,b) => (a.match.played_at ?? a.match.created_at).localeCompare(b.match.played_at ?? b.match.created_at) || a.match.id-b.match.id)

  const eloByMatch = new Map(histories.filter(row => row.player_id === player.id).map(row => [row.match_id, row.elo_after]))
  const deltas = contexts.map(({ match, outcome }) =>
    (outcome === 'W' ? 3 : outcome === 'L' ? -2 : 1) + (match.mvp_player_id === player.id ? 5 : 0))
  let elo = player.elo - deltas.reduce((sum, delta) => sum + delta, 0)
  const history = contexts.map(({ match, outcome }, index) => {
    elo = Math.max(1, Math.min(100, elo + deltas[index]))
    return {
      match:match.id,
      date:match.played_at ?? `Partido ${match.id}`,
      elo:eloByMatch.get(match.id) ?? elo,
      outcome,
      round:match.round_name,
    }
  })

  const partnerStats = new Map<number, { wins:number; matches:number }>()
  const rivalStats = new Map<number, { losses:number; matches:number }>()
  for (const context of contexts) {
    const ownTeamMembers = context.teamId == null ? [] : memberships.get(context.teamId) ?? []
    const opponents = context.rivalTeamId == null ? [] : memberships.get(context.rivalTeamId) ?? []
    for (const partnerId of ownTeamMembers.filter(id => id !== player.id)) {
      const row = partnerStats.get(partnerId) ?? { wins:0, matches:0 }
      row.matches++
      if (context.outcome === 'W') row.wins++
      partnerStats.set(partnerId, row)
    }
    for (const rivalId of opponents) {
      const row = rivalStats.get(rivalId) ?? { losses:0, matches:0 }
      row.matches++
      if (context.outcome === 'L') row.losses++
      rivalStats.set(rivalId, row)
    }
  }
  const names = new Map(allPlayers.map(row => [row.id, row.name]))
  const partners = [...partnerStats.entries()].sort((a,b) =>
    b[1].wins/b[1].matches-a[1].wins/a[1].matches || b[1].matches-a[1].matches)
  const rivals = [...rivalStats.entries()].sort((a,b) =>
    b[1].losses/b[1].matches-a[1].losses/a[1].matches || b[1].losses-a[1].losses)
  const wins = contexts.filter(row => row.outcome === 'W').length
  const draws = contexts.filter(row => row.outcome === 'D').length
  return {
    player,
    summary: {
      played:contexts.length, wins, draws, losses:contexts.length-wins-draws,
      winRate:contexts.length ? Math.round(wins/contexts.length*100) : 0,
      recent:contexts.slice(-5).map(row => row.outcome),
    },
    history,
    bestPartner:partners[0] ? {
      name:names.get(partners[0][0]) ?? 'Jugador',
      rate:Math.round(partners[0][1].wins/partners[0][1].matches*100),
      matches:partners[0][1].matches,
    } : null,
    nemesis:rivals[0] ? {
      name:names.get(rivals[0][0]) ?? 'Jugador',
      rate:Math.round(rivals[0][1].losses/rivals[0][1].matches*100),
      matches:rivals[0][1].matches,
    } : null,
  }
}
