import express from 'express'
import cors from 'cors'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { db, initializeDatabase } from './db.js'
import { calculateStandings, generateAmericanRounds, generateRoundRobin, recordMatchResult } from './domain.js'

initializeDatabase()
export const app = express()
app.use(cors())
app.use(express.json({ limit: '50mb' }))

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

const backupId = z.number().int().positive()
const backupSchema = z.object({
  version: z.literal(1),
  exportedAt: z.string().datetime(),
  revision: z.string().optional(),
  data: z.object({
    players: z.array(z.object({
      id:backupId, name:z.string().min(2).max(80), nickname:z.string().max(40).nullable(),
      preferred_sport:sport, elo:z.number().int().min(1).max(100), position:z.string().max(40).nullable(),
      created_at:z.string().optional(),
    }).strict()).max(50000),
    events: z.array(z.object({
      id:backupId, name:z.string().min(2).max(100), sport, format:z.enum(['LIGA','ELIMINATORIA','AMERICANO_PADEL']),
      status:statusEvent, created_at:z.string().optional(),
    }).strict()).max(50000),
    teams: z.array(z.object({
      id:backupId, event_id:backupId.nullable(), name:z.string().min(2).max(100), sport,
      created_at:z.string().optional(),
    }).strict()).max(100000),
    team_members: z.array(z.object({ team_id:backupId, player_id:backupId }).strict()).max(200000),
    event_participants: z.array(z.object({
      event_id:backupId, team_id:backupId.nullable(), player_id:backupId.nullable(),
    }).strict().refine(row => (row.team_id === null) !== (row.player_id === null), 'Debe indicar equipo o jugador')).max(200000),
    matches: z.array(z.object({
      id:backupId, event_id:backupId.nullable(), round_name:z.string().min(1).max(80),
      home_team_id:backupId.nullable(), away_team_id:backupId.nullable(), home_score:z.number().int().min(0),
      away_score:z.number().int().min(0), sport_score:z.string().max(200).nullable(),
      status:statusMatch, mvp_player_id:backupId.nullable(), played_at:z.string().nullable(),
      created_at:z.string().optional(),
    }).strict()).max(200000),
    match_stats: z.array(z.object({
      id:backupId, match_id:backupId, player_id:backupId, goals:z.number().int().min(0),
      assists:z.number().int().min(0), yellow_cards:z.number().int().min(0).max(2),
      red_cards:z.number().int().min(0).max(1), points_won:z.number().int().min(0),
    }).strict()).max(500000),
    elo_history: z.array(z.object({
      id:backupId, player_id:backupId, match_id:backupId, elo_before:z.number().int().min(1).max(100),
      elo_after:z.number().int().min(1).max(100), delta:z.number().int(), created_at:z.string().optional(),
    }).strict()).max(500000),
    live_events: z.array(z.object({
      id:z.string().uuid(), match_id:backupId,
      kind:z.enum(['GOAL','ASSIST','YELLOW_CARD','RED_CARD','GAME','SET']),
      side:z.enum(['home','away']), player_id:backupId.nullable(),
      period:z.string().min(1).max(40), elapsed_seconds:z.number().int().min(0),
      created_at:z.string().datetime(),
    }).strict()).max(1000000).optional(),
    season_archives: z.array(z.object({
      id:z.string().uuid(), source_event_id:backupId,
      name:z.string().min(2).max(100), sport, format:z.enum(['LIGA','ELIMINATORIA','AMERICANO_PADEL']),
      started_at:z.string().datetime(), ended_at:z.string().datetime(),
      podium:z.array(z.object({
        rank:z.number().int().min(1).max(3), team_id:backupId, name:z.string().min(1).max(100),
        points:z.number().int().min(0), goal_difference:z.number().int(),
      }).strict()).max(3),
      next_event_id:backupId.nullable(),
    }).strict()).max(10000).optional(),
  }).strict(),
}).strict()

const backupTables = ['players','events','teams','team_members','event_participants','matches','match_stats','elo_history','live_events','season_archives'] as const
function readBackupData() {
  return Object.fromEntries(backupTables.map(table => [
    table, table === 'season_archives'
      ? (db.prepare('SELECT data FROM season_archives ORDER BY rowid').all() as Array<{data:string}>).map(row=>JSON.parse(row.data))
      : db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(),
  ]))
}

function getBackupRevision() {
  return createHash('sha256').update(JSON.stringify(readBackupData())).digest('hex')
}

app.get('/api/backup', (_req,res) => {
  const data = readBackupData()
  const revision = createHash('sha256').update(JSON.stringify(data)).digest('hex')
  res.json({ version:1, exportedAt:new Date().toISOString(), revision, data })
})

