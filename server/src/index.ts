import express from 'express'
import cors from 'cors'
import path from 'node:path'
import { z } from 'zod'
import { db, initializeDatabase } from './db.js'

initializeDatabase()
const app = express()
app.use(cors())
app.use(express.json())

const sport = z.enum(['PADEL', 'FUTBOL7'])
const statusEvent = z.enum(['ACTIVO', 'FINALIZADO', 'BORRADOR'])
const statusMatch = z.enum(['PROGRAMADO', 'EN_CURSO', 'FINALIZADO', 'CANCELADO'])

const playerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  nickname: z.string().trim().max(40).optional().nullable(),
  preferred_sport: sport,
  elo: z.number().int().min(1).max(100),
  position: z.string().trim().max(40).optional().nullable(),
})

const eventSchema = z.object({
  name: z.string().trim().min(2).max(100),
  sport,
  format: z.enum(['LIGA', 'ELIMINATORIA', 'AMERICANO_PADEL']),
  status: statusEvent.optional(),
})

const teamSchema = z.object({
  event_id: z.number().int().positive().nullable().optional(),
  name: z.string().trim().min(2).max(100),
  sport,
  player_ids: z.array(z.number().int().positive()).optional(),
})

const matchSchema = z.object({
  event_id: z.number().int().positive().nullable().optional(),
  round_name: z.string().trim().min(1).max(80),
  home_team_id: z.number().int().positive().nullable().optional(),
  away_team_id: z.number().int().positive().nullable().optional(),
  home_score: z.number().int().min(0).optional(),
  away_score: z.number().int().min(0).optional(),
  sport_score: z.string().trim().max(200).optional().nullable(),
  status: statusMatch.optional(),
  mvp_player_id: z.number().int().positive().nullable().optional(),
  played_at: z.string().datetime({ offset: true }).optional().nullable(),
})

const statSchema = z.object({
  match_id: z.number().int().positive(),
  player_id: z.number().int().positive(),
  goals: z.number().int().min(0).optional(),
  assists: z.number().int().min(0).optional(),
  yellow_cards: z.number().int().min(0).max(2).optional(),
  red_cards: z.number().int().min(0).max(1).optional(),
  points_won: z.number().int().min(0).optional(),
})

function validate<T extends z.ZodType>(schema: T) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const parsed = schema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({ error: 'Datos invalidos', issues: parsed.error.issues })
    }
    req.body = parsed.data
    next()
  }
}

app.get('/api/health', (_req, res) => res.json({ ok: true }))

app.get('/api/dashboard', (_req, res) => {
  const players = (db.prepare('SELECT COUNT(*) AS count FROM players').get() as { count: number }).count
  const events = (db.prepare('SELECT COUNT(*) AS count FROM events').get() as { count: number }).count
  const matches = (db.prepare('SELECT COUNT(*) AS count FROM matches').get() as { count: number }).count
  const finished = (db.prepare("SELECT COUNT(*) AS count FROM matches WHERE status = 'FINALIZADO'").get() as { count: number }).count
  const recentEvents = db.prepare(`
    SELECT e.*, (SELECT COUNT(*) FROM teams t WHERE t.event_id = e.id) AS team_count
    FROM events e ORDER BY e.created_at DESC LIMIT 5
  `).all()
  res.json({ players, events, matches, finished, recentEvents })
})

app.get('/api/players', (_req, res) => {
  res.json(db.prepare('SELECT * FROM players ORDER BY elo DESC, name ASC').all())
})
app.post('/api/players', validate(playerSchema), (req, res) => {
  const result = db.prepare('INSERT INTO players (name,nickname,preferred_sport,elo,position) VALUES (@name,@nickname,@preferred_sport,@elo,@position)').run(req.body)
  res.status(201).json(db.prepare('SELECT * FROM players WHERE id = ?').get(result.lastInsertRowid))
})
app.put('/api/players/:id', validate(playerSchema), (req, res) => {
  const id = Number(req.params.id)
  const result = db.prepare('UPDATE players SET name=@name,nickname=@nickname,preferred_sport=@preferred_sport,elo=@elo,position=@position WHERE id=@id').run({ ...req.body, id })
  if (!result.changes) return res.status(404).json({ error: 'Jugador no encontrado' })
  res.json(db.prepare('SELECT * FROM players WHERE id = ?').get(id))
})
app.delete('/api/players/:id', (req, res) => {
  const result = db.prepare('DELETE FROM players WHERE id = ?').run(req.params.id)
  if (!result.changes) return res.status(404).json({ error: 'Jugador no encontrado' })
  res.status(204).send()
})

