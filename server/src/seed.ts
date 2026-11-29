import { db, initializeDatabase } from './db.js'

initializeDatabase()

const seedTransaction = db.transaction(() => {
  db.exec('DELETE FROM match_stats; DELETE FROM matches; DELETE FROM event_participants; DELETE FROM team_members; DELETE FROM teams; DELETE FROM events; DELETE FROM players')

  const players = [
    ['Álex Martín','Alex', 'PADEL',88,'Revés'], ['Nerea López','Neri','PADEL',82,'Drive'],
    ['Carlos Ruiz','Carlitos','PADEL',79,'Revés'], ['Marta Vidal','MV','PADEL',85,'Drive'],
    ['Hugo Sánchez','El Muralla','FUTBOL7',91,'Portero'], ['Lucía Torres','Lu','FUTBOL7',84,'Delantero'],
    ['Javier Gil','Javi','FUTBOL7',76,'Medio'], ['Sofía Ramos','Sofi','FUTBOL7',81,'Defensa'],
    ['Diego Navarro','El Cohete','FUTBOL7',89,'Delantero'], ['Paula Castro','Pau','PADEL',73,'Revés'],
    ['Marcos León','Mark','PADEL',77,'Drive'], ['Irene Molina','Irene','FUTBOL7',80,'Medio'],
    ['Rubén Vega','Rube','FUTBOL7',86,'Defensa'], ['Clara Ortiz','Clau','PADEL',83,'Drive'],
    ['Pablo Serrano','Pablo','FUTBOL7',75,'Portero'], ['Andrea Peña','Andy','PADEL',78,'Revés'],
  ] as const

  const insertPlayer = db.prepare('INSERT INTO players (name,nickname,preferred_sport,elo,position) VALUES (?,?,?,?,?)')
  const playerIds = players.map((p) => Number(insertPlayer.run(...p).lastInsertRowid))

  const eventResult = db.prepare(`
    INSERT INTO events (name,sport,format,status) VALUES ('Liga de Viernes', 'PADEL','LIGA','ACTIVO')
  `).run()
  const eventId = Number(eventResult.lastInsertRowid)

  const teamNames = ['Los Hurricanes', 'Smash Brothers', 'Redes Negras', 'Punto de Oro']
  const teamIds = teamNames.map((name, index) => {
    const teamId = Number(db.prepare('INSERT INTO teams (event_id,name,sport) VALUES (?,?,?)').run(eventId, name, 'PADEL').lastInsertRowid)
    const members = [playerIds[index * 2], playerIds[index * 2 + 1]]
    for (const playerId of members) {
      db.prepare('INSERT INTO team_members (team_id,player_id) VALUES (?,?)').run(teamId, playerId)
    }
    db.prepare('INSERT INTO event_participants (event_id,team_id,player_id) VALUES (?, ?, NULL)').run(eventId, teamId)
    return teamId
  })

  const fixtures = [
    [teamIds[0], teamIds[1], 6, 4, '6-3, 6-4', 'FINALIZADO', 0],
    [teamIds[2], teamIds[3], 3, 6, '4-6, 5-7', 'FINALIZADO', 1],
    [teamIds[0], teamIds[2], 0, 0, null, 'PROGRAMADO', 2],
  ] as const
  const insertMatch = db.prepare(`
    INSERT INTO matches (event_id,round_name,home_team_id,away_team_id,home_score,away_score,sport_score,status,mvp_player_id)
    VALUES (?,?,?,?,?,?,?,?,?)
  `)
  const matchIds = fixtures.map((f, i) => Number(insertMatch.run(
    eventId, `Jornada ${i + 1}`, f[0], f[1], f[2], f[3], f[4], f[5],
    f[5] === 'FINALIZADO' ? playerIds[f[6]] : null,
  ).lastInsertRowid))

  const insertStat = db.prepare(`
    INSERT INTO match_stats (match_id,player_id,goals,assists,yellow_cards,red_cards,points_won)
    VALUES (?,?,?,?,?,?,?)
  `)
  insertStat.run(matchIds[0], playerIds[0], 0, 0, 0, 0, 14)
  insertStat.run(matchIds[0], playerIds[1], 0, 0, 0, 0, 12)
  insertStat.run(matchIds[1], playerIds[6], 0, 0, 0, 0, 10)
})

seedTransaction()
console.log('Seed completado: 16 jugadores y el torneo "Liga de Viernes".')
