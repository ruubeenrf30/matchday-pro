import { useEffect, useState, type FormEvent } from 'react'
import {
  Activity, CalendarDays, CirclePlus, LayoutDashboard, Menu,
  Search, Trophy, Users, Volleyball, X,
} from 'lucide-react'

type Tab = 'Resumen' | 'Competiciones' | 'Jugadores' | 'Partidos'
type Dashboard = { players: number; events: number; matches: number; finished: number; recentEvents: EventRow[] }
type Player = { id: number; name: string; nickname?: string; preferred_sport: 'PADEL'|'FUTBOL7'; elo: number; position?: string }
type EventRow = { id: number; name: string; sport: 'PADEL'|'FUTBOL7'; format: string; status: string; team_count: number; match_count: number }
type Match = { id: number; round_name: string; home_name?: string; away_name?: string; home_score: number; away_score: number; sport_score?: string; status: string; event_name?: string }

const api = async <T,>(path: string, options?: RequestInit): Promise<T> => {
  const response = await fetch(`/api${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: 'Error de API' }))
    throw new Error(body.error)
  }
  if (response.status === 204) return undefined as T
  return response.json()
}

export default function App() {
  const [tab, setTab] = useState<Tab>('Resumen')
  const [dashboard, setDashboard] = useState<Dashboard>()
  const [players, setPlayers] = useState<Player[]>([])
  const [events, setEvents] = useState<EventRow[]>([])
  const [matches, setMatches] = useState<Match[]>([])
  const [query, setQuery] = useState('')
  const [modal, setModal] = useState<Tab | null>(null)
  const [error, setError] = useState('')
  const [sidebar, setSidebar] = useState(false)

  const load = async () => {
    try {
      const [dash, playerRows, eventRows, matchRows] = await Promise.all([
        api<Dashboard>('/dashboard'),
        api<Player[]>('/players'),
        api<EventRow[]>('/events'),
        api<Match[]>('/matches'),
      ])
      setDashboard(dash); setPlayers(playerRows); setEvents(eventRows); setMatches(matchRows)
      setError('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo conectar con la API')
    }
  }

  useEffect(() => { load() }, [])

  const nav: { name: Tab; icon: typeof LayoutDashboard }[] = [
    { name: 'Resumen', icon: LayoutDashboard },
    { name: 'Competiciones', icon: Trophy },
    { name: 'Jugadores', icon: Users },
    { name: 'Partidos', icon: Volleyball },
  ]

  const createItems: Partial<Record<Tab, { title: string; description: string }>> = {
    Competiciones: { title: 'Nueva competición', description: 'Crea una liga, eliminatoria o americano.' },
    Jugadores: { title: 'Nuevo jugador', description: 'Añade un jugador a tu comunidad.' },
    Partidos: { title: 'Nuevo partido', description: 'Programa un partido o introduce su marcador.' },
  }

  return (
    <div className="min-h-screen flex bg-[#f4f5f7]">
      <aside className={`${sidebar ? 'translate-x-0' : '-translate-x-full'} fixed z-40 h-screen w-64 bg-white border-r border-slate-200 px-4 py-5 transition-transform lg:static lg:translate-x-0`}>
        <div className="flex items-center justify-between px-2 mb-8">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-ink grid place-items-center text-lime"><Trophy size={20} /></div>
            <div><div className="display font-extrabold tracking-tight">MATCHDAY</div><div className="text-[10px] font-bold tracking-[0.32em] text-slate-400">PRO</div></div>
          </div>
          <button className="lg:hidden" onClick={() => setSidebar(false)}><X /></button>
        </div>
        <nav className="space-y-1">
          {nav.map(({ name, icon: Icon }) => (
            <button key={name} onClick={() => { setTab(name); setSidebar(false) }}
              className={`w-full flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold transition ${tab === name ? 'bg-ink text-white shadow-sm' : 'text-slate-500 hover:bg-slate-100'}`}>
              <Icon size={19} /> {name}
            </button>
          ))}
        </nav>
        <div className="absolute bottom-5 left-4 right-4 rounded-2xl border border-slate-200 p-3">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-full bg-[#d9ff74] grid place-items-center font-bold text-xs">RF</div>
            <div><p className="text-sm font-bold">Ruben F.</p><p className="text-xs text-slate-400">Administrador</p></div>
          </div>
        </div>
      </aside>

      <main className="min-w-0 flex-1">
        <header className="h-20 px-5 lg:px-9 flex items-center justify-between border-b border-slate-200 bg-white/80 backdrop-blur">
          <div className="flex items-center gap-3">
            <button className="lg:hidden" onClick={() => setSidebar(true)}><Menu /></button>
            <div className="relative hidden sm:block">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={17} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar..." className="w-64 rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-3 text-sm outline-none focus:border-slate-400" />
            </div>
          </div>
          {tab !== 'Resumen' && createItems[tab] && (
            <button onClick={() => setModal(tab)} className="flex items-center gap-2 rounded-xl bg-ink px-4 py-3 text-sm font-bold text-white hover:bg-slate-800">
              <CirclePlus size={18} /> <span className="hidden sm:inline">Crear nuevo</span>
            </button>
          )}
        </header>

        <div className="mx-auto max-w-[1240px] p-5 lg:p-9">
          {error && <div className="mb-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
          {tab === 'Resumen' && <Overview dashboard={dashboard} events={events} matches={matches} setTab={setTab} />}
          {tab === 'Competiciones' && <EventsView events={events.filter(e => e.name.toLowerCase().includes(query.toLowerCase()))} />}
          {tab === 'Jugadores' && <PlayersView players={players.filter(p => p.name.toLowerCase().includes(query.toLowerCase()))} />}
          {tab === 'Partidos' && <MatchesView matches={matches.filter(m => (m.home_name ?? '').toLowerCase().includes(query.toLowerCase()) || (m.away_name ?? '').toLowerCase().includes(query.toLowerCase()))} />}
        </div>
      </main>

      {modal && createItems[modal] && (
        <CreateModal tab={modal} info={createItems[modal]!} players={players} onClose={() => setModal(null)} onSaved={async () => { await load(); setModal(null) }} />
      )}
    </div>
  )
}

function Overview({ dashboard, events, matches, setTab }: { dashboard?: Dashboard; events: EventRow[]; matches: Match[]; setTab: (tab: Tab) => void }) {
  const cards = [
    { label: 'Jugadores', value: dashboard?.players ?? 0, icon: Users, color: 'bg-violet-100 text-violet-700' },
    { label: 'Competiciones', value: dashboard?.events ?? 0, icon: Trophy, color: 'bg-orange-100 text-orange-700' },
    { label: 'Partidos', value: dashboard?.matches ?? 0, icon: Activity, color: 'bg-sky-100 text-sky-700' },
    { label: 'Finalizados', value: dashboard?.finished ?? 0, icon: CalendarDays, color: 'bg-lime-100 text-lime-700' },
  ]
  return (
    <>
      <div className="mb-7 flex items-end justify-between">
        <div><p className="mb-1 text-sm font-semibold text-slate-400">Viernes, 29 noviembre</p><h1 className="display text-3xl font-extrabold tracking-tight">Resumen general</h1></div>
      </div>
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-5">
        {cards.map(({ label, value, icon: Icon, color }) => (
          <div key={label} className="rounded-2xl border border-slate-200 bg-white p-5">
            <div className={`mb-5 grid h-10 w-10 place-items-center rounded-xl ${color}`}><Icon size={20} /></div>
            <p className="display text-3xl font-extrabold">{value}</p><p className="mt-1 text-sm font-medium text-slate-500">{label}</p>
          </div>
        ))}
      </section>
      <section className="mt-6 grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <div className="mb-5 flex items-center justify-between"><h2 className="display font-extrabold">Competiciones activas</h2><button onClick={() => setTab('Competiciones')} className="text-sm font-bold text-slate-500">Ver todas</button></div>
          <div className="space-y-3">
            {events.map(event => (
              <div key={event.id} className="flex items-center justify-between rounded-xl bg-slate-50 p-4">
                <div className="flex items-center gap-3"><div className={`grid h-11 w-11 place-items-center rounded-xl ${event.sport === 'PADEL' ? 'bg-violet-100 text-violet-700' : 'bg-sky-100 text-sky-700'}`}><Trophy size={18}/></div><div><p className="font-bold">{event.name}</p><p className="text-xs text-slate-400">{event.format.split('_').join(' ')} · {event.team_count} equipos</p></div></div>
                <span className="rounded-full bg-lime px-3 py-1 text-xs font-bold">{event.status}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="display mb-5 font-extrabold">Últimos partidos</h2>
          <div className="space-y-3">
            {matches.slice(0,4).map(match => (
              <div key={match.id} className="flex items-center justify-between border-b border-slate-100 pb-3 last:border-0">
                <div><p className="text-sm font-bold">{match.home_name ?? 'Por definir'} <span className="text-slate-400">vs</span> {match.away_name ?? 'Por definir'}</p><p className="mt-1 text-xs text-slate-400">{match.round_name}</p></div>
                {match.status === 'FINALIZADO' ? <div className="font-extrabold">{match.home_score}-{match.away_score}</div> : <span className="rounded-full bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-500">{match.status}</span>}
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  )
}

function EventsView({ events }: { events: EventRow[] }) {
  return <><PageTitle title="Competiciones" subtitle="Gestiona ligas, eliminatorias y americanos" /><div className="grid gap-4 md:grid-cols-2">
    {events.map(e => <div key={e.id} className="rounded-2xl border border-slate-200 bg-white p-5"><div className="flex justify-between"><div className="grid h-11 w-11 place-items-center rounded-xl bg-ink text-lime"><Trophy size={20}/></div><span className="h-fit rounded-full bg-slate-100 px-3 py-1 text-xs font-bold">{e.status}</span></div><h3 className="display mt-5 text-xl font-extrabold">{e.name}</h3><p className="mt-1 text-sm text-slate-500">{e.sport === 'PADEL' ? 'Pádel' : 'Fútbol 7'} · {e.format.split('_').join(' ')}</p><div className="mt-5 flex gap-5 border-t border-slate-100 pt-4 text-sm"><span><b>{e.team_count}</b> equipos</span><span><b>{e.match_count}</b> partidos</span></div></div>)}
  </div></>
}
function PlayersView({ players }: { players: Player[] }) {
  return <><PageTitle title="Jugadores" subtitle="Plantilla y niveles de la comunidad" /><div className="overflow-hidden rounded-2xl border border-slate-200 bg-white"><table className="w-full text-left"><thead className="border-b border-slate-100 text-xs uppercase text-slate-400"><tr><th className="px-5 py-4">Jugador</th><th className="px-5 py-4">Deporte</th><th className="px-5 py-4">Posición</th><th className="px-5 py-4 text-right">ELO</th></tr></thead><tbody>{players.map(p => <tr key={p.id} className="border-b border-slate-100 last:border-0"><td className="px-5 py-4"><div className="flex items-center gap-3"><div className="grid h-9 w-9 place-items-center rounded-full bg-slate-900 text-xs font-bold text-lime">{p.name.split(' ').map(n=>n[0]).join('').slice(0,2)}</div><div><b>{p.name}</b>{p.nickname && <p className="text-xs text-slate-400">"{p.nickname}"</p>}</div></div></td><td className="px-5 py-4 text-sm">{p.preferred_sport === 'PADEL' ? 'Pádel' : 'Fútbol 7'}</td><td className="px-5 py-4 text-sm text-slate-500">{p.position || '—'}</td><td className="px-5 py-4 text-right font-extrabold">{p.elo}</td></tr>)}</tbody></table></div></>
}
function MatchesView({ matches }: { matches: Match[] }) {
  return <><PageTitle title="Partidos" subtitle="Calendario y resultados" /><div className="space-y-3">{matches.map(m => <div key={m.id} className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-5"><div><p className="text-xs font-bold text-slate-400">{m.round_name} · {m.event_name}</p><h3 className="mt-2 font-bold">{m.home_name ?? 'Por definir'} <span className="mx-2 text-slate-300">vs</span> {m.away_name ?? 'Por definir'}</h3>{m.sport_score && <p className="mt-1 text-xs text-slate-400">{m.sport_score}</p>}</div><div className="text-right">{m.status === 'FINALIZADO' ? <b className="text-xl">{m.home_score}-{m.away_score}</b> : <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold">{m.status}</span>}</div></div>)}</div></>
}
function PageTitle({ title, subtitle }: { title: string; subtitle: string }) {
  return <div className="mb-7"><p className="mb-1 text-sm font-semibold text-slate-400">MatchDay Pro</p><h1 className="display text-3xl font-extrabold">{title}</h1><p className="mt-1 text-sm text-slate-500">{subtitle}</p></div>
}

function CreateModal({ tab, info, players, onClose, onSaved }: { tab: Tab; info: { title: string; description: string }; players: Player[]; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState('')
  const [sport, setSport] = useState<'PADEL'|'FUTBOL7'>('PADEL')
  const [format, setFormat] = useState('LIGA')
  const [elo, setElo] = useState('75')
  const [position, setPosition] = useState('')
  const [saving, setSaving] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setSaving(true)
    try {
      if (tab === 'Jugadores') await api('/players', { method: 'POST', body: JSON.stringify({ name, nickname: null, preferred_sport: sport, elo: Number(elo), position: position || null }) })
      if (tab === 'Competiciones') await api('/events', { method: 'POST', body: JSON.stringify({ name, sport, format, status: 'ACTIVO' }) })
      if (tab === 'Partidos') await api('/matches', { method: 'POST', body: JSON.stringify({ round_name: name || 'Jornada 1', home_team_id: null, away_team_id: null, status: 'PROGRAMADO' }) })
      onSaved()
    } catch (err) { alert(err instanceof Error ? err.message : 'Error al guardar') }
    finally { setSaving(false) }
  }
  return <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4" onMouseDown={onClose}><form onSubmit={submit} onMouseDown={e=>e.stopPropagation()} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"><div className="flex justify-between"><div><h2 className="display text-xl font-extrabold">{info.title}</h2><p className="mt-1 text-sm text-slate-500">{info.description}</p></div><button type="button" onClick={onClose}><X size={20}/></button></div><div className="mt-6 space-y-4">
    <label className="block text-sm font-bold">{tab === 'Jugadores' ? 'Nombre' : tab === 'Partidos' ? 'Ronda / jornada' : 'Nombre'}<input required value={name} onChange={e=>setName(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-3 outline-none focus:border-slate-400"/></label>
    {(tab === 'Jugadores' || tab === 'Competiciones') && <label className="block text-sm font-bold">Deporte<select value={sport} onChange={e=>setSport(e.target.value as 'PADEL'|'FUTBOL7')} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-3"><option value="PADEL">Pádel</option><option value="FUTBOL7">Fútbol 7</option></select></label>}
    {tab === 'Jugadores' && <><label className="block text-sm font-bold">ELO<input type="number" min="1" max="100" value={elo} onChange={e=>setElo(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-3"/></label><label className="block text-sm font-bold">Posición / lado<input value={position} onChange={e=>setPosition(e.target.value)} placeholder={sport === 'PADEL' ? 'Drive / Revés' : 'Portero / Defensa / Medio / Delantero'} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-3"/></label></>}
    {tab === 'Competiciones' && <label className="block text-sm font-bold">Formato<select value={format} onChange={e=>setFormat(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-3"><option value="LIGA">Liga</option><option value="ELIMINATORIA">Eliminatoria</option><option value="AMERICANO_PADEL">Americano Pádel</option></select></label>}
  </div><button disabled={saving} className="mt-6 w-full rounded-xl bg-ink py-3 font-bold text-white">{saving ? 'Guardando...' : 'Guardar'}</button></form></div>
}
