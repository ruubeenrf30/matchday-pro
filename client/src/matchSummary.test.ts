import { describe, expect, it } from 'vitest'
import { formatWhatsAppMatchSummary } from './matchSummary'

describe('WhatsApp match summary', () => {
  it('includes result, key events, MVP, and ELO changes in chronological order', () => {
    const summary = formatWhatsAppMatchSummary({
      sport: 'FUTBOL7',
      homeName: 'Local',
      awayName: 'Visitante',
      homeScore: 2,
      awayScore: 1,
      eventName: 'Liga de Viernes',
      roundName: 'Jornada 1',
      mvpName: 'Ana',
      highlights: [],
      events: [
        { kind: 'GOAL', side: 'home', playerName: 'Ana', elapsedSeconds: 900 },
        { kind: 'YELLOW_CARD', side: 'away', elapsedSeconds: 300 },
      ],
      eloChanges: [{ name: 'Ana', delta: 3, eloBefore: 72, eloAfter: 75 }],
    })

    expect(summary).toContain('*Local 2 – 1 Visitante*')
    expect(summary.indexOf('Tarjeta amarilla')).toBeLessThan(summary.indexOf('Gol · Ana'))
    expect(summary).toContain('⭐ MVP: Ana')
    expect(summary).toContain('Ana: +3 (72 → 75)')
  })

  it('falls back to match-stat highlights when there is no live timeline', () => {
    const summary = formatWhatsAppMatchSummary({
      sport: 'PADEL',
      homeName: 'Drive',
      awayName: 'Revés',
      homeScore: 2,
      awayScore: 0,
      sportScore: '6-3, 6-4',
      roundName: 'Final',
      mvpName: 'Sin MVP',
      highlights: [{ name: 'Pablo', goals: 0, assists: 0, points: 12 }],
      events: [],
      eloChanges: [],
    })

    expect(summary).toContain('Marcador detallado: 6-3, 6-4')
    expect(summary).toContain('Pablo: 12 puntos')
    expect(summary).not.toContain('*Cambios ELO*')
  })
})