app.get('/api/events', (_req, res) => {
  res.json(db.prepare(`
    SELECT e.*, (SELECT COUNT(*) FROM teams t WHERE t.event_id=e.id) AS team_count,
    (SELECT COUNT(*) FROM matches m WHERE m.event_id=e.id) AS match_count
    FROM events e ORDER BY e.created_at DESC
  `).all())
})
app.get('/api/events/:id', (req, res) => {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.id)
  if (!event) return res.status(404).json({ error: 'Evento no encontrado' })
  const teams = db.prepare(`
    SELECT t.*, json_group_array(json_object('id',p.id,'name',p.name,'nickname',p.nickname,'elo',p.elo))
    AS members FROM teams t LEFT JOIN team_members tm ON tm.team_id=t.id
    LEFT JOIN players p ON p.id=tm.player_id WHERE t.event_id=? GROUP BY t.id
  `).all(req.params.id)
  const matches = db.prepare(`
    SELECT m.*, h.name AS home_name, a.name AS away_name
    FROM matches m LEFT JOIN teams h ON h.id=m.home_team_id
    LEFT JOIN teams a ON a.id=m.away_team_id WHERE m.event_id=? ORDER BY m.id
  `).all(req.params.id)
  res.json({ event, teams, matches })
})
app.post('/api/events', validate(eventSchema), (req, res) => {
  const result = db.prepare('INSERT INTO events (name,sport,format,status) VALUES (@name,@sport,@format,@status)').run({ ...req.body, status: req.body.status ?? 'ACTIVO' })
  res.status(201).json(db.prepare('SELECT * FROM events WHERE id = ?').get(result.lastInsertRowid))
})
app.put('/api/events/:id', validate(eventSchema), (req, res) => {
  const id = Number(req.params.id)
  const result = db.prepare('UPDATE events SET name=@name,sport=@sport,format=@format,status=@status WHERE id=@id').run({ ...req.body, status: req.body.status ?? 'ACTIVO', id })
  if (!result.changes) return res.status(404).json({ error: 'Evento no encontrado' })
  res.json(db.prepare('SELECT * FROM events WHERE id = ?').get(id))
})
app.delete('/api/events/:id', (req, res) => {
  const result = db.prepare('DELETE FROM events WHERE id = ?').run(req.params.id)
  if (!result.changes) return res.status(404).json({ error: 'Evento no encontrado' })
  res.status(204).send()
})

app.get('/api/teams', (_req, res) => res.json(db.prepare(`
  SELECT t.*, e.name AS event_name, COUNT(tm.player_id) AS member_count
  FROM teams t LEFT JOIN events e ON e.id=t.event_id
  LEFT JOIN team_members tm ON tm.team_id=t.id GROUP BY t.id ORDER BY t.id DESC
`).all()))
app.post('/api/teams', validate(teamSchema), (req, res) => {
  const insertTeam = db.transaction(() => {
    const result = db.prepare('INSERT INTO teams (event_id,name,sport) VALUES (@event_id,@name,@sport)').run({
      event_id: req.body.event_id ?? null, name: req.body.name, sport: req.body.sport,
    })
    const id = Number(result.lastInsertRowid)
    const link = db.prepare('INSERT OR IGNORE INTO team_members (team_id,player_id) VALUES (?,?)')
    for (const playerId of req.body.player_ids ?? []) link.run(id, playerId)
    if (req.body.event_id) db.prepare('INSERT OR IGNORE INTO event_participants (event_id,team_id,player_id) VALUES (?, ?, NULL)').run(req.body.event_id, id)
    return id
  })
  res.status(201).json(db.prepare('SELECT * FROM teams WHERE id = ?').get(insertTeam()))
})
app.delete('/api/teams/:id', (req, res) => {
  const result = db.prepare('DELETE FROM teams WHERE id = ?').run(req.params.id)
  if (!result.changes) return res.status(404).json({ error: 'Equipo no encontrado' })
  res.status(204).send()
})