app.post('/api/backup/import', (req,res) => {
  const request = z.object({
    confirmation:z.literal('RESTAURAR'),
    backup:backupSchema,
    expectedRevision:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  }).safeParse(req.body)
  if (!request.success) {
    return res.status(400).json({ error:'Copia inválida o confirmación incorrecta', issues:request.error.issues })
  }
  const { data } = request.data.backup
  const restore = db.transaction(() => {
    if (request.data.expectedRevision && getBackupRevision() !== request.data.expectedRevision) {
      throw new Error('BACKUP_REVISION_CONFLICT')
    }
    db.exec('DELETE FROM season_archives; DELETE FROM live_events; DELETE FROM elo_history; DELETE FROM match_stats; DELETE FROM matches; DELETE FROM event_participants; DELETE FROM team_members; DELETE FROM teams; DELETE FROM events; DELETE FROM players')
    const insertMany = (sql:string, rows:Array<Record<string,unknown>>) => {
      const statement = db.prepare(sql)
      for (const row of rows) statement.run(row)
    }
    insertMany('INSERT INTO players (id,name,nickname,preferred_sport,elo,position,created_at) VALUES (@id,@name,@nickname,@preferred_sport,@elo,@position,COALESCE(@created_at,datetime(\'now\')))', data.players)
    insertMany('INSERT INTO events (id,name,sport,format,status,created_at) VALUES (@id,@name,@sport,@format,@status,COALESCE(@created_at,datetime(\'now\')))', data.events)
    insertMany('INSERT INTO teams (id,event_id,name,sport,created_at) VALUES (@id,@event_id,@name,@sport,COALESCE(@created_at,datetime(\'now\')))', data.teams)
    insertMany('INSERT INTO team_members (team_id,player_id) VALUES (@team_id,@player_id)', data.team_members)
    insertMany('INSERT INTO event_participants (event_id,team_id,player_id) VALUES (@event_id,@team_id,@player_id)', data.event_participants)
    insertMany(`INSERT INTO matches (id,event_id,round_name,home_team_id,away_team_id,home_score,away_score,sport_score,status,mvp_player_id,played_at,created_at)
      VALUES (@id,@event_id,@round_name,@home_team_id,@away_team_id,@home_score,@away_score,@sport_score,@status,@mvp_player_id,@played_at,COALESCE(@created_at,datetime('now')))`, data.matches)
    insertMany('INSERT INTO match_stats (id,match_id,player_id,goals,assists,yellow_cards,red_cards,points_won) VALUES (@id,@match_id,@player_id,@goals,@assists,@yellow_cards,@red_cards,@points_won)', data.match_stats)
    insertMany(`INSERT INTO elo_history (id,player_id,match_id,elo_before,elo_after,delta,created_at)
      VALUES (@id,@player_id,@match_id,@elo_before,@elo_after,@delta,COALESCE(@created_at,datetime('now')))`, data.elo_history)
    insertMany(`INSERT INTO live_events (id,match_id,kind,side,player_id,period,elapsed_seconds,created_at)
      VALUES (@id,@match_id,@kind,@side,@player_id,@period,@elapsed_seconds,@created_at)`, data.live_events ?? [])
    const insertSeason = db.prepare('INSERT INTO season_archives (id,data) VALUES (?,?)')
    for (const season of data.season_archives ?? []) insertSeason.run(season.id,JSON.stringify(season))
  })
  try {
    restore()
  } catch (error) {
    if (error instanceof Error && error.message === 'BACKUP_REVISION_CONFLICT') {
      return res.status(409).json({ error:'El servidor cambió durante la sincronización. Vuelve a sincronizar para comparar los cambios.' })
    }
    console.error('Database backup import failed:',error)
    return res.status(400).json({ error:'La copia contiene relaciones o identificadores incompatibles; no se modificaron los datos' })
  }
  res.json({ ok:true, counts:Object.fromEntries(backupTables.map(table=>[
    table,table==='live_events'?(data.live_events?.length??0)
      :table==='season_archives'?(data.season_archives?.length??0):data[table].length,
  ])) })
})

