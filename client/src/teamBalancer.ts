export type BalancedPlayer = { id: number; name: string; elo: number; position?: string | null }
export type BalanceSport = 'PADEL' | 'FUTBOL7'

const mean = (players: BalancedPlayer[]) => players.length
  ? players.reduce((total, player) => total + player.elo, 0) / players.length
  : 0

function cost(groups: BalancedPlayer[][], sport: BalanceSport) {
  const averages = groups.map(mean)
  const center = averages.reduce((sum, value) => sum + value, 0) / Math.max(1, averages.length)
  let score = averages.reduce((sum, value) => sum + (value - center) ** 2, 0)
  if (sport === 'FUTBOL7') {
    const keepers = groups.filter(group => group.some(player => /portero/i.test(player.position ?? ''))).length
    const keeperCount = groups.flat().filter(player => /portero/i.test(player.position ?? '')).length
    if (keeperCount >= groups.length) score += (groups.length - keepers) * 10000
  }
  if (sport === 'PADEL') {
    const groupsWithDrive = groups.filter(group => group.some(player => /drive/i.test(player.position ?? ''))).length
    const groupsWithRevés = groups.filter(group => group.some(player => /rev[eé]s/i.test(player.position ?? ''))).length
    const drives = groups.flat().filter(player => /drive/i.test(player.position ?? '')).length
    const revers = groups.flat().filter(player => /rev[eé]s/i.test(player.position ?? '')).length
    if (drives >= groups.length && revers >= groups.length) {
      score += (groups.length - groupsWithDrive + groups.length - groupsWithRevés) * 10000
    }
  }
  return score
}

export function balanceTeams<T extends BalancedPlayer>(players: T[], teamCount: number, sport: BalanceSport): T[][] {
  if (new Set(players.map(player => player.id)).size !== players.length) throw new Error('La convocatoria contiene jugadores duplicados')
  if (sport === 'PADEL' && players.length < teamCount * 2) {
    throw new Error('Cada equipo de pádel necesita una pareja de dos jugadores')
  }
  if (sport === 'PADEL' && players.length % 2 !== 0) {
    throw new Error('El americano de pádel requiere un número par de jugadores')
  }
  if (!Number.isInteger(teamCount) || teamCount < 2 || teamCount > players.length) {
    throw new Error('El número de equipos debe ser al menos dos y no superar los convocados')
  }
  const sorted = [...players].sort((a,b) => b.elo-a.elo || a.id-b.id)
  const groups: T[][] = Array.from({ length:teamCount }, () => [])
  const baseSize = Math.floor(players.length / teamCount)
  const largerGroups = players.length % teamCount
  const capacities = groups.map((_, index) => baseSize + (index < largerGroups ? 1 : 0))

  const role = sport === 'FUTBOL7' ? /portero/i : /drive/i
  const opposite = sport === 'PADEL' ? /rev[eé]s/i : null
  const specialized = sorted.filter(player => role.test(player.position ?? ''))
  const otherRole = opposite ? sorted.filter(player => opposite.test(player.position ?? '')) : []
  let cursor = 0
  for (let i=0; i<teamCount && cursor<specialized.length; i++) {
    groups[i].push(specialized[cursor++])
  }
  if (sport === 'PADEL') {
    cursor = 0
    for (let i=0; i<teamCount && cursor<otherRole.length; i++) {
      if (!groups[i].some(player => player.id === otherRole[cursor].id) && groups[i].length < capacities[i]) {
        groups[i].push(otherRole[cursor++])
      } else cursor++
    }
  }
  const assigned = new Set(groups.flat().map(player => player.id))
  const remaining = sorted.filter(player => !assigned.has(player.id))
  for (const player of remaining) {
    const available = groups.map((group,index)=>({group,index}))
      .filter(({group,index})=>group.length<capacities[index])
      .sort((a,b)=>mean(a.group)-mean(b.group))
    available[0].group.push(player)
  }

  let bestCost = cost(groups,sport)
  let improved = true
  while (improved) {
    improved = false
    outer: for (let a=0;a<groups.length;a++) {
      for (let b=a+1;b<groups.length;b++) {
        for (let i=0;i<groups[a].length;i++) {
          for (let j=0;j<groups[b].length;j++) {
            ;[groups[a][i],groups[b][j]]=[groups[b][j],groups[a][i]]
            const nextCost=cost(groups,sport)
            if (nextCost+1e-9<bestCost) {
              bestCost=nextCost
              improved=true
              break outer
            }
            ;[groups[a][i],groups[b][j]]=[groups[b][j],groups[a][i]]
          }
        }
      }
    }
  }
  return groups
}