app.get('/api/matches', (_req, res) => res.json(db.prepare(`
  SELECT m.*, h.name AS home_name, a.name AS away_name, e.name AS event_name
  FROM matches m LEFT JOIN teams h ON h.id=m.home_team_id
  LEFT JOIN teams a ON a.id=m.away_team_id LEFT JOIN events e ON e.id=m.event_id
  ORDER BY m.id DESC
`).all()))
app.post('/api/matches', validate(matchSchema), (req, res) => {
  const result = db.prepare(`
    INSERT INTO matches (event_id,round_name,home_team_id,away_team_id,home_score,away_score,sport_score,status,mvp_player_id,played_at)
    VALUES (@event_id,@round_name,@home_team_id,@away_team_id,@home_score,@away_score,@sport_score,@status,@mvp_player_id,@played_at)
  `).run({
    event_id: req.body.event_id ?? null, round_name: req.body.round_name,
    home_team_id: req.body.home_team_id ?? null, away_team_id: req.body.away_team_id ?? null,
    home_score: req.body.home_score ?? 0, away_score: req.body.away_score ?? 0,
    sport_score: req.body.sport_score ?? null, status: req.body.status ?? 'PROGRAMADO',
    mvp_player_id: req.body.mvp_player_id ?? null, played_at: req.body.played_at ?? null,
  })
  res.status(201).json(db.prepare('SELECT * FROM matches WHERE id = ?').get(result.lastInsertRowid))
})
app.put('/api/matches/:id', validate(matchSchema), (req, res) => {
  const id = Number(req.params.id)
  const result = db.prepare(`
    UPDATE matches SET event_id=@event_id,round_name=@round_name,home_team_id=@home_team_id,
    away_team_id=@away_team_id,home_score=@home_score,away_score=@away_score,sport_score=@sport_score,
    status=@status,mvp_player_id=@mvp_player_id,played_at=@played_at WHERE id=@id
  `).run({
    ...req.body, event_id: req.body.event_id ?? null, home_team_id: req.body.home_team_id ?? null,
    away_team_id: req.body.away_team_id ?? null, home_score: req.body.home_score ?? 0,
    away_score: req.body.away_score ?? 0, sport_score: req.body.sport_score ?? null,
    status: req.body.status ?? 'PROGRAMADO', mvp_player_id: req.body.mvp_player_id ?? null,
    played_at: req.body.played_at ?? null, id,
  })
  if (!result.changes) return res.status(404).json({ error: 'Partido no encontrado' })
  res.json(db.prepare('SELECT * FROM matches WHERE id = ?').get(id))
})
app.delete('/api/matches/:id', (req, res) => {
  const result = db.prepare('DELETE FROM matches WHERE id = ?').run(req.params.id)
  if (!result.changes) return res.status(404).json({ error: 'Partido no encontrado' })
  res.status(204).send()
})

app.get('/api/match-stats', (_req, res) => res.json(db.prepare(`
  SELECT ms.*, p.name AS player_name, p.nickname FROM match_stats ms
  JOIN players p ON p.id=ms.player_id ORDER BY ms.match_id DESC
`).all()))
app.post('/api/match-stats', validate(statSchema), (req, res) => {
  const defaults = { goals: 0, assists: 0, yellow_cards: 0, red_cards: 0, points_won: 0, ...req.body }
  db.prepare(`
    INSERT INTO match_stats (match_id,player_id,goals,assists,yellow_cards,red_cards,points_won)
    VALUES (@match_id,@player_id,@goals,@assists,@yellow_cards,@red_cards,@points_won)
    ON CONFLICT(match_id,player_id) DO UPDATE SET goals=@goals,assists=@assists,
    yellow_cards=@yellow_cards,red_cards=@red_cards,points_won=@points_won
  `).run(defaults)
  res.status(201).json(db.prepare('SELECT * FROM match_stats WHERE match_id=? AND player_id=?').get(req.body.match_id, req.body.player_id))
})