app.get('/api/dashboard', (_req, res) => {
  const players = (db.prepare('SELECT COUNT(*) AS count FROM players').get() as { count: number }).count
  const events = (db.prepare('SELECT COUNT(*) AS count FROM events').get() as { count: number }).count
  const matches = (db.prepare('SELECT COUNT(*) AS count FROM matches').get() as { count: number }).count
  const finished = (db.prepare("SELECT COUNT(*) AS count FROM matches WHERE status = 'FINALIZADO'").get() as { count: number }).count
  const recentEvents = db.prepare(`
    SELECT e.*, (SELECT COUNT(*) FROM teams t WHERE t.event_id = e.id AND t.name NOT LIKE 'AUTO_AMERICANO_%') AS team_count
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
    SELECT e.*, (SELECT COUNT(*) FROM teams t WHERE t.event_id=e.id AND t.name NOT LIKE 'AUTO_AMERICANO_%') AS team_count,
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
    LEFT JOIN players p ON p.id=tm.player_id WHERE t.event_id=? AND t.name NOT LIKE 'AUTO_AMERICANO_%' GROUP BY t.id
  `).all(req.params.id)
  const matches = db.prepare(`
    SELECT m.*, CASE WHEN h.name LIKE 'AUTO_AMERICANO_%' THEN substr(h.name,instr(h.name,' · ')+3) ELSE h.name END AS home_name,
    CASE WHEN a.name LIKE 'AUTO_AMERICANO_%' THEN substr(a.name,instr(a.name,' · ')+3) ELSE a.name END AS away_name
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
  LEFT JOIN team_members tm ON tm.team_id=t.id WHERE t.name NOT LIKE 'AUTO_AMERICANO_%'
  GROUP BY t.id ORDER BY t.id DESC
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

app.get('/api/matches', (_req, res) => {
  const rows = db.prepare(`
    SELECT m.*, CASE WHEN h.name LIKE 'AUTO_AMERICANO_%' THEN substr(h.name,instr(h.name,' · ')+3) ELSE h.name END AS home_name,
    CASE WHEN a.name LIKE 'AUTO_AMERICANO_%' THEN substr(a.name,instr(a.name,' · ')+3) ELSE a.name END AS away_name,
    e.name AS event_name, e.sport AS sport
    FROM matches m LEFT JOIN teams h ON h.id=m.home_team_id
    LEFT JOIN teams a ON a.id=m.away_team_id LEFT JOIN events e ON e.id=m.event_id
    ORDER BY m.id DESC
  `).all() as Array<{ home_team_id:number|null; away_team_id:number|null }>
  const memberships = db.prepare('SELECT team_id,player_id FROM team_members')
    .all() as Array<{ team_id:number; player_id:number }>
  const playersByTeam = new Map<number,number[]>()
  for (const membership of memberships) {
    const players = playersByTeam.get(membership.team_id) ?? []
    players.push(membership.player_id)
    playersByTeam.set(membership.team_id,players)
  }
  res.json(rows.map(match => ({
    ...match,
    home_player_ids:playersByTeam.get(match.home_team_id ?? -1) ?? [],
    away_player_ids:playersByTeam.get(match.away_team_id ?? -1) ?? [],
  })))
})
app.post('/api/matches', validate(matchSchema), (req, res) => {
  if (req.body.status === 'FINALIZADO') {
    return res.status(400).json({ error:'Registra los marcadores finalizados mediante /api/matches/:id/result' })
  }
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
  const current = db.prepare('SELECT status FROM matches WHERE id=?').get(id) as { status:string } | undefined
  if (!current) return res.status(404).json({ error:'Partido no encontrado' })
  if (current.status === 'FINALIZADO') return res.status(409).json({ error:'Un resultado finalizado no se puede editar' })
  if (req.body.status === 'FINALIZADO') {
    return res.status(400).json({ error:'Registra los marcadores finalizados mediante /api/matches/:id/result' })
  }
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
    const snapshot = db.prepare('SELECT elo_after FROM elo_history WHERE player_id=? AND match_id=?')
      .get(playerId, match.id) as { elo_after:number } | undefined
    return {
      match: match.id,
      date: match.played_at ?? `Partido ${match.id}`,
      elo: snapshot?.elo_after ?? elo,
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
    if (db.prepare('SELECT 1 FROM matches WHERE event_id=? LIMIT 1').get(eventId)) {
      return res.status(409).json({ error: 'La competición ya tiene partidos; no se puede regenerar el calendario' })
    }
    const fixtures = generateRoundRobin(teams.map(team => team.id))
    for (const fixture of fixtures) {
      const result = insert.run(eventId, `Jornada ${fixture.round}`, fixture.home, fixture.away, 'PROGRAMADO')
      fixtureIds.push(Number(result.lastInsertRowid))
    }
  } else if (event.format === 'AMERICANO_PADEL') {
    const playerIds = (db.prepare(`
      SELECT DISTINCT tm.player_id FROM team_members tm JOIN teams t ON t.id=tm.team_id
      WHERE t.event_id=? ORDER BY tm.player_id
    `).all(eventId) as Array<{ player_id:number }>).map(row => row.player_id)
    let rounds
    try { rounds = generateAmericanRounds(playerIds) }
    catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Convocatoria americana inválida' }) }

    const createSchedule = db.transaction(() => {
      db.prepare("DELETE FROM matches WHERE event_id=? AND status='PROGRAMADO'").run(eventId)
      db.prepare(`DELETE FROM teams WHERE event_id=? AND name LIKE 'AUTO_AMERICANO_%'
        AND NOT EXISTS (SELECT 1 FROM matches m WHERE m.home_team_id=teams.id OR m.away_team_id=teams.id)`).run(eventId)
      for (const round of rounds) {
        for (const game of round.matches) {
          const names = [game.home, game.away].map(pair => pair.map(id =>
            (db.prepare('SELECT name FROM players WHERE id=?').get(id) as { name:string }).name,
          ).join(' + '))
          const homeId = Number(db.prepare('INSERT INTO teams (event_id,name,sport) VALUES (?,?,?)')
            .run(eventId, `AUTO_AMERICANO_${round.round}_H · ${names[0]}`, 'PADEL').lastInsertRowid)
          const awayId = Number(db.prepare('INSERT INTO teams (event_id,name,sport) VALUES (?,?,?)')
            .run(eventId, `AUTO_AMERICANO_${round.round}_A · ${names[1]}`, 'PADEL').lastInsertRowid)
          for (const playerId of game.home) db.prepare('INSERT INTO team_members (team_id,player_id) VALUES (?,?)').run(homeId, playerId)
          for (const playerId of game.away) db.prepare('INSERT INTO team_members (team_id,player_id) VALUES (?,?)').run(awayId, playerId)
          const result = insert.run(eventId, `Ronda ${round.round} · Pista ${game.court}`, homeId, awayId, 'PROGRAMADO')
          fixtureIds.push(Number(result.lastInsertRowid))
        }
      }
    })
    createSchedule()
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
    SELECT m.*, CASE WHEN h.name LIKE 'AUTO_AMERICANO_%' THEN substr(h.name,instr(h.name,' · ')+3) ELSE h.name END AS home_name,
    CASE WHEN a.name LIKE 'AUTO_AMERICANO_%' THEN substr(a.name,instr(a.name,' · ')+3) ELSE a.name END AS away_name
    FROM matches m LEFT JOIN teams h ON h.id=m.home_team_id
    LEFT JOIN teams a ON a.id=m.away_team_id WHERE m.id IN (${fixtureIds.map(() => '?').join(',')})
  `).all(...fixtureIds))
})

