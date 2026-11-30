import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { app } from '../src/index.js'
import { db } from '../src/db.js'

function clearDatabase() {
  db.exec('DELETE FROM season_archives; DELETE FROM live_events; DELETE FROM elo_history; DELETE FROM match_stats; DELETE FROM matches; DELETE FROM event_participants; DELETE FROM team_members; DELETE FROM teams; DELETE FROM events; DELETE FROM players')
}

describe('REST integration', () => {
  beforeEach(clearDatabase)

  it('exports complete JSON state and atomically restores a valid snapshot', async () => {
    db.exec(`
      INSERT INTO players (id,name,preferred_sport,elo) VALUES (1,'Original','PADEL',50),(2,'Partner','PADEL',48);
      INSERT INTO events (id,name,sport,format) VALUES (1,'League','PADEL','LIGA');
      INSERT INTO teams (id,event_id,name,sport) VALUES (1,1,'Pair A','PADEL'),(2,1,'Pair B','PADEL');
      INSERT INTO team_members (team_id,player_id) VALUES (1,1),(1,2);
      INSERT INTO event_participants (event_id,team_id,player_id) VALUES (1,1,NULL),(1,2,NULL);
      INSERT INTO matches (id,event_id,round_name,home_team_id,away_team_id,home_score,away_score,status,mvp_player_id)
      VALUES (1,1,'Final',1,2,2,1,'FINALIZADO',1);
      INSERT INTO match_stats (id,match_id,player_id,goals,assists,yellow_cards,red_cards,points_won)
      VALUES (1,1,1,1,1,0,0,0);
      INSERT INTO elo_history (id,player_id,match_id,elo_before,elo_after,delta)
      VALUES (1,1,1,50,58,8);
      INSERT INTO live_events (id,match_id,kind,side,player_id,period,elapsed_seconds,created_at)
      VALUES ('00000000-0000-4000-8000-000000000001',1,'GOAL','home',1,'1.ª parte',123,'2026-01-01T10:00:00.000Z');
      INSERT INTO season_archives (id,data) VALUES (
        '00000000-0000-4000-8000-000000000002',
        '{"id":"00000000-0000-4000-8000-000000000002","source_event_id":1,"name":"League 2026","sport":"PADEL","format":"LIGA","started_at":"2026-01-01T00:00:00.000Z","ended_at":"2026-06-01T00:00:00.000Z","podium":[{"rank":1,"team_id":1,"name":"Pair A","points":3,"goal_difference":1}],"next_event_id":null}'
      );
    `)
    const backupResponse = await request(app).get('/api/backup').expect(200)
    for (const table of ['players','events','teams','team_members','event_participants','matches','match_stats','elo_history']) {
      expect(backupResponse.body.data[table]).toHaveLength(table === 'players'||table === 'teams'||table === 'team_members'||table === 'event_participants'?2:1)
    }

    const snapshot = structuredClone(backupResponse.body)
    snapshot.data.players[0].name = 'Restored'
    db.prepare("INSERT INTO players (id,name,preferred_sport,elo) VALUES (3,'Temporary','PADEL',40)").run()
    await request(app).post('/api/backup/import').send({ confirmation:'RESTAURAR', backup:snapshot }).expect(200)
    expect(db.prepare('SELECT name FROM players WHERE id=1').get()).toEqual({ name:'Restored' })
    expect(db.prepare('SELECT name FROM players WHERE id=3').get()).toBeUndefined()
    expect(db.prepare('SELECT COUNT(*) AS count FROM elo_history').get()).toEqual({count:1})
    expect(db.prepare('SELECT COUNT(*) AS count FROM live_events').get()).toEqual({count:1})
    expect(backupResponse.body.data.season_archives[0].name).toBe('League 2026')
    expect(db.prepare('SELECT COUNT(*) AS count FROM season_archives').get()).toEqual({count:1})
  })

  it('rejects malformed or unconfirmed restore requests without deleting current data', async () => {
    db.prepare("INSERT INTO players (id,name,preferred_sport,elo) VALUES (1,'Keep me','PADEL',50)").run()
    const response = await request(app).post('/api/backup/import').send({
      confirmation:'NO', backup:{ version:1, exportedAt:new Date().toISOString(), data:{} },
    }).expect(400)
    expect(response.body.error).toContain('Copia inválida')
    expect(db.prepare('SELECT name FROM players WHERE id=1').get()).toEqual({ name:'Keep me' })
  })

  it('rejects a sync snapshot when the server changed after it was read', async () => {
    const snapshot = (await request(app).get('/api/backup').expect(200)).body
    expect(snapshot.revision).toMatch(/^[a-f0-9]{64}$/)
    db.prepare("INSERT INTO players (id,name,preferred_sport,elo) VALUES (1,'Concurrent change','PADEL',50)").run()

    await request(app).post('/api/backup/import').send({
      confirmation:'RESTAURAR',
      expectedRevision:snapshot.revision,
      backup:snapshot,
    }).expect(409)
    expect(db.prepare('SELECT name FROM players WHERE id=1').get()).toEqual({ name:'Concurrent change' })
  })

  it('returns 400 and rolls back when valid-shaped data violates foreign keys', async () => {
    db.prepare("INSERT INTO players (id,name,preferred_sport,elo) VALUES (1,'Keep me','PADEL',50)").run()
    const backup = {
      version:1,
      exportedAt:new Date().toISOString(),
      data:{
        players:[{id:2,name:'Would be temporary',nickname:null,preferred_sport:'PADEL',elo:40,position:null,created_at:'2026-01-01'}],
        events:[], teams:[], team_members:[{ team_id:99, player_id:99 }],
        event_participants:[], matches:[], match_stats:[], elo_history:[],
      },
    }
    await request(app).post('/api/backup/import').send({ confirmation:'RESTAURAR', backup }).expect(400)
    expect(db.prepare('SELECT name FROM players WHERE id=1').get()).toEqual({ name:'Keep me' })
    expect(db.prepare('SELECT name FROM players WHERE id=2').get()).toBeUndefined()
  })

  it('creates a single round-robin calendar and refuses to replace it', async () => {
    db.exec(`
      INSERT INTO events (id,name,sport,format) VALUES (1,'League','PADEL','LIGA');
      INSERT INTO teams (id,event_id,name,sport) VALUES
        (1,1,'Alpha','PADEL'),(2,1,'Bravo','PADEL'),(3,1,'Charlie','PADEL'),(4,1,'Delta','PADEL');
    `)
    const response = await request(app).post('/api/events/1/generate-fixtures').send({event_id:1}).expect(200)
    expect(response.body).toHaveLength(6)
    await request(app).post('/api/events/1/generate-fixtures').send({event_id:1}).expect(409)
    expect(db.prepare('SELECT COUNT(*) AS count FROM matches WHERE event_id=1').get()).toEqual({count:6})
  })

  it('generates rotating americano courts for every player in a round', async () => {
    db.exec(`
      INSERT INTO players (id,name,preferred_sport,elo) VALUES
        (1,'P1','PADEL',50),(2,'P2','PADEL',50),(3,'P3','PADEL',50),(4,'P4','PADEL',50),
        (5,'P5','PADEL',50),(6,'P6','PADEL',50),(7,'P7','PADEL',50),(8,'P8','PADEL',50);
      INSERT INTO events (id,name,sport,format) VALUES (1,'Americano','PADEL','AMERICANO_PADEL');
      INSERT INTO teams (id,event_id,name,sport) VALUES (1,1,'Grupo 1','PADEL'),(2,1,'Grupo 2','PADEL');
      INSERT INTO team_members (team_id,player_id) VALUES
        (1,1),(1,2),(1,3),(1,4),(2,5),(2,6),(2,7),(2,8);
    `)
    const response = await request(app).post('/api/events/1/generate-fixtures').send({event_id:1}).expect(200)
    expect(response.body).toHaveLength(14)
    const allPairs:string[]=[]
    for (const match of response.body) {
      const home=db.prepare('SELECT player_id FROM team_members WHERE team_id=?').all(match.home_team_id) as Array<{player_id:number}>
      const away=db.prepare('SELECT player_id FROM team_members WHERE team_id=?').all(match.away_team_id) as Array<{player_id:number}>
      expect(home).toHaveLength(2); expect(away).toHaveLength(2)
      allPairs.push([...home.map(row=>row.player_id)].sort((a,b)=>a-b).join(':'))
      allPairs.push([...away.map(row=>row.player_id)].sort((a,b)=>a-b).join(':'))
    }
    expect(new Set(allPairs).size).toBe(allPairs.length)

    const first=response.body[0]
    const participants=[
      ...(db.prepare('SELECT player_id FROM team_members WHERE team_id=?').all(first.home_team_id) as Array<{player_id:number}>),
      ...(db.prepare('SELECT player_id FROM team_members WHERE team_id=?').all(first.away_team_id) as Array<{player_id:number}>),
    ]
    await request(app).post(`/api/matches/${first.id}/result`).send({
      home_score:8,away_score:7,stats:participants.map((player,index)=>({
        player_id:player.player_id,goals:0,assists:0,yellow_cards:0,red_cards:0,points_won:participants.length-index,
      })),
    }).expect(200)
    const ranking=await request(app).get('/api/events/1/individual-standings').expect(200)
    expect(ranking.body).toHaveLength(8)
    expect(ranking.body[0].points).toBe(4)
  })

  it('records an acta, updates ELO and rejects double application', async () => {
    db.exec(`
      INSERT INTO players (id,name,preferred_sport,elo) VALUES (1,'Local','FUTBOL7',50),(2,'Visitante','FUTBOL7',50);
      INSERT INTO events (id,name,sport,format) VALUES (1,'Liga','FUTBOL7','LIGA');
      INSERT INTO teams (id,event_id,name,sport) VALUES (1,1,'Local','FUTBOL7'),(2,1,'Visitante','FUTBOL7');
      INSERT INTO team_members (team_id,player_id) VALUES (1,1),(2,2);
      INSERT INTO matches (id,event_id,round_name,home_team_id,away_team_id,status)
      VALUES (1,1,'Jornada 1',1,2,'PROGRAMADO');
    `)
    await request(app).post('/api/matches/1/result').send({
      home_score:2, away_score:0, mvp_player_id:1, stats:[],
    }).expect(200)
    expect(db.prepare('SELECT elo FROM players WHERE id=1').get()).toEqual({ elo:58 })
    await request(app).post('/api/matches/1/result').send({
      home_score:0, away_score:2, stats:[],
    }).expect(409)
    await request(app).put('/api/matches/1').send({
      round_name:'Jornada 1',home_team_id:1,away_team_id:2,status:'PROGRAMADO',
    }).expect(409)
    expect(db.prepare('SELECT elo FROM players WHERE id=1').get()).toEqual({ elo:58 })
  })

  it('includes team player ids in match history for player filters', async () => {
    db.exec(`
      INSERT INTO players (id,name,preferred_sport,elo) VALUES (1,'Local','FUTBOL7',50),(2,'Visitante','FUTBOL7',50);
      INSERT INTO teams (id,name,sport) VALUES (1,'Local','FUTBOL7'),(2,'Visitante','FUTBOL7');
      INSERT INTO team_members (team_id,player_id) VALUES (1,1),(2,2);
      INSERT INTO matches (id,round_name,home_team_id,away_team_id,status)
      VALUES (1,'Amistoso',1,2,'PROGRAMADO');
    `)
    const response = await request(app).get('/api/matches').expect(200)
    expect(response.body[0]).toMatchObject({ home_player_ids:[1], away_player_ids:[2] })
  })

  it('rejects MVP and player statistics for non-participants without changing the match', async () => {
    db.exec(`
      INSERT INTO players (id,name,preferred_sport,elo) VALUES (1,'Local','FUTBOL7',50),(2,'Visitante','FUTBOL7',50),(3,'Extra','FUTBOL7',50);
      INSERT INTO teams (id,name,sport) VALUES (1,'Local','FUTBOL7'),(2,'Visitante','FUTBOL7');
      INSERT INTO team_members (team_id,player_id) VALUES (1,1),(2,2);
      INSERT INTO matches (id,round_name,home_team_id,away_team_id,status)
      VALUES (1,'Amistoso',1,2,'PROGRAMADO');
    `)
    await request(app).post('/api/matches/1/result').send({
      home_score:1, away_score:0, mvp_player_id:3,
      stats:[{player_id:3,goals:1,assists:0,yellow_cards:0,red_cards:0,points_won:0}],
    }).expect(400)
    expect(db.prepare("SELECT status FROM matches WHERE id=1").get()).toEqual({status:'PROGRAMADO'})
    expect(db.prepare('SELECT elo FROM players WHERE id=1').get()).toEqual({elo:50})
    expect(db.prepare('SELECT COUNT(*) AS count FROM match_stats').get()).toEqual({count:0})
  })

  it('returns an empty but valid profile for a player without match history', async () => {
    db.prepare("INSERT INTO players (id,name,preferred_sport,elo) VALUES (1,'Rookie','PADEL',45)").run()
    const response = await request(app).get('/api/players/1/profile').expect(200)
    expect(response.body.summary).toEqual({played:0,wins:0,draws:0,losses:0,winRate:0,recent:[]})
    expect(response.body.history).toEqual([])
    expect(response.body.bestPartner).toBeNull()
    expect(response.body.nemesis).toBeNull()
  })

})