app.get('/api/players/:id/profile', (req, res) => {
  const playerId = Number(req.params.id)
  const player = db.prepare('SELECT * FROM players WHERE id=?').get(playerId)
  if (!player) return res.status(404).json({ error: 'Jugador no encontrado' })

  const matches = db.prepare(`
    SELECT m.*, ht.id AS home_team_id, at.id AS away_team_id
    FROM matches m
    LEFT JOIN teams ht ON ht.id=m.home_team_id
    LEFT JOIN teams at ON at.id=m.away_team_id
    WHERE m.status='FINALIZADO'
      AND (EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id=m.home_team_id AND tm.player_id=?)
        OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id=m.away_team_id AND tm.player_id=?))
    ORDER BY m.played_at ASC, m.id ASC
  `).all(playerId, playerId) as Array<{
    id:number; round_name:string; played_at:string|null; home_team_id:number|null; away_team_id:number|null;
    home_score:number; away_score:number; sport_score:string|null; mvp_player_id:number|null
  }>

  const matchesWithContext = matches.map(match => {
    const side = db.prepare('SELECT team_id FROM team_members WHERE player_id=? AND team_id IN (?,?)')
      .get(playerId, match.home_team_id, match.away_team_id) as { team_id:number } | undefined
    const isHome = side?.team_id === match.home_team_id
    const teamId = isHome ? match.home_team_id : match.away_team_id
    const rivalTeamId = isHome ? match.away_team_id : match.home_team_id
    const ownScore = isHome ? match.home_score : match.away_score
    const rivalScore = isHome ? match.away_score : match.home_score
    const outcome = ownScore > rivalScore ? 'W' : ownScore < rivalScore ? 'L' : 'D'
    return { ...match, teamId, rivalTeamId, outcome }
  })

  const currentElo = (player as { elo:number }).elo
  const deltas = matchesWithContext.map(match => (
    match.mvp_player_id === playerId ? 5 : 0
  ))
  const baseDeltas = matchesWithContext.map(match => match.outcome === 'W' ? 3 : match.outcome === 'L' ? -2 : 1)
  const allDeltas = matchesWithContext.map((match, index) => baseDeltas[index] + deltas[index])
  let elo = currentElo - allDeltas.reduce((sum, delta) => sum + delta, 0)
  const history = matchesWithContext.map((match, index) => {
    elo = Math.max(1, Math.min(100, elo + allDeltas[index]))
    return {
      match: match.id,
      date: match.played_at ?? `Partido ${match.id}`,
      elo,
      outcome: match.outcome,
      round: match.round_name,
    }
  })

  const wins = matchesWithContext.filter(match => match.outcome === 'W').length
  const draws = matchesWithContext.filter(match => match.outcome === 'D').length
  const winRate = matchesWithContext.length ? Math.round((wins / matchesWithContext.length) * 100) : 0
  const recent = matchesWithContext.slice(-5).map(match => match.outcome)

  const partnerStats = new Map<number, { wins:number; matches:number; name:string }>()
  const rivalStats = new Map<number, { losses:number; matches:number; name:string }>()
  for (const match of matchesWithContext) {
    if (match.teamId) {
      const partners = db.prepare('SELECT p.id,p.name FROM team_members tm JOIN players p ON p.id=tm.player_id WHERE tm.team_id=? AND tm.player_id<>?')
        .all(match.teamId, playerId) as Array<{ id:number; name:string }>
      for (const partner of partners) {
        const entry = partnerStats.get(partner.id) ?? { wins:0, matches:0, name:partner.name }
        entry.matches++
        if (match.outcome === 'W') entry.wins++
        partnerStats.set(partner.id, entry)
      }
    }
    if (match.rivalTeamId) {
      const rivals = db.prepare('SELECT p.id,p.name FROM team_members tm JOIN players p ON p.id=tm.player_id WHERE tm.team_id=?')
        .all(match.rivalTeamId) as Array<{ id:number; name:string }>
      for (const rival of rivals) {
        const entry = rivalStats.get(rival.id) ?? { losses:0, matches:0, name:rival.name }
        entry.matches++
        if (match.outcome === 'L') entry.losses++
        rivalStats.set(rival.id, entry)
      }
    }
  }

  const partners = [...partnerStats.values()].filter(entry => entry.matches > 0)
    .sort((a,b) => (b.wins/b.matches)-(a.wins/a.matches) || b.matches-a.matches)
  const rivals = [...rivalStats.values()].filter(entry => entry.matches > 0)
    .sort((a,b) => (b.losses/b.matches)-(a.losses/a.matches) || b.losses-a.losses)

  res.json({
    player,
    summary: {
      played: matchesWithContext.length,
      wins,
      draws,
      losses: matchesWithContext.length - wins - draws,
      winRate,
      recent,
    },
    history,
    bestPartner: partners[0] ? { name:partners[0].name, rate:Math.round(partners[0].wins/partners[0].matches*100), matches:partners[0].matches } : null,
    nemesis: rivals[0] ? { name:rivals[0].name, rate:Math.round(rivals[0].losses/rivals[0].matches*100), matches:rivals[0].matches } : null,
  })
})

