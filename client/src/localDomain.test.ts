import { describe, expect, it } from 'vitest'
import type { MatchRecord, PlayerRecord, TeamMemberRecord } from './localDb'
import {
  calculatePlayerStatTotals,
  calculateEloDeltas,
  calculateHeadToHead,
  calculatePlayerBadges,
  calculatePlayerProfile,
  calculateStandings,
  summarizeCurrentStreak,
} from './localDomain'

const players:PlayerRecord[]=[
  {id:1,name:'Alex',nickname:null,preferred_sport:'FUTBOL7',elo:90,position:null,created_at:'2026-01-01'},
  {id:2,name:'Berta',nickname:null,preferred_sport:'FUTBOL7',elo:80,position:null,created_at:'2026-01-01'},
  {id:3,name:'Cris',nickname:null,preferred_sport:'FUTBOL7',elo:75,position:null,created_at:'2026-01-01'},
]
const members:TeamMemberRecord[]=[
  {id:'1:1',team_id:1,player_id:1},{id:'1:2',team_id:1,player_id:2},
  {id:'2:3',team_id:2,player_id:3},
]
const match=(id:number,home:number,away:number,homeScore:number,awayScore:number,sportScore:string|null=null):MatchRecord=>({
  id,event_id:1,round_name:`Jornada ${id}`,home_team_id:home,away_team_id:away,
  home_score:homeScore,away_score:awayScore,sport_score:sportScore,status:'FINALIZADO',
  mvp_player_id:1,played_at:`2026-01-0${id}T12:00:00.000Z`,created_at:'2026-01-01T00:00:00.000Z',
})

describe('competitive player features',()=>{
  it('keeps new rosters and their statistics valid with no events or matches',()=>{
    const player=players[0]
    expect(calculatePlayerProfile(player,[player],[],[],[])).toMatchObject({
      summary:{played:0,wins:0,draws:0,losses:0,winRate:0,recent:[]},
      history:[],bestPartner:null,nemesis:null,
    })
    expect(calculatePlayerBadges(player.id,[player],[],[],[])).toEqual([])
    expect(calculateStandings([],[])).toEqual([])
    expect(calculateEloDeltas(0,0,null,[],[]).size).toBe(0)
  })

  it('summarizes the current streak from the most recent result, including empty history',()=>{
    expect(summarizeCurrentStreak([])).toEqual({outcome:null,length:0})
    expect(summarizeCurrentStreak(['W','L','D','D'])).toEqual({outcome:'D',length:2})
    expect(summarizeCurrentStreak(['W','W','L'])).toEqual({outcome:'L',length:1})
  })

  it('totals only the player stats from their completed profile history',()=>{
    expect(calculatePlayerStatTotals(1,[1],[
      {match_id:1,player_id:1,goals:2,assists:1,yellow_cards:1,red_cards:0,points_won:0},
      {match_id:2,player_id:1,goals:5,assists:4,yellow_cards:0,red_cards:0,points_won:0},
      {match_id:1,player_id:2,goals:3,assists:0,yellow_cards:0,red_cards:1,points_won:0},
    ])).toEqual({goals:2,assists:1,yellowCards:1,redCards:0,points:0})
  })

  it('calculates head-to-head wins together and against with padel games',()=>{
    const matches=[
      match(1,1,2,2,0,'2-0 · 6-4, 6-3'),
      match(2,2,1,1,2,'1-2 · 4-6, 6-4, 6-3'),
      match(3,1,2,0,1,'0-1 · 4-6, 6-7'),
    ]
    const result=calculateHeadToHead([1],[3],matches,members)
    expect(result.together.played).toBe(0)
    expect(result.against).toMatchObject({played:3,wins:2,losses:1,for:35,against:36})
    expect(result.recent).toHaveLength(3)
    const together=calculateHeadToHead([1],[2],matches,members)
    expect(together.together).toMatchObject({played:3,wins:2,losses:1,for:35,against:36})
    expect(()=>calculateHeadToHead([1],[1],matches,members)).toThrow(/ambos lados/)
  })

  it('awards data-based streak, unbeaten, scorer, and MVP badges',()=>{
    const matches=Array.from({length:5},(_,index)=>({...match(index+1,1,2,3,0),mvp_player_id:1}))
    const stats=matches.map(row=>({match_id:row.id,player_id:1,goals:1}))
    stats.push({match_id:1,player_id:3,goals:1})
    const badges=calculatePlayerBadges(1,players,matches,members,stats)
    expect(badges.map(badge=>badge.id)).toEqual(expect.arrayContaining([
      'hot-streak','undefeated','top-scorer','recurring-mvp',
    ]))
  })

  it('awards the padel tie-break badge only for multiple tie-break wins',()=>{
    const padelPlayer={...players[0],preferred_sport:'PADEL' as const}
    const tieBreakMatches=[match(1,1,2,2,0,'2-0 · 7-6, 6-4'),match(2,1,2,2,1,'2-1 · 6-4, 7-6, 6-3')]
    expect(calculatePlayerBadges(1,[padelPlayer,...players.slice(1)],tieBreakMatches,members,[])
      .map(badge=>badge.id)).toContain('tie-break-king')
  })
})
