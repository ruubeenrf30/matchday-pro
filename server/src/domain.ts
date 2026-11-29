import type Database from 'better-sqlite3'

export type Fixture = { home: number; away: number; round: number }
export type AmericanMatch = { home: [number, number]; away: [number, number]; court: number }
export type AmericanRound = { round: number; matches: AmericanMatch[] }
export type StandingInput = { team_id: number; name: string; home_team_id: number; away_team_id: number; home_score: number; away_score: number }
export type Standing = { team_id: number; name: string; pj: number; pg: number; pe: number; pp: number; gf: number; gc: number; dif: number; puntos: number }
export type MatchResult = {
  home_score: number
  away_score: number
  sport_score?: string | null
  mvp_player_id?: number | null
  stats?: Array<{ player_id: number; goals: number; assists: number; yellow_cards: number; red_cards: number; points_won: number }>
}

export function generateRoundRobin(teamIds: number[]): Fixture[] {
  if (new Set(teamIds).size !== teamIds.length) throw new Error('Los equipos deben ser únicos')
  if (teamIds.length < 2) throw new Error('Se necesitan al menos dos equipos')
  const teams: Array<number | null> = [...teamIds]
  if (teams.length % 2) teams.push(null)
  const fixtures: Fixture[] = []
  for (let round = 0; round < teams.length - 1; round++) {
    for (let i = 0; i < teams.length / 2; i++) {
      const home = teams[i]
      const away = teams[teams.length - 1 - i]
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

  const rounds: AmericanRound[] = []
  const players = [...playerIds]
  for (let round = 0; round < players.length - 1; round++) {
    const pairs: Array<[number, number]> = []
    for (let i = 0; i < players.length / 2; i++) {
      pairs.push([players[i], players[players.length - 1 - i]])
    }
    const matches: AmericanMatch[] = []
    for (let i = 0; i < pairs.length; i += 2) {
      matches.push({ home: pairs[i], away: pairs[i + 1], court: i / 2 + 1 })
    }
    rounds.push({ round: round + 1, matches })
    const last = players.pop()
    if (last !== undefined) players.splice(1, 0, last)
  }
  return rounds
}

export function calculateStandings(teamIds: Array<{ id: number; name: string }>, finishedMatches: StandingInput[]): Standing[] {
  const table = teamIds.map(team => ({
    team_id: team.id, name: team.name, pj: 0, pg: 0, pe: 0, pp: 0, gf: 0, gc: 0, dif: 0, puntos: 0,
  }))
  const byId = new Map(table.map(row => [row.team_id, row]))
  for (const match of finishedMatches) {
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
  for (const row of table) row.dif = row.gf - row.gc
  return table.sort((a,b) => b.puntos-a.puntos || b.dif-a.dif || b.gf-a.gf || a.name.localeCompare(b.name))
}

export function calculateEloDeltas(homeScore: number, awayScore: number, mvpPlayerId: number | null, homePlayers: number[], awayPlayers: number[]) {
  const deltas = new Map<number, number>()
  const homeDelta = homeScore > awayScore ? 3 : homeScore < awayScore ? -2 : 1
  const awayDelta = awayScore > homeScore ? 3 : awayScore < homeScore ? -2 : 1
  for (const id of homePlayers) deltas.set(id, (deltas.get(id) ?? 0) + homeDelta)
  for (const id of awayPlayers) deltas.set(id, (deltas.get(id) ?? 0) + awayDelta)
  if (mvpPlayerId !== null) deltas.set(mvpPlayerId, (deltas.get(mvpPlayerId) ?? 0) + 5)
  return deltas
}

export function recordMatchResult(database: Database.Database, matchId: number, result: MatchResult) {
  const match = database.prepare('SELECT * FROM matches WHERE id=?').get(matchId) as {
    id:number; status:string; home_team_id:number|null; away_team_id:number|null
  } | undefined
  if (!match) throw new Error('Partido no encontrado')
  if (match.status === 'FINALIZADO') throw new Error('El resultado ya fue registrado')

  const save = database.transaction(() => {
    database.prepare(`
      UPDATE matches SET home_score=@home_score,away_score=@away_score,sport_score=@sport_score,
      status='FINALIZADO',mvp_player_id=@mvp_player_id,played_at=datetime('now') WHERE id=@id
    `).run({
      home_score: result.home_score, away_score: result.away_score,
      sport_score: result.sport_score ?? null, mvp_player_id: result.mvp_player_id ?? null, id: matchId,
    })

    const upsert = database.prepare(`
      INSERT INTO match_stats (match_id,player_id,goals,assists,yellow_cards,red_cards,points_won)
      VALUES (@match_id,@player_id,@goals,@assists,@yellow_cards,@red_cards,@points_won)
      ON CONFLICT(match_id,player_id) DO UPDATE SET goals=@goals,assists=@assists,
      yellow_cards=@yellow_cards,red_cards=@red_cards,points_won=@points_won
    `)
    for (const stat of result.stats ?? []) upsert.run({ match_id:matchId, ...stat })

    const homePlayers = match.home_team_id === null ? [] : (database.prepare(
      'SELECT player_id FROM team_members WHERE team_id=?',
    ).all(match.home_team_id) as Array<{ player_id:number }>).map(row => row.player_id)
    const awayPlayers = match.away_team_id === null ? [] : (database.prepare(
      'SELECT player_id FROM team_members WHERE team_id=?',
    ).all(match.away_team_id) as Array<{ player_id:number }>).map(row => row.player_id)
    const participants = new Set([...homePlayers,...awayPlayers])
    if (result.mvp_player_id != null && !participants.has(result.mvp_player_id)) {
      throw new Error('El MVP debe ser participante del partido')
    }
    if ((result.stats ?? []).some(stat => !participants.has(stat.player_id))) {
      throw new Error('Las estadísticas solo pueden asignarse a participantes del partido')
    }
    const deltas = calculateEloDeltas(result.home_score, result.away_score, result.mvp_player_id ?? null, homePlayers, awayPlayers)
    const updatePlayer = database.prepare('UPDATE players SET elo=MAX(1,MIN(100,elo+?)) WHERE id=?')
    const insertHistory = database.prepare(`
      INSERT INTO elo_history (player_id,match_id,elo_before,elo_after,delta)
      VALUES (?,?,?,?,?)
    `)
    for (const [playerId, delta] of deltas) {
      const current = database.prepare('SELECT elo FROM players WHERE id=?').get(playerId) as { elo:number } | undefined
      if (!current) throw new Error(`Jugador ${playerId} no encontrado`)
      const after = Math.max(1, Math.min(100, current.elo + delta))
      updatePlayer.run(delta, playerId)
      insertHistory.run(playerId, matchId, current.elo, after, after - current.elo)
    }
  })
  save()
  return database.prepare('SELECT * FROM matches WHERE id=?').get(matchId)
}