const generateFixturesSchema = z.object({
  event_id: z.number().int().positive(),
})

app.post('/api/events/:id/generate-fixtures', validate(generateFixturesSchema), (req, res) => {
  const eventId = Number(req.params.id)
  const event = db.prepare('SELECT * FROM events WHERE id=?').get(eventId) as { id: number; format: string } | undefined
  if (!event) return res.status(404).json({ error: 'Evento no encontrado' })
  const teams = db.prepare('SELECT id,name FROM teams WHERE event_id=? ORDER BY id').all(eventId) as Array<{ id: number; name: string }>
  if (teams.length < 2) return res.status(400).json({ error: 'Se necesitan al menos dos equipos' })

  const fixtureIds: number[] = []
  const insert = db.prepare(`
    INSERT INTO matches (event_id,round_name,home_team_id,away_team_id,status)
    VALUES (?,?,?,?,?)
  `)
  if (event.format === 'LIGA') {
    db.prepare('DELETE FROM matches WHERE event_id=?').run(eventId)
    const list = [...teams]
    if (list.length % 2) list.push({ id: -1, name: 'DESCANSO' })
    for (let round = 0; round < list.length - 1; round++) {
      for (let i = 0; i < list.length / 2; i++) {
        const home = list[i]
        const away = list[list.length - 1 - i]
        if (home.id !== -1 && away.id !== -1) {
          const result = insert.run(eventId, `Jornada ${round + 1}`, round % 2 ? away.id : home.id, round % 2 ? home.id : away.id, 'PROGRAMADO')
          fixtureIds.push(Number(result.lastInsertRowid))
        }
      }
      list.splice(1, 0, list.pop()!)
    }
  } else if (event.format === 'AMERICANO_PADEL') {
    db.prepare("DELETE FROM matches WHERE event_id=? AND status='PROGRAMADO'").run(eventId)
    for (let i = 0; i < teams.length - 1; i += 2) {
      if (teams[i + 1]) {
        const result = insert.run(eventId, `Ronda ${Math.floor(i / 2) + 1}`, teams[i].id, teams[i + 1].id, 'PROGRAMADO')
        fixtureIds.push(Number(result.lastInsertRowid))
      }
    }
  } else {
    db.prepare("DELETE FROM matches WHERE event_id=? AND status='PROGRAMADO'").run(eventId)
    for (let i = 0; i < teams.length; i += 2) {
      if (teams[i + 1]) {
        const roundName = teams.length <= 4 ? 'Semifinal' : 'Cuartos'
        const result = insert.run(eventId, roundName, teams[i].id, teams[i + 1].id, 'PROGRAMADO')
        fixtureIds.push(Number(result.lastInsertRowid))
      }
    }
  }
  res.json(db.prepare(`
    SELECT m.*, h.name AS home_name, a.name AS away_name
    FROM matches m LEFT JOIN teams h ON h.id=m.home_team_id
    LEFT JOIN teams a ON a.id=m.away_team_id WHERE m.id IN (${fixtureIds.map(() => '?').join(',')})
  `).all(...fixtureIds))
})

