import { describe, expect, it } from 'vitest'
import { balanceTeams, type BalancedPlayer } from './teamBalancer'

const players = (elos: number[], positions: string[] = []) => elos.map((elo, index): BalancedPlayer => ({
  id: index + 1,
  name: `Player ${index + 1}`,
  elo,
  position: positions[index],
}))

describe('balanceTeams', () => {
  it('balances ELO while distributing one goalkeeper per football team', () => {
    const roster = players([98, 91, 87, 84, 78, 71, 65, 60], ['Portero', 'Defensa', 'Delantero', 'Medio', 'Portero', 'Defensa', 'Medio', 'Delantero'])
    const teams = balanceTeams(roster, 2, 'FUTBOL7')

    expect(teams).toHaveLength(2)
    expect(teams.map(team => team.length)).toEqual([4, 4])
    expect(teams.every(team => team.some(player => player.position === 'Portero'))).toBe(true)
    expect(new Set(teams.flat().map(player => player.id)).size).toBe(roster.length)
    expect(Math.abs(mean(teams[0]) - mean(teams[1]))).toBeLessThanOrEqual(10)
  })

  it('pairs drive and revés for six players across three padel teams', () => {
    const roster = players([94, 86, 82, 77, 73, 68], ['Drive', 'Revés', 'Drive', 'Revés', 'Drive', 'Revés'])
    const teams = balanceTeams(roster, 3, 'PADEL')

    expect(teams.map(team => team.length).sort()).toEqual([2, 2, 2])
    expect(teams.every(team => team.some(player => player.position === 'Drive'))).toBe(true)
    expect(teams.every(team => team.some(player => player.position === 'Revés'))).toBe(true)
  })

  it('creates valid two-player padel pairings for a four-player matchday', () => {
    const roster = players([91, 82, 77, 69], ['Drive', 'Revés', 'Drive', 'Revés'])
    const teams = balanceTeams(roster, 2, 'PADEL')
    expect(teams.map(team => team.length)).toEqual([2, 2])
    expect(teams.every(team => team.some(player => player.position === 'Drive'))).toBe(true)
    expect(teams.every(team => team.some(player => player.position === 'Revés'))).toBe(true)
  })

  it('rejects duplicate players and invalid team counts', () => {
    const roster = players([70, 60])
    expect(() => balanceTeams(roster, 1, 'FUTBOL7')).toThrow()
    expect(() => balanceTeams([roster[0], roster[0]], 2, 'PADEL')).toThrow(/duplicados/)
  })
})

function mean(team: BalancedPlayer[]) {
  return team.reduce((sum, player) => sum + player.elo, 0) / team.length
}