app.get('/api/events/:id/standings', (req, res) => {
  const eventId = Number(req.params.id)
  const event = db.prepare('SELECT sport FROM events WHERE id=?').get(eventId) as { sport: string } | undefined
  if (!event) return res.status(404).json({ error: 'Evento no encontrado' })
  const teams = db.prepare('SELECT id,name FROM teams WHERE event_id=?').all(eventId) as Array<{ id: number; name: string }>
  const matches = db.prepare("SELECT * FROM matches WHERE event_id=? AND status='FINALIZADO'").all(eventId)
  res.json(calculateStandings(teams, matches as Parameters<typeof calculateStandings>[1]))
})

app.get('/api/events/:id/individual-standings', (req,res) => {
  const eventId = Number(req.params.id)
  const event = db.prepare('SELECT format FROM events WHERE id=?').get(eventId) as { format:string } | undefined
  if (!event) return res.status(404).json({ error:'Evento no encontrado' })
  if (event.format !== 'AMERICANO_PADEL') return res.status(400).json({ error:'La clasificación individual solo aplica al americano de pádel' })
  const standings = db.prepare(`
    SELECT p.id AS player_id,p.name,
      COALESCE((SELECT SUM(ms.points_won) FROM match_stats ms
        JOIN matches m ON m.id=ms.match_id
        WHERE ms.player_id=p.id AND m.event_id=? AND m.status='FINALIZADO'),0) AS points,
      (SELECT COUNT(DISTINCT m.id) FROM matches m
        WHERE m.event_id=? AND m.status='FINALIZADO' AND (
          EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id=m.home_team_id AND tm.player_id=p.id)
          OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id=m.away_team_id AND tm.player_id=p.id)
        )) AS played
    FROM players p WHERE EXISTS (
      SELECT 1 FROM team_members tm JOIN teams t ON t.id=tm.team_id
      WHERE t.event_id=? AND t.name NOT LIKE 'AUTO_AMERICANO_%' AND tm.player_id=p.id
    )
    ORDER BY points DESC,played DESC,p.name ASC
  `).all(eventId,eventId,eventId)
  res.json(standings)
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
  let saved: unknown
  try { saved = recordMatchResult(db, matchId, req.body) }
  catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo registrar el resultado'
    const status = message === 'Partido no encontrado' ? 404
      : message === 'El resultado ya fue registrado' ? 409 : 400
    return res.status(status).json({ error:message })
  }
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
  res.json(saved)
})

app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err)
  res.status(500).json({ error: 'Error interno del servidor' })
})

if (process.env.NODE_ENV !== 'test') {
  const port = Number(process.env.PORT ?? 3001)
  app.listen(port, () => console.log(`MatchDay API listening on http://localhost:${port}`))
}