app.get('/api/events/:id/standings', (req, res) => {
  const eventId = Number(req.params.id)
  const event = db.prepare('SELECT sport FROM events WHERE id=?').get(eventId) as { sport: string } | undefined
  if (!event) return res.status(404).json({ error: 'Evento no encontrado' })
  const teams = db.prepare('SELECT id,name FROM teams WHERE event_id=?').all(eventId) as Array<{ id: number; name: string }>
  const table = teams.map(team => ({ team_id: team.id, name: team.name, pj: 0, pg: 0, pe: 0, pp: 0, gf: 0, gc: 0, dif: 0, puntos: 0 }))
  const matches = db.prepare("SELECT * FROM matches WHERE event_id=? AND status='FINALIZADO'").all(eventId) as Array<{
    home_team_id: number; away_team_id: number; home_score: number; away_score: number
  }>
  for (const match of matches) {
    const home = table.find(row => row.team_id === match.home_team_id)
    const away = table.find(row => row.team_id === match.away_team_id)
    if (!home || !away) continue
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
  table.sort((a, b) => b.puntos - a.puntos || b.dif - a.dif || b.gf - a.gf || a.name.localeCompare(b.name))
  res.json(table)
})

const matchResultSchema = z.object({
  home_score: z.number().int().min(0),
  away_score: z.number().int().min(0),
  sport_score: z.string().trim().max(200).optional().nullable(),
  mvp_player_id: z.number().int().positive().nullable().optional(),
  stats: z.array(z.object({
    player_id: z.number().int().positive(),
    goals: z.number().int().min(0).default(0),
    assists: z.number().int().min(0).default(0),
    yellow_cards: z.number().int().min(0).max(2).default(0),
    red_cards: z.number().int().min(0).max(1).default(0),
    points_won: z.number().int().min(0).default(0),
  })).default([]),
})

app.post('/api/matches/:id/result', validate(matchResultSchema), (req, res) => {
  const matchId = Number(req.params.id)
  const match = db.prepare('SELECT * FROM matches WHERE id=?').get(matchId) as {
    id: number; home_team_id: number | null; away_team_id: number | null
  } | undefined
  if (!match) return res.status(404).json({ error: 'Partido no encontrado' })

  const save = db.transaction(() => {
    db.prepare(`
      UPDATE matches SET home_score=@home_score,away_score=@away_score,sport_score=@sport_score,
      status='FINALIZADO',mvp_player_id=@mvp_player_id,played_at=datetime('now') WHERE id=@id
    `).run({ ...req.body, sport_score: req.body.sport_score ?? null, mvp_player_id: req.body.mvp_player_id ?? null, id: matchId })

    const upsert = db.prepare(`
      INSERT INTO match_stats (match_id,player_id,goals,assists,yellow_cards,red_cards,points_won)
      VALUES (@match_id,@player_id,@goals,@assists,@yellow_cards,@red_cards,@points_won)
      ON CONFLICT(match_id,player_id) DO UPDATE SET goals=@goals,assists=@assists,
      yellow_cards=@yellow_cards,red_cards=@red_cards,points_won=@points_won
    `)
    for (const stat of req.body.stats) {
      upsert.run({ match_id: matchId, ...stat })
    }

    const adjustElo = db.prepare('UPDATE players SET elo=MAX(1,MIN(100,elo+?)) WHERE id=?')
    const homePlayers = db.prepare(`
      SELECT tm.player_id FROM team_members tm WHERE tm.team_id=?
    `).all(match.home_team_id) as Array<{ player_id: number }>
    const awayPlayers = db.prepare(`
      SELECT tm.player_id FROM team_members tm WHERE tm.team_id=?
    `).all(match.away_team_id) as Array<{ player_id: number }>
    const homeDelta = req.body.home_score > req.body.away_score ? 3 : req.body.home_score < req.body.away_score ? -2 : 1
    const awayDelta = req.body.away_score > req.body.home_score ? 3 : req.body.away_score < req.body.home_score ? -2 : 1
    for (const player of homePlayers) adjustElo.run(homeDelta, player.player_id)
    for (const player of awayPlayers) adjustElo.run(awayDelta, player.player_id)
    if (req.body.mvp_player_id) adjustElo.run(5, req.body.mvp_player_id)
  })
  save()
  const matchEvent = db.prepare('SELECT event_id FROM matches WHERE id=?').get(matchId) as { event_id: number | null } | undefined
  if (matchEvent?.event_id) {
    const event = db.prepare('SELECT format FROM events WHERE id=?').get(matchEvent.event_id) as { format: string } | undefined
    if (event?.format === 'ELIMINATORIA') {
      const finishedMatch = db.prepare('SELECT * FROM matches WHERE id=?').get(matchId) as {
        round_name: string; home_team_id: number; away_team_id: number; home_score: number; away_score: number
      }
      const winner = finishedMatch.home_score > finishedMatch.away_score
        ? finishedMatch.home_team_id : finishedMatch.away_team_id
      const nextRound = finishedMatch.round_name === 'Cuartos' ? 'Semifinal' : finishedMatch.round_name === 'Semifinal' ? 'Final' : null
      if (nextRound) {
        const semis = db.prepare("SELECT * FROM matches WHERE event_id=? AND round_name=? AND status='PROGRAMADO' ORDER BY id")
          .all(matchEvent.event_id, nextRound) as Array<{ id: number; home_team_id: number | null; away_team_id: number | null }>
        let next = semis.find(row => row.home_team_id === null || row.away_team_id === null)
        if (finishedMatch.round_name === 'Cuartos') {
          if (!next) {
            db.prepare("INSERT INTO matches (event_id,round_name,home_team_id,away_team_id,status) VALUES (?,?,?,?,?)")
              .run(matchEvent.event_id, 'Semifinal', winner, null, 'PROGRAMADO')
          } else if (!next.home_team_id) {
            db.prepare('UPDATE matches SET home_team_id=? WHERE id=?').run(winner, next.id)
          } else if (!next.away_team_id) {
            db.prepare('UPDATE matches SET away_team_id=? WHERE id=?').run(winner, next.id)
          }
        } else if (finishedMatch.round_name === 'Semifinal') {
          const finals = db.prepare("SELECT id,home_team_id,away_team_id FROM matches WHERE event_id=? AND round_name='Final' ORDER BY id LIMIT 1")
            .get(matchEvent.event_id) as { id: number; home_team_id: number | null; away_team_id: number | null } | undefined
          if (!finals) {
            db.prepare("INSERT INTO matches (event_id,round_name,home_team_id,away_team_id,status) VALUES (?,?,?,?,?)")
              .run(matchEvent.event_id, 'Final', winner, null, 'PROGRAMADO')
          } else if (!finals.home_team_id) {
            db.prepare('UPDATE matches SET home_team_id=? WHERE id=?').run(winner, finals.id)
          } else if (!finals.away_team_id) {
            db.prepare('UPDATE matches SET away_team_id=? WHERE id=?').run(winner, finals.id)
          }
        } else if (next) {
          if (!next.home_team_id) db.prepare('UPDATE matches SET home_team_id=? WHERE id=?').run(winner, next.id)
          else if (!next.away_team_id) db.prepare('UPDATE matches SET away_team_id=? WHERE id=?').run(winner, next.id)
        }
      }
    }
  }
  res.json(db.prepare('SELECT * FROM matches WHERE id=?').get(matchId))
})

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err)
  res.status(500).json({ error: 'Error interno del servidor' })
})

const port = Number(process.env.PORT ?? 3001)
app.listen(port, () => console.log(`MatchDay API listening on http://localhost:${port}`))
