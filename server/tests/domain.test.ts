import Database from 'better-sqlite3'
import { afterEach, describe, expect, it } from 'vitest'
import { initializeDatabase } from '../src/db.js'
import {
  calculateEloDeltas,
  calculateStandings,
  generateAmericanRounds,
  generateRoundRobin,
  recordMatchResult,
} from '../src/domain.js'

const databases: Database.Database[] = []
function testDatabase() {
  const database = new Database(':memory:')
  database.pragma('foreign_keys = ON')
  initializeDatabase(database)
  databases.push(database)
  return database
}
afterEach(() => {
  for (const database of databases.splice(0)) database.close()
})

describe('round-robin calendar', () => {
  it('generates every unique fixture once for an even roster', () => {
    const fixtures = generateRoundRobin([1, 2, 3, 4])
    const pairs = fixtures.map(({ home, away }) => [home, away].sort((a,b)=>a-b).join(':'))

    expect(fixtures).toHaveLength(6)
    expect(new Set(pairs).size).toBe(6)
    expect(new Set(fixtures.map(match=>match.round))).toEqual(new Set([1, 2, 3]))
  })

  it('assigns each team exactly one bye for an odd roster', () => {
    const fixtures = generateRoundRobin([1, 2, 3, 4, 5])
    const matchesByRound = new Map<number, number>()
    for (const fixture of fixtures) matchesByRound.set(fixture.round, (matchesByRound.get(fixture.round) ?? 0) + 1)
    const pairs = fixtures.map(({home,away})=>[home,away].sort((a,b)=>a-b).join(':'))

    expect(fixtures).toHaveLength(10)
    expect([...matchesByRound.values()]).toEqual([2, 2, 2, 2, 2])
    expect(new Set(fixtures.flatMap(match=>[match.home,match.away])).size).toBe(5)
    expect(new Set(pairs).size).toBe(10)
  })
})

describe('americano rotation', () => {
  it('creates valid courts and rotates partners without repeating a pair', () => {
    const rounds = generateAmericanRounds([1, 2, 3, 4, 5, 6, 7, 8])
    const partnerPairs = rounds.flatMap(round => round.matches.flatMap(match => [match.home, match.away]))
      .map(pair => [...pair].sort((a,b)=>a-b).join(':'))

    expect(rounds).toHaveLength(7)
    expect(rounds.every(round => round.matches.length === 2)).toBe(true)
    expect(new Set(partnerPairs).size).toBe(partnerPairs.length)
    for (const round of rounds) {
      expect(new Set(round.matches.flatMap(match => [...match.home, ...match.away])).size).toBe(8)
    }
  })

  it('rejects rosters that cannot form full courts', () => {
    expect(() => generateAmericanRounds([1, 2, 3])).toThrow(/mínimo de 4/)
    expect(() => generateAmericanRounds([1, 2, 3, 3])).toThrow(/únicos/)
  })
})

describe('league standings', () => {
  it('calculates wins, draws, losses, difference and points with deterministic ordering', () => {
    const standings = calculateStandings(
      [{ id:1, name:'Alpha' }, { id:2, name:'Bravo' }, { id:3, name:'Charlie' }],
      [
        { team_id:1, name:'Alpha', home_team_id:1, away_team_id:2, home_score:3, away_score:1 },
        { team_id:2, name:'Bravo', home_team_id:2, away_team_id:3, home_score:2, away_score:2 },
        { team_id:3, name:'Charlie', home_team_id:3, away_team_id:1, home_score:1, away_score:0 },
      ],
    )
    expect(standings).toEqual([
      { team_id:1, name:'Alpha', pj:2, pg:1, pe:0, pp:1, gf:3, gc:2, dif:1, puntos:3 },
      { team_id:2, name:'Bravo', pj:2, pg:0, pe:1, pp:1, gf:3, gc:5, dif:-2, puntos:1 },
      { team_id:3, name:'Charlie', pj:2, pg:1, pe:1, pp:0, gf:3, gc:2, dif:1, puntos:4 },
    ].sort((a,b)=>b.puntos-a.puntos || b.dif-a.dif || b.gf-a.gf || a.name.localeCompare(b.name)))
  })

  it('ignores malformed matches that reference missing or identical teams', () => {
    const table = calculateStandings([{ id:1, name:'Alpha' }], [
      { team_id:1, name:'Alpha', home_team_id:1, away_team_id:1, home_score:1, away_score:0 },
      { team_id:1, name:'Alpha', home_team_id:1, away_team_id:99, home_score:1, away_score:0 },
    ])
    expect(table[0].pj).toBe(0)
  })
})

describe('ELO result integration', () => {
  it('applies winner, loser and MVP deltas once and records history atomically', () => {
    const database = testDatabase()
    database.exec(`
      INSERT INTO players (id,name,preferred_sport,elo) VALUES (1,'Home','FUTBOL7',50),(2,'Away','FUTBOL7',50);
      INSERT INTO events (id,name,sport,format) VALUES (1,'League','FUTBOL7','LIGA');
      INSERT INTO teams (id,event_id,name,sport) VALUES (1,1,'Home team','FUTBOL7'),(2,1,'Away team','FUTBOL7');
      INSERT INTO team_members (team_id,player_id) VALUES (1,1),(2,2);
      INSERT INTO matches (id,event_id,round_name,home_team_id,away_team_id,status)
      VALUES (1,1,'Round 1',1,2,'PROGRAMADO');
    `)

    recordMatchResult(database, 1, { home_score:2, away_score:0, mvp_player_id:1 })
    expect(database.prepare('SELECT elo FROM players WHERE id=1').get()).toEqual({ elo:58 })
    expect(database.prepare('SELECT elo FROM players WHERE id=2').get()).toEqual({ elo:48 })
    expect(database.prepare('SELECT elo_before,elo_after,delta FROM elo_history WHERE player_id=1').get())
      .toEqual({ elo_before:50, elo_after:58, delta:8 })
    expect(() => recordMatchResult(database, 1, { home_score:0, away_score:4 })).toThrow(/ya fue registrado/)
    expect(database.prepare('SELECT COUNT(*) AS count FROM elo_history').get()).toEqual({ count:2 })
  })

  it('clamps persisted ELO to the supported minimum and maximum', () => {
    const database = testDatabase()
    database.exec(`
      INSERT INTO players (id,name,preferred_sport,elo) VALUES (1,'Top','FUTBOL7',99),(2,'Bottom','FUTBOL7',2);
      INSERT INTO teams (id,name,sport) VALUES (1,'Top team','FUTBOL7'),(2,'Bottom team','FUTBOL7');
      INSERT INTO team_members (team_id,player_id) VALUES (1,1),(2,2);
      INSERT INTO matches (id,round_name,home_team_id,away_team_id,status)
      VALUES (1,'Final',1,2,'PROGRAMADO');
    `)
    recordMatchResult(database,1,{home_score:1,away_score:0})
    expect(database.prepare('SELECT id,elo FROM players ORDER BY id').all())
      .toEqual([{id:1,elo:100},{id:2,elo:1}])
  })

  it('clamps ratings to the supported range and handles a draw', () => {
    expect([...calculateEloDeltas(1,1,1,[1],[2]).entries()]).toEqual([[1,6],[2,1]])
    expect([...calculateEloDeltas(3,0,null,[1],[2]).entries()]).toEqual([[1,3],[2,-2]])
  })
})
