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

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err)
  res.status(500).json({ error: 'Error interno del servidor' })
})

const port = Number(process.env.PORT ?? 3001)
app.listen(port, () => console.log(`MatchDay API listening on http://localhost:${port}`))
