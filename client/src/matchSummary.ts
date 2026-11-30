export type MatchSummaryInput = {
  sport: 'PADEL' | 'FUTBOL7'
  homeName: string
  awayName: string
  homeScore: number
  awayScore: number
  sportScore?: string | null
  eventName?: string | null
  roundName: string
  mvpName: string
  highlights: Array<{
    name: string
    goals: number
    assists: number
    points: number
  }>
  events: Array<{
    kind: 'GOAL' | 'ASSIST' | 'YELLOW_CARD' | 'RED_CARD' | 'GAME' | 'SET'
    side: 'home' | 'away'
    playerName?: string | null
    elapsedSeconds: number
  }>
  eloChanges: Array<{
    name: string
    delta: number
    eloBefore: number
    eloAfter: number
  }>
}

const eventLabels: Record<MatchSummaryInput['events'][number]['kind'], string> = {
  GOAL: 'Gol',
  ASSIST: 'Asistencia',
  YELLOW_CARD: 'Tarjeta amarilla',
  RED_CARD: 'Tarjeta roja',
  GAME: 'Juego',
  SET: 'Set',
}

export function formatWhatsAppMatchSummary(match: MatchSummaryInput): string {
  const sportName = match.sport === 'PADEL' ? 'PÁDEL' : 'FÚTBOL 7'
  const lines = [
    `🏆 *MATCHDAY PRO · ${sportName}*`,
    `*${match.homeName} ${match.homeScore} – ${match.awayScore} ${match.awayName}*`,
  ]
  const details = [match.eventName, match.roundName].filter(Boolean)
  if (details.length) lines.push(details.join(' · '))
  if (match.sportScore) lines.push(`Marcador detallado: ${match.sportScore}`)
  lines.push(`⭐ MVP: ${match.mvpName}`)

  const events = [...match.events]
    .sort((a, b) => a.elapsedSeconds - b.elapsedSeconds)
    .slice(0, 8)
  if (events.length) {
    lines.push('', '*Momentos clave*')
    for (const event of events) {
      const team = event.side === 'home' ? match.homeName : match.awayName
      const minute = Math.floor(event.elapsedSeconds / 60)
      const player = event.playerName ? ` · ${event.playerName}` : ''
      lines.push(`• ${minute}′ ${eventLabels[event.kind]}${player} (${team})`)
    }
  } else {
    const highlights = match.highlights
      .filter(row => row.goals > 0 || row.assists > 0 || row.points > 0)
      .slice(0, 5)
    if (highlights.length) {
      lines.push('', '*Destacados*')
      for (const row of highlights) {
        const stats = [
          row.goals > 0 ? `${row.goals} gol${row.goals === 1 ? '' : 'es'}` : '',
          row.assists > 0 ? `${row.assists} asist.` : '',
          row.points > 0 ? `${row.points} puntos` : '',
        ].filter(Boolean)
        lines.push(`• ${row.name}: ${stats.join(' · ')}`)
      }
    } else {
      lines.push('', 'Sin eventos clave registrados.')
    }
  }

  if (match.eloChanges.length) {
    lines.push('', '*Cambios ELO*')
    for (const change of match.eloChanges) {
      const delta = change.delta > 0 ? `+${change.delta}` : String(change.delta)
      lines.push(`• ${change.name}: ${delta} (${change.eloBefore} → ${change.eloAfter})`)
    }
  }
  return lines.join('\n')
}
