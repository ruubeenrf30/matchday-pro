import { lazy, Suspense, useEffect, useRef, useState, type DragEvent, type FormEvent, type ReactNode } from 'react'
import {
  Activity, ArrowLeft, CalendarDays, Check, ChevronRight, CirclePlus,
  LayoutDashboard, Menu, RefreshCcw, Search, Shield, Trophy, Users,
  Volleyball, X, Zap, GripVertical, Share2, Download, Copy, TrendingUp, Upload, Pencil, Timer,
  Swords, Medal, CalendarRange,
} from 'lucide-react'
import { balanceTeams, type BalancedPlayer } from './teamBalancer'
import LiveMatchScreen from './LiveMatchScreen'
import { isNativePlatform, shareNativeFile, shareNativeText } from './nativeShare'
import { formatWhatsAppMatchSummary, type MatchSummaryInput } from './matchSummary'
import { clearTodayConvocation, getTodayConvocation, saveTodayConvocation } from './todayConvocation'
import { calculatePlayerStatTotals, summarizeCurrentStreak } from './localDomain'
import {
  initializeAppData,
  localApiRequest,
  synchronizeLocalData,
  validateLocalBackup,
  type SyncConflictPlan,
} from './localApi'
import { getPendingSyncCount, localDb, type LocalBackup } from './localDb'

const PlayerEloChart = lazy(() => import('./PlayerEloChart'))
const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '')
const API_LABEL = isNativePlatform() && API_BASE === '/api' ? 'sin configurar'
  : API_BASE === '/api' ? (import.meta.env.DEV ? 'http://localhost:3001 en desarrollo' : 'ruta configurada /api')
  : API_BASE

type Sport = 'PADEL' | 'FUTBOL7'
type Tab = 'Resumen' | 'Competiciones' | 'Armar Partido' | 'Cara a Cara' | 'Temporadas' | 'Equipo Balancer' | 'Jugadores' | 'Partidos' | 'Copia de seguridad'
type Player = { id: number; name: string; nickname?: string; preferred_sport: Sport; elo: number; position?: string }
type EventRow = { id: number; name: string; sport: Sport; format: string; status: string; team_count: number; match_count: number }
type Match = {
  id: number; event_id?: number; round_name: string; home_team_id?: number; away_team_id?: number;
  home_name?: string; away_name?: string; home_score: number; away_score: number;
  status: string; event_name?: string; mvp_player_id?: number; sport?:Sport; sport_score?:string|null; played_at?:string|null; created_at?:string
  home_player_ids?:number[]; away_player_ids?:number[]
}
type Team = { id: number; name: string; sport: Sport; member_count?: number; event_id?: number }
type Standing = { team_id: number; name: string; pj: number; pg: number; pe: number; pp: number; gf: number; gc: number; dif: number; puntos: number }
type Dashboard = { players: number; events: number; matches: number; finished: number; recentEvents: EventRow[] }

const api = <T,>(path: string, options?: RequestInit): Promise<T> => localApiRequest<T>(path,options)

export default function App() {
  const [tab, setTab] = useState<Tab>('Resumen')
  const [dashboard, setDashboard] = useState<Dashboard>()
  const [players, setPlayers] = useState<Player[]>([])
  const [events, setEvents] = useState<EventRow[]>([])
  const [matches, setMatches] = useState<Match[]>([])
  const [teams, setTeams] = useState<Team[]>([])
  const [query, setQuery] = useState('')
  const [sidebar, setSidebar] = useState(false)
  const [modal, setModal] = useState<'event'|'player'|'match'|'balance'|null>(null)
  const [selectedMatch, setSelectedMatch] = useState<Match | null>(null)
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null)
  const [cardMatch, setCardMatch] = useState<Match | null>(null)
  const [liveMatch, setLiveMatch] = useState<Match | null>(null)
  const [editingPlayer, setEditingPlayer] = useState<Player | null>(null)
  const [error, setError] = useState('')
  const [backendOnline, setBackendOnline] = useState(() => navigator.onLine)
  const [storageReady, setStorageReady] = useState(false)
  const [pendingSyncCount, setPendingSyncCount] = useState(0)
  const [syncing, setSyncing] = useState(false)
  const [syncPlan, setSyncPlan] = useState<SyncConflictPlan | null>(null)
  const [syncChoices, setSyncChoices] = useState<Record<string,'local'|'remote'>>({})
  const [syncFeedback, setSyncFeedback] = useState('')

  const load = async () => {
    try {
      const [dash, playerRows, eventRows, matchRows, teamRows] = await Promise.all([
        api<Dashboard>('/dashboard'), api<Player[]>('/players'), api<EventRow[]>('/events'),
        api<Match[]>('/matches'), api<Team[]>('/teams'),
      ])
      setDashboard(dash); setPlayers(playerRows); setEvents(eventRows); setMatches(matchRows); setTeams(teamRows); setError('')
    } catch (err) {
      if (!navigator.onLine || err instanceof TypeError) setBackendOnline(false)
      setError(err instanceof Error ? err.message : 'No se pudo conectar con la API')
    }
  }
  useEffect(() => {
    let active = true
    const checkBackend = async () => {
      if(isNativePlatform()&&API_BASE==='/api'){
        if(active)setBackendOnline(false)
        return
      }
      try {
        const response = await fetch(`${API_BASE}/health`, { cache:'no-store' })
        const contentType = response.headers.get('content-type') ?? ''
        if (!response.ok || !contentType.includes('application/json')) {
          if (active) setBackendOnline(false)
          return
        }
        const health: unknown = await response.json()
        if (active) setBackendOnline(typeof health === 'object' && health !== null && 'ok' in health && health.ok === true)
      } catch {
        if (active) setBackendOnline(false)
      }
    }
    const refreshQueue = async () => {
      const count = await getPendingSyncCount()
      if (active) setPendingSyncCount(count)
    }
    const initialize = async () => {
      try {
        await initializeAppData(API_BASE)
        if (!active) return
        await Promise.all([load(),refreshQueue(),checkBackend()])
        if (active) setStorageReady(true)
      } catch (err) {
        if (!active) return
        setError(err instanceof Error ? `No se pudo abrir el almacén local: ${err.message}` : 'No se pudo abrir el almacén local')
      }
    }
    const handleOffline = () => setBackendOnline(false)
    const handleOnline = () => { void checkBackend() }
    const handleLocalChange = () => { void refreshQueue(); void load() }
    void initialize()
    const interval = window.setInterval(checkBackend, 15000)
    window.addEventListener('offline',handleOffline)
    window.addEventListener('online',handleOnline)
    window.addEventListener('matchday-local-change',handleLocalChange)
    return () => {
      active = false
      window.clearInterval(interval)
      window.removeEventListener('offline',handleOffline)
      window.removeEventListener('online',handleOnline)
      window.removeEventListener('matchday-local-change',handleLocalChange)
    }
  }, [])

  const manualSync = async (choices?:Record<string,'local'|'remote'>) => {
    setSyncing(true)
    setSyncFeedback('')
    try {
      const result = await synchronizeLocalData(API_BASE,syncPlan ?? undefined,choices)
      if (result.status === 'conflicts' && result.plan) {
        setSyncPlan(result.plan)
        setSyncChoices({})
        setSyncFeedback('Hay cambios distintos en ambos dispositivos. Elige qué versión conservar para cada conflicto.')
        return
      }
      setSyncPlan(null)
      setSyncChoices({})
      setSyncFeedback('Los datos locales y el servidor están sincronizados.')
      setBackendOnline(true)
      await Promise.all([load(),getPendingSyncCount().then(setPendingSyncCount)])
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo sincronizar; tus datos locales siguen guardados.'
      if (message.includes('El servidor cambió durante la sincronización')) {
        setSyncPlan(null)
        setSyncChoices({})
      }
      setSyncFeedback(message)
      try {
        const response = await fetch(`${API_BASE}/health`,{cache:'no-store',signal:AbortSignal.timeout(2000)})
        if (!response.ok) setBackendOnline(false)
      } catch { setBackendOnline(false) }
    } finally { setSyncing(false) }
  }

  const syncLabel = syncing ? 'Sincronizando…' : syncPlan ? 'Conflictos por resolver'
    : !backendOnline ? 'Local · Sin servidor'
    : pendingSyncCount ? `${pendingSyncCount} cambios locales pendientes`
    : 'Sincronizado'

  const nav: { name: Tab; icon: typeof LayoutDashboard }[] = [
    { name: 'Resumen', icon: LayoutDashboard }, { name: 'Competiciones', icon: Trophy },
    { name: 'Armar Partido', icon: Users }, { name: 'Cara a Cara', icon: Swords },
    { name: 'Temporadas', icon: Medal }, { name: 'Equipo Balancer', icon: Users },
    { name: 'Jugadores', icon: Shield }, { name: 'Partidos', icon: Volleyball },
    { name: 'Copia de seguridad', icon: Upload },
  ]
  const startLiveMatch=(match:Match)=>{
    setModal(null)
    setLiveMatch(match)
  }

  if (!storageReady) {
    return (
      <div className="grid min-h-screen place-items-center bg-[#090b0f] px-5 text-slate-100">
        <div className="text-center">
          <div className="mx-auto mb-4 grid h-12 w-12 animate-pulse place-items-center rounded-xl bg-[#dfff73] text-[#10130b]"><Trophy size={22}/></div>
          <p className="display font-extrabold">Preparando MatchDay Pro</p>
          <p className="mt-2 text-sm text-slate-500">{error || 'Abriendo el almacén local…'}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-[#090b0f] text-slate-100 lg:flex">
      <aside className={`${sidebar ? 'translate-x-0' : '-translate-x-full'} fixed z-40 h-screen w-[248px] border-r border-white/[0.07] bg-[#0d1016] px-3 py-5 transition-transform lg:sticky lg:top-0 lg:translate-x-0`}>
        <div className="mb-8 flex items-center justify-between px-3">
          <button onClick={() => setTab('Resumen')} className="flex items-center gap-3 text-left">
            <div className="grid h-11 w-11 place-items-center rounded-xl bg-[#dfff73] text-[#10130b] shadow-[0_0_24px_rgba(223,255,115,.12)]"><Trophy size={21} /></div>
            <div><div className="display text-[15px] font-extrabold tracking-[.08em]">MATCHDAY</div><div className="mt-0.5 text-[9px] font-bold tracking-[.35em] text-[#dfff73]">PRO</div></div>
          </button>
          <button aria-label="Cerrar navegación" className="grid h-11 w-11 place-items-center rounded-lg lg:hidden" onClick={() => setSidebar(false)}><X /></button>
        </div>
        <nav className="space-y-1">
          {nav.map(({ name, icon: Icon }) => (
            <button key={name} onClick={() => { setTab(name); setSidebar(false) }}
              className={`group flex w-full items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold transition ${tab === name ? 'bg-[#dfff73] text-[#11150b] shadow-[0_8px_30px_rgba(223,255,115,.08)]' : 'text-slate-400 hover:bg-white/[0.05] hover:text-white'}`}>
              <Icon size={18} strokeWidth={tab === name ? 2.5 : 2} />{name}
            </button>
          ))}
        </nav>
        <div className="absolute bottom-5 left-3 right-3 rounded-2xl border border-white/[0.07] bg-white/[0.025] p-3">
          <div className="flex items-center gap-3"><div className="grid h-10 w-10 place-items-center rounded-full bg-[#dfff73] text-xs font-extrabold text-[#10130b]">RF</div><div><p className="text-sm font-bold">Ruben F.</p><p className="text-xs text-slate-500">Administrador</p></div></div>
        </div>
      </aside>

      <main className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 h-[72px] border-b border-white/[0.07] bg-[#090b0f]/90 px-5 backdrop-blur-xl lg:px-8">
          <div className="flex h-full items-center justify-between">
            <div className="flex items-center gap-3"><button aria-label="Abrir navegación" className="grid h-11 w-11 place-items-center rounded-lg lg:hidden" onClick={() => setSidebar(true)}><Menu /></button>{tab!=='Partidos'&&<div className="relative hidden sm:block"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-600" size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Buscar..." className="w-64 rounded-xl border border-white/[0.07] bg-white/[0.03] py-2.5 pl-10 pr-3 text-sm text-white outline-none focus:border-[#dfff73]/50"/></div>}</div>
            {tab === 'Competiciones' && <button aria-label="Nueva competición" onClick={()=>setModal('event')} className="btn-primary"><CirclePlus size={17}/><span className="hidden sm:inline">Nueva competición</span></button>}
            {tab === 'Jugadores' && <button aria-label="Nuevo jugador" onClick={()=>setModal('player')} className="btn-primary"><CirclePlus size={17}/><span className="hidden sm:inline">Nuevo jugador</span></button>}
            <div className={`hidden rounded-full border px-3 py-1.5 text-xs font-bold sm:block ${pendingSyncCount||!backendOnline?'border-amber-400/20 text-amber-200':'border-white/[0.07] text-slate-400'}`}>{storageReady?'IndexedDB · ':''}{syncLabel}</div>
            {tab === 'Partidos' && <button aria-label="Nuevo partido" onClick={()=>setModal('match')} className="btn-primary"><CirclePlus size={17}/><span className="hidden sm:inline">Nuevo partido</span></button>}
          </div>
        </header>

        <div className="mx-auto max-w-[1320px] p-5 lg:p-8">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] px-4 py-3 text-xs">
            <div className="flex items-center gap-2 text-slate-400"><Activity size={15} className={!backendOnline?'text-amber-300':'text-[#dfff73]'}/><span><b className={!backendOnline?'text-amber-200':'text-white'}>{syncLabel}</b> · Todos los cambios se guardan primero en este dispositivo. {!backendOnline&&`Servidor: ${API_LABEL}.`}</span></div>
            <button disabled={syncing||!storageReady} onClick={()=>void manualSync()} className="flex min-h-11 items-center gap-2 rounded-lg border border-[#dfff73]/20 px-3 font-bold text-[#dfff73] hover:bg-[#dfff73]/[0.07] disabled:opacity-50"><RefreshCcw size={14} className={syncing?'animate-spin':''}/>{syncing?'Sincronizando…':'Sincronizar con servidor'}</button>
          </div>
          {syncFeedback&&<div role="status" className="mb-5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-4 py-3 text-xs text-slate-300">{syncFeedback}</div>}
          {error && <div className="mb-5 rounded-xl border border-red-500/20 bg-red-500/10 p-4 text-sm text-red-300">{error}</div>}
          {tab === 'Resumen' && <DashboardView dashboard={dashboard} events={events} matches={matches} setTab={setTab} openMatch={(m)=>{setSelectedMatch(m);setModal('match')}} onCreatePlayer={()=>setModal('player')} onCreateEvent={()=>setModal('event')}/>}
          {tab === 'Competiciones' && <CompetitionsView events={events.filter(e=>e.name.toLowerCase().includes(query.toLowerCase()))} hasEvents={events.length>0} players={players} onChanged={load} onCard={setCardMatch} onStartLive={startLiveMatch} onCreateEvent={()=>setModal('event')} onCreatePlayer={()=>setModal('player')}/>}
          {tab === 'Armar Partido' && <QuickMatchBuilder players={players} onCreatePlayer={()=>setModal('player')} onCreated={(match,direct)=>{void load();if(direct)startLiveMatch(match)}}/>}
          {tab === 'Cara a Cara' && <HeadToHeadView players={players} onCreatePlayer={()=>setModal('player')}/>}
          {tab === 'Temporadas' && <SeasonsView events={events} onChanged={load} onCreateEvent={()=>setModal('event')}/>}
          {tab === 'Equipo Balancer' && <TeamBalancer players={players} teams={teams} onChanged={load} onCreatePlayer={()=>setModal('player')}/>}
          {tab === 'Jugadores' && <PlayersView players={players.filter(p=>p.name.toLowerCase().includes(query.toLowerCase()))} hasPlayers={players.length>0} onChanged={load} onOpen={(p)=>setSelectedPlayer(p)} onEdit={p=>{setEditingPlayer(p);setModal('player')}} onCreate={()=>setModal('player')}/>}
          {tab === 'Partidos' && <MatchesView matches={matches} players={players} onOpen={(m)=>{setSelectedMatch(m);setModal('match')}} onLive={startLiveMatch} onCard={setCardMatch} onCreateMatch={()=>setModal('match')} onCreatePlayer={()=>setModal('player')} onBuildMatch={()=>setTab('Armar Partido')}/>}
          {tab === 'Copia de seguridad' && <BackupView onRestored={load}/>}
        </div>
      </main>

      {modal === 'event' && <EventModal onClose={()=>setModal(null)} onSaved={()=>{setModal(null);load()}}/>}
      {modal === 'player' && <PlayerModal player={editingPlayer} onClose={()=>{setModal(null);setEditingPlayer(null)}} onSaved={()=>{setModal(null);setEditingPlayer(null);load()}}/>}
      {modal === 'match' && <MatchModal match={selectedMatch} players={players} teams={teams} events={events} onStartLive={startLiveMatch} onClose={()=>{setModal(null);setSelectedMatch(null)}} onSaved={()=>{setModal(null);setSelectedMatch(null);load()}}/>}
      {selectedPlayer && <PlayerProfileModal player={selectedPlayer} onClose={()=>setSelectedPlayer(null)}/>}
      {cardMatch && <MatchCardModal match={cardMatch} onClose={()=>setCardMatch(null)}/>}
      {syncPlan&&<SyncConflictModal plan={syncPlan} choices={syncChoices} onChoose={(key,choice)=>setSyncChoices(current=>({...current,[key]:choice}))} onApply={()=>void manualSync(syncChoices)} onClose={()=>{setSyncPlan(null);setSyncChoices({})}} busy={syncing}/>}
      {liveMatch&&<LiveMatchScreen match={liveMatch} players={players} onCancel={()=>setLiveMatch(null)} onComplete={finished=>{setLiveMatch(null);setCardMatch(finished);void load()}}/>}
    </div>
  )
}

function PageTitle({ eyebrow, title, subtitle }: { eyebrow: string; title: string; subtitle?: string }) {
  return <div className="mb-7"><p className="mb-1 text-xs font-bold uppercase tracking-[.18em] text-[#dfff73]">{eyebrow}</p><h1 className="display text-3xl font-extrabold tracking-tight text-white">{title}</h1>{subtitle&&<p className="mt-2 text-sm text-slate-500">{subtitle}</p>}</div>
}

function DashboardView({ dashboard, events, matches, setTab, openMatch, onCreatePlayer, onCreateEvent }: {
  dashboard?:Dashboard
  events:EventRow[]
  matches:Match[]
  setTab:(t:Tab)=>void
  openMatch:(m:Match)=>void
  onCreatePlayer:()=>void
  onCreateEvent:()=>void
}) {
  const cards=[{label:'Jugadores',value:dashboard?.players??0,icon:Users,color:'text-violet-300 bg-violet-400/10'},{label:'Competiciones',value:dashboard?.events??0,icon:Trophy,color:'text-orange-300 bg-orange-400/10'},{label:'Partidos',value:dashboard?.matches??0,icon:Activity,color:'text-sky-300 bg-sky-400/10'},{label:'Finalizados',value:dashboard?.finished??0,icon:Check,color:'text-[#dfff73] bg-[#dfff73]/10'}]
  const upcoming=matches.filter(match=>match.status!=='FINALIZADO').slice(0,5)
  return <><PageTitle eyebrow="Centro de control" title="Resumen general" subtitle="Tu comunidad deportiva, de un vistazo"/>{!dashboard?.players&&<section className="card mb-4 flex flex-wrap items-center justify-between gap-3 border-[#dfff73]/15 p-4"><div><h2 className="text-sm font-extrabold">Empieza creando tu plantilla</h2><p className="mt-1 text-xs text-slate-500">Añade jugadores para formar equipos, competir y registrar resultados.</p></div><button onClick={onCreatePlayer} className="btn-primary min-h-11"><CirclePlus size={16}/>Crear primer jugador</button></section>}<section className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">{cards.map(({label,value,icon:Icon,color})=><div key={label} className="card p-5"><div className={`mb-5 grid h-10 w-10 place-items-center rounded-xl ${color}`}><Icon size={19}/></div><p className="display text-3xl font-extrabold">{value}</p><p className="mt-1 text-sm text-slate-500">{label}</p></div>)}</section>
    <section className="mt-5 grid gap-4 xl:grid-cols-[1.35fr_.65fr]"><div className="card p-5"><div className="mb-5 flex items-center justify-between"><h2 className="display font-extrabold">Competiciones activas</h2><button onClick={()=>setTab('Competiciones')} className="flex min-h-11 items-center gap-1 text-xs font-bold text-slate-500 hover:text-white">Ver todas <ChevronRight className="inline" size={14}/></button></div>{events.length? <div className="space-y-2">{events.map(e=><button key={e.id} onClick={()=>setTab('Competiciones')} className="flex w-full items-center justify-between rounded-xl border border-white/[0.055] bg-white/[0.025] p-4 text-left transition hover:border-[#dfff73]/30"><div className="flex items-center gap-3"><div className={`grid h-11 w-11 place-items-center rounded-xl ${e.sport==='PADEL'?'bg-violet-400/10 text-violet-300':'bg-sky-400/10 text-sky-300'}`}><Trophy size={18}/></div><div><p className="font-bold">{e.name}</p><p className="mt-1 text-xs text-slate-500">{e.format.split('_').join(' ')} · {e.team_count} equipos</p></div></div><span className="status-dot">{e.status}</span></button>)}</div>:<div className="rounded-xl border border-dashed border-white/10 p-4"><p className="text-sm font-bold">Todavía no hay competiciones</p><p className="mt-1 text-xs text-slate-500">Configura una temporada para empezar.</p><button onClick={onCreateEvent} className="btn-primary mt-3 min-h-11"><CirclePlus size={16}/>Crear competición</button></div>}</div>
    <div className="card p-5"><h2 className="display mb-5 font-extrabold">Próximos partidos</h2>{upcoming.length?<div className="space-y-2">{upcoming.map(m=><button key={m.id} onClick={()=>openMatch(m)} className="flex w-full items-center justify-between rounded-xl border border-white/[0.055] p-3 text-left hover:bg-white/[0.025]"><div><p className="text-sm font-bold">{m.home_name??'Por definir'} <span className="text-slate-600">vs</span> {m.away_name??'Por definir'}</p><p className="mt-1 text-xs text-slate-500">{m.round_name}</p></div><ChevronRight size={16} className="text-slate-600"/></button>)}</div>:<div className="rounded-xl border border-dashed border-white/10 p-4"><p className="text-sm font-bold">No hay partidos programados</p><p className="mt-1 text-xs text-slate-500">Arma equipos para iniciar tu primer encuentro.</p><button onClick={()=>setTab('Armar Partido')} className="btn-primary mt-3 min-h-11"><Zap size={16}/>Armar primer partido</button></div>}</div></section></>
}

function CompetitionsView({ events, hasEvents, players, onChanged, onCard, onStartLive, onCreateEvent, onCreatePlayer }: {
  events:EventRow[]
  hasEvents:boolean
  players:Player[]
  onChanged:()=>void
  onCard:(m:Match)=>void
  onStartLive:(match:Match)=>void
  onCreateEvent:()=>void
  onCreatePlayer:()=>void
}) {
  const [selected, setSelected] = useState<number|null>(null)
  const [detail, setDetail] = useState<any>(null)
  const [standings, setStandings] = useState<Standing[]>([])
  const [loading, setLoading] = useState(false)

  const openEvent = async (id:number) => {
    setSelected(id); setLoading(true)
    try { const [d,s]=await Promise.all([api<any>(`/events/${id}`),api<Standing[]>(`/events/${id}/standings`)]); setDetail(d);setStandings(s) } finally {setLoading(false)}
  }
  const generate = async () => {
    if (!selected) return
    await api(`/events/${selected}/generate-fixtures`,{method:'POST',body:JSON.stringify({event_id:selected})})
    await openEvent(selected);onChanged()
  }
  if (selected && detail) return <CompetitionDetail event={detail.event} detail={detail} standings={standings} players={players} loading={loading} onBack={()=>setSelected(null)} onGenerate={generate} onRefresh={()=>openEvent(selected)} onChanged={onChanged} onCard={onCard} onStartLive={onStartLive}/>
  return <><PageTitle eyebrow="Competición" title="Competiciones" subtitle="Ligas, eliminatorias y americanos"/>
    {events.length?<div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{events.map(e=><button key={e.id} onClick={()=>openEvent(e.id)} className="card group p-5 text-left transition hover:-translate-y-0.5 hover:border-[#dfff73]/25"><div className="flex justify-between"><div className={`grid h-12 w-12 place-items-center rounded-xl ${e.sport==='PADEL'?'bg-violet-400/10 text-violet-300':'bg-sky-400/10 text-sky-300'}`}><Trophy size={20}/></div><span className="status-dot">{e.status}</span></div><h3 className="display mt-5 text-xl font-extrabold">{e.name}</h3><p className="mt-1 text-sm text-slate-500">{e.sport==='PADEL'?'Pádel':'Fútbol 7'} · {e.format.split('_').join(' ')}</p><div className="mt-5 flex gap-5 border-t border-white/[0.06] pt-4 text-xs text-slate-400"><span><b className="text-white">{e.team_count}</b> equipos</span><span><b className="text-white">{e.match_count}</b> partidos</span></div></button>)}</div>
      :<section className="card grid place-items-center border-dashed p-8 text-center"><div><Trophy size={28} className="mx-auto mb-3 text-slate-600"/><h2 className="text-sm font-extrabold">{hasEvents?'No hay competiciones con ese nombre':'Todavía no hay competiciones'}</h2><p className="mt-2 text-xs text-slate-500">{hasEvents?'Prueba otra búsqueda.':'Crea una liga, eliminatoria o americano para configurar tu temporada.'}</p><div className="mt-4 flex flex-wrap justify-center gap-2">{!hasEvents&&<button onClick={onCreateEvent} className="btn-primary min-h-11"><CirclePlus size={16}/>Crear competición</button>}{!players.length&&<button onClick={onCreatePlayer} className="min-h-11 rounded-xl border border-white/10 px-4 text-sm font-bold text-slate-200"><Users size={16} className="mr-2 inline"/>Crear primer jugador</button>}</div></div></section>}
    {events.length>0&&!players.length&&<div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/15 bg-amber-300/[0.04] p-4"><p className="text-xs text-amber-100">Añade jugadores antes de formar equipos y generar calendarios.</p><button onClick={onCreatePlayer} className="min-h-11 rounded-lg border border-amber-200/20 px-3 text-xs font-bold text-amber-100">Crear primer jugador</button></div>}
  </>
}

function CompetitionDetail({ event, detail, standings, players, loading, onBack, onGenerate, onRefresh, onChanged, onCard, onStartLive }: { event:any; detail:any; standings:Standing[]; players:Player[]; loading:boolean; onBack:()=>void; onGenerate:()=>Promise<void>; onRefresh:()=>Promise<void>; onChanged:()=>void; onCard:(m:Match)=>void; onStartLive:(match:Match)=>void }) {
  const [acta, setActa] = useState<Match|null>(null)
  const matches:Match[]=detail.matches.map((m:any)=>({...m,sport:event.sport,home_name:m.home_name,away_name:m.away_name}))
  return <><button onClick={onBack} className="mb-5 flex min-h-11 items-center gap-2 text-sm font-bold text-slate-500 hover:text-white"><ArrowLeft size={16}/>Todas las competiciones</button><div className="mb-6 flex flex-wrap items-end justify-between gap-4"><PageTitle eyebrow={`${event.sport==='PADEL'?'Pádel':'Fútbol 7'} · ${event.format.split('_').join(' ')}`} title={event.name}/><button onClick={onGenerate} disabled={loading} className="btn-primary"><RefreshCcw size={16}/>Generar calendario</button></div>
    {event.format==='LIGA' && <><LeagueTable standings={standings}/><MatchList matches={matches} onOpen={setActa} onCard={onCard}/></>}
    {event.format==='ELIMINATORIA' && <Bracket matches={matches} onOpen={setActa}/>}
    {event.format==='AMERICANO_PADEL' && <Americano eventId={event.id} matches={matches} onOpen={setActa}/>}
    {acta&&<MatchModal match={acta} players={players} teams={detail.teams} events={[event]} onStartLive={onStartLive} onClose={()=>setActa(null)} onSaved={()=>{setActa(null);onRefresh();onChanged()}}/>}
  </>
}

function LeagueTable({ standings }: { standings:Standing[] }) {
  return <div className="card mb-5 overflow-x-auto"><div className="flex min-w-[720px] items-center justify-between px-5 py-4"><h2 className="display font-extrabold">Clasificación</h2><span className="text-xs text-slate-500">{standings.length} equipos</span></div><table className="min-w-[720px] w-full text-sm"><thead className="border-y border-white/[0.06] text-[10px] uppercase tracking-wider text-slate-600"><tr><th className="px-5 py-3 text-left">Pos</th><th className="px-3 py-3 text-left">Equipo</th>{['PJ','PG','PE','PP','GF','GC','Dif','Pts'].map(x=><th key={x} className="px-2 py-3 text-center">{x}</th>)}</tr></thead><tbody>{standings.map((row,i)=><tr key={row.team_id} className="border-b border-white/[0.04] last:border-0"><td className="px-5 py-3 font-extrabold text-slate-500">{i+1}</td><td className="px-3 py-3 font-bold">{row.name}</td><td className="td">{row.pj}</td><td className="td text-[#dfff73]">{row.pg}</td><td className="td">{row.pe}</td><td className="td">{row.pp}</td><td className="td">{row.gf}</td><td className="td">{row.gc}</td><td className="td">{row.dif>0?'+':''}{row.dif}</td><td className="td font-extrabold text-white">{row.puntos}</td></tr>)}</tbody></table></div>
}

function MatchList({ matches, onOpen, onCard }: { matches:Match[]; onOpen:(m:Match)=>void; onCard:(m:Match)=>void }) {
  return <div className="card p-5"><h2 className="display mb-4 font-extrabold">Calendario</h2><div className="grid gap-2 md:grid-cols-2">{matches.map(m=><div key={m.id} className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-white/[0.055] p-4"><button onClick={()=>onOpen(m)} className="min-w-0 flex-1 text-left"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-600">{m.round_name}</p><p className="mt-2 text-sm font-bold">{m.home_name??'Por definir'} <span className="text-slate-600">vs</span> {m.away_name??'Por definir'}</p></button>{m.status==='FINALIZADO'?<div className="ml-auto flex shrink-0 items-center gap-2"><b>{m.home_score}-{m.away_score}</b><button title="Compartir tarjeta" onClick={()=>onCard(m)} className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-[#dfff73] hover:bg-[#dfff73]/10"><Share2 size={15}/></button></div>:<span className="status-dot shrink-0">{m.status}</span>}</div>)}</div></div>
}

function Bracket({ matches, onOpen }: { matches:Match[]; onOpen:(m:Match)=>void }) {
  const quarter=matches.filter(m=>m.round_name==='Cuartos'); const semi=matches.filter(m=>m.round_name==='Semifinal')
  const columns=[quarter.length?quarter:[''],semi.length?semi:[''],[]].map(x=>Array.isArray(x)?x:[x])
  return <div className="card overflow-x-auto p-6"><h2 className="display mb-6 font-extrabold">Cuadro eliminatorio</h2><div className="flex min-w-[760px] items-center gap-8">{columns.map((round,i)=><div key={i} className="flex min-w-[220px] flex-1 flex-col justify-around gap-8">{round.map((m:any,j)=><div key={j||i}>{typeof m==='object'&&m.id?<button onClick={()=>onOpen(m)} className="w-full rounded-xl border border-white/[0.08] bg-white/[0.025] p-4 text-left hover:border-[#dfff73]/30"><p className="mb-3 text-[10px] font-bold text-slate-600">{m.round_name}</p><div className="flex justify-between border-b border-white/[0.05] pb-2"><span>{m.home_name??'Por definir'}</span><b>{m.status==='FINALIZADO'?m.home_score:'-'}</b></div><div className="mt-2 flex justify-between"><span>{m.away_name??'Por definir'}</span><b>{m.status==='FINALIZADO'?m.away_score:'-'}</b></div></button>:<div className="h-20 rounded-xl border border-dashed border-white/[0.08] p-4 text-xs text-slate-600">{i===2?'Final':'Esperando clasificados'}</div>}</div>)}</div>)}</div></div>
}

type IndividualStanding={player_id:number;name:string;points:number;played:number}
function Americano({ eventId,matches,onOpen }: { eventId:number;matches:Match[];onOpen:(m:Match)=>void }) {
  const [ranking,setRanking]=useState<IndividualStanding[]>([])
  const [loading,setLoading]=useState(true)
  const completedKey=matches.filter(match=>match.status==='FINALIZADO').map(match=>match.id).join(',')
  useEffect(()=>{
    let active=true
    setLoading(true)
    api<IndividualStanding[]>(`/events/${eventId}/individual-standings`)
      .then(rows=>{if(active)setRanking(rows)})
      .catch(()=>{if(active)setRanking([])})
      .finally(()=>{if(active)setLoading(false)})
    return ()=>{active=false}
  },[eventId,completedKey])
  const rotation=matches.length?matches:Array.from({length:3},(_,i)=>({id:-i-1,round_name:`Pista ${i+1}`,home_name:'Pareja A',away_name:'Pareja B',status:'PROGRAMADO',home_score:0,away_score:0}))
  return <div className="grid gap-5 lg:grid-cols-[1fr_320px]"><div className="card p-5"><h2 className="display mb-4 font-extrabold">Rotación por pistas</h2><div className="grid gap-3 sm:grid-cols-2">{rotation.map((m,i)=><button key={m.id??i} onClick={()=>m.id>0&&onOpen(m)} className="rounded-xl border border-white/[0.07] p-4 text-left"><p className="text-xs text-slate-500">{m.round_name}</p><p className="mt-3 font-bold">{m.home_name??'Pareja A'} <span className="text-slate-600">vs</span> {m.away_name??'Pareja B'}</p>{m.status==='FINALIZADO'&&<p className="mt-2 text-xs font-bold text-[#dfff73]">{m.home_score} — {m.away_score}</p>}</button>)}</div></div><div className="card p-5"><h2 className="display mb-4 font-extrabold">Puntos individuales</h2>{loading?<p className="text-xs text-slate-600">Cargando clasificación...</p>:ranking.length?ranking.map((p,i)=><div key={p.player_id} className="flex items-center justify-between border-b border-white/[0.05] py-3 last:border-0"><div className="flex items-center gap-3"><span className="w-5 text-xs font-bold text-slate-600">{i+1}</span><div><p className="text-sm font-semibold">{p.name}</p><p className="text-[10px] text-slate-600">{p.played} partidos</p></div></div><b className="text-[#dfff73]">{p.points}</b></div>):<p className="text-xs text-slate-600">Sin puntos registrados.</p>}</div></div>
}

function TeamBalancer({ players, teams, onChanged, onCreatePlayer }: { players:Player[]; teams:Team[]; onChanged:()=>void;onCreatePlayer:()=>void }) {
  const [sport,setSport]=useState<Sport>('FUTBOL7')
  const [selected,setSelected]=useState<number[]>([])
  const [groups,setGroups]=useState<Player[][]>([])
  const [selectedCard,setSelectedCard]=useState<{group:number;index:number}|null>(null)
  const [teamCount,setTeamCount]=useState(2)

  useEffect(()=>{ setSelected([]); setGroups([]); setTeamCount(sport==='FUTBOL7'?2:2) },[sport])
  const sportPlayers=players.filter(p=>p.preferred_sport===sport)

  const generate=()=>{
    const pool=sportPlayers.filter(p=>selected.includes(p.id))
    const effectiveTeamCount=sport==='PADEL'?Math.floor(pool.length/2):teamCount
    if(sport==='PADEL'&&(pool.length<4||pool.length%4!==0))return
    if(pool.length<effectiveTeamCount) return
    setGroups(balanceTeams(pool,effectiveTeamCount,sport))
  }

  const onDrop=(e:DragEvent,group:number)=>{
    e.preventDefault()
    const [sourceIndex,sourceGroup]=e.dataTransfer.getData('text/plain').split(':').map(Number)
    if(Number.isNaN(sourceIndex)||sourceGroup===group) return
    const next=groups.map(g=>[...g])
    const [player]=next[sourceGroup].splice(sourceIndex,1)
    next[group].push(player)
    setGroups(next)
  }
  const clickCard=(group:number,index:number)=>{
    if(!selectedCard){setSelectedCard({group,index});return}
    if(selectedCard.group===group&&selectedCard.index===index){setSelectedCard(null);return}
    const next=groups.map(g=>[...g])
    const [a]=next[selectedCard.group].splice(selectedCard.index,1)
    const [b]=next[group].splice(index,1)
    next[selectedCard.group].splice(selectedCard.index,0,b)
    next[group].splice(index,0,a)
    setGroups(next);setSelectedCard(null)
  }
  const confirm=async()=>{
    if(!groups.length)return
    for(let i=0;i<groups.length;i++){
      await api('/teams',{method:'POST',body:JSON.stringify({name:`Equipo ${i+1}`,sport,player_ids:groups[i].map(p=>p.id)})})
    }
    onChanged()
  }
  const average=(group:Player[])=>group.length?Math.round(group.reduce((sum,p)=>sum+p.elo,0)/group.length):0

  if(!players.length)return <><PageTitle eyebrow="Generador" title="Team Balancer" subtitle="Convocatoria equilibrada por nivel y posición"/><section className="card grid place-items-center border-dashed p-8 text-center"><div><Users size={30} className="mx-auto mb-3 text-slate-600"/><h2 className="text-sm font-extrabold">Añade jugadores para crear equipos</h2><p className="mt-2 text-xs text-slate-500">Cuando tengas una plantilla podrás convocar y equilibrar los equipos.</p><button onClick={onCreatePlayer} className="btn-primary mt-4 min-h-11"><CirclePlus size={16}/>Crear primer jugador</button></div></section></>

  return <><PageTitle eyebrow="Generador" title="Team Balancer" subtitle="Convocatoria equilibrada por nivel y posición"/><div className="grid gap-5 xl:grid-cols-[320px_1fr]"><aside className="card h-fit p-5"><div className="mb-5 flex rounded-xl bg-black/20 p-1">{(['FUTBOL7','PADEL'] as Sport[]).map(s=><button key={s} onClick={()=>setSport(s)} className={`min-h-11 flex-1 rounded-lg text-xs font-bold ${sport===s?'bg-[#dfff73] text-[#10130b]':'text-slate-500'}`}>{s==='FUTBOL7'?'Fútbol 7':'Pádel'}</button>)}</div>{sport==='FUTBOL7'?<label className="field mb-4">Número de equipos<select value={teamCount} onChange={e=>setTeamCount(Number(e.target.value))}><option value={2}>2 equipos</option><option value={3}>3 equipos</option><option value={4}>4 equipos</option></select></label>:<p className="mb-4 text-xs text-slate-500">Se formará una pareja por cada 2 convocados (4, 8 o 12 jugadores).</p>}<div className="mb-4 flex items-center justify-between"><span className="text-sm font-bold">Convocados</span><span className="text-xs text-slate-500">{selected.length} seleccionados</span></div>  <div className="max-h-[420px] space-y-1 overflow-y-auto pr-1">{sportPlayers.map(p=><button key={p.id} onClick={()=>setSelected(v=>v.includes(p.id)?v.filter(id=>id!==p.id):[...v,p.id])} className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition ${selected.includes(p.id)?'bg-[#dfff73]/10':'hover:bg-white/[0.03]'}`}><span className={`grid h-5 w-5 place-items-center rounded-md border ${selected.includes(p.id)?'border-[#dfff73] bg-[#dfff73] text-[#10130b]':'border-slate-700'}`}>{selected.includes(p.id)&&<Check size={13}/>}</span><div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{p.name}</p><p className="text-[10px] text-slate-500">{p.position??'Sin posición'}</p></div><b className="text-xs text-slate-400">{p.elo}</b></button>)}{!sportPlayers.length&&<p className="py-8 text-center text-xs text-slate-600">No hay jugadores de este deporte en la plantilla.</p>}</div><button onClick={generate} disabled={sport==='PADEL'?(selected.length<4||selected.length%4!==0):selected.length<teamCount} className="btn-primary mt-5 w-full justify-center"><Zap size={16}/>Generar equipos</button></aside>
    <section><div className="mb-4 flex items-center justify-between"><div><p className="text-xs font-bold text-slate-500">EQUIPOS GENERADOS</p><p className="mt-1 text-sm text-slate-400">{groups.length?`${groups.length} equipos · Diferencia: ${Math.max(...groups.map(average))-Math.min(...groups.map(average))} ELO`:'Selecciona convocados y genera la distribución'}</p></div>{groups.length>0&&<button onClick={confirm} className="btn-primary"><Check size={16}/>Confirmar</button>}</div>{groups.length?<div className={`grid gap-4 ${groups.length===2?'md:grid-cols-2':groups.length<=4?'md:grid-cols-2 xl:grid-cols-4':'md:grid-cols-3'}`}>{groups.map((group,i)=><div key={i} onDragOver={e=>e.preventDefault()} onDrop={e=>onDrop(e,i)} className="min-h-[280px] rounded-2xl border border-white/[0.07] bg-white/[0.025] p-4"><div className="mb-4 flex items-center justify-between"><div><p className="text-[10px] font-bold uppercase tracking-wider text-slate-600">Equipo {i+1}</p><p className="mt-1 text-xs text-slate-400">Media <b className="text-[#dfff73]">{average(group)}</b></p></div><div className="grid h-9 w-9 place-items-center rounded-lg bg-white/[0.05] text-xs font-bold">{group.length}</div></div><div className="space-y-2">{group.map((p,j)=><div key={p.id} draggable onDragStart={e=>e.dataTransfer.setData('text/plain',`${j}:${i}`)} onClick={()=>clickCard(i,j)} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition ${selectedCard?.group===i&&selectedCard.index===j?'border-[#dfff73] bg-[#dfff73]/10':'border-white/[0.06] bg-[#0d1016] hover:border-white/[0.14]'}`}><GripVertical size={14} className="text-slate-700"/><div className="grid h-8 w-8 place-items-center rounded-full bg-slate-800 text-[10px] font-bold">{p.name.split(' ').map(n=>n[0]).join('').slice(0,2)}</div><div className="min-w-0 flex-1"><p className="truncate text-sm font-bold">{p.name}</p><p className="text-[10px] text-slate-500">{p.position??(sport==='PADEL'?'Pádel':'Fútbol 7')}</p></div><b className="text-xs text-[#dfff73]">{p.elo}</b></div>)}</div></div>)}</div>:<div className="grid min-h-[320px] place-items-center rounded-2xl border border-dashed border-white/[0.08] text-center"><div><Users size={28} className="mx-auto mb-3 text-slate-700"/><p className="text-sm font-bold text-slate-400">Los equipos aparecerán aquí</p><p className="mt-1 text-xs text-slate-600">Puedes intercambiar jugadores por clic o arrastre</p></div></div>}</section></div></>
}

function QuickMatchBuilder({players,onCreatePlayer,onCreated}:{players:Player[];onCreatePlayer:()=>void;onCreated:(match:Match,direct:boolean)=>void}) {
    const [sport,setSport]=useState<Sport>('FUTBOL7')
    const [selected,setSelected]=useState<number[]>([])
    const [convocationLoading,setConvocationLoading]=useState(true)
    const [groups,setGroups]=useState<Player[][]>([])
    const [picked,setPicked]=useState<{team:number;index:number}|null>(null)
    const [error,setError]=useState('')
    const [saving,setSaving]=useState(false)
    const available=players.filter(player=>player.preferred_sport===sport)
    useEffect(()=>{
      let active=true
      setConvocationLoading(true)
      getTodayConvocation(sport)
        .then(ids=>{
          if(active)setSelected(ids.filter(id=>players.some(player=>player.id===id&&player.preferred_sport===sport)))
        })
        .catch(err=>{if(active)setError(err instanceof Error?err.message:'No se pudo recuperar la convocatoria local')})
        .finally(()=>{if(active)setConvocationLoading(false)})
      return()=>{active=false}
    },[sport,players])
    const quickCounts=sport==='PADEL'?[4]:[10,12,14].filter(count=>count<=available.length)
    if(sport==='FUTBOL7'&&!quickCounts.length) {
      const fallback=Math.floor(Math.min(14,available.length)/2)*2
      if(fallback>=4)quickCounts.push(fallback)
    }
    const average=(team:Player[])=>team.length?Math.round(team.reduce((sum,player)=>sum+player.elo,0)/team.length):0
    const canGenerate=!convocationLoading&&(sport==='PADEL'
      ?selected.length===4
      :selected.length>=4&&selected.length<=14&&selected.length%2===0)

    const generate=async(ids=selected)=>{
      const pool=available.filter(player=>ids.includes(player.id))
      setError('')
      try {
        await saveTodayConvocation(sport,ids)
        if(sport==='PADEL'&&pool.length!==4)throw new Error('Selecciona exactamente 4 jugadores para formar dos parejas.')
        if(sport==='FUTBOL7'&&(pool.length<4||pool.length>14||pool.length%2!==0)) {
          throw new Error('Selecciona un número par de 4 a 14 jugadores.')
        }
        setGroups(balanceTeams(pool,2,sport))
        setPicked(null)
      } catch(err) {
        setGroups([])
        setError(err instanceof Error?err.message:'No se pudieron equilibrar los equipos.')
      }
    }
    const changeSport=(next:Sport)=>{setSport(next);setConvocationLoading(true);setSelected([]);setGroups([]);setPicked(null);setError('')}
    const togglePlayer=(id:number)=>{
      if(groups.length)setGroups([])
      const next=selected.includes(id)?selected.filter(value=>value!==id):[...selected,id]
      setSelected(next)
      void saveTodayConvocation(sport,next).catch(err=>setError(err instanceof Error?err.message:'No se pudo guardar la convocatoria local'))
    }
    const selectQuick=(count:number)=> {
      const ids=available.slice(0,count).map(player=>player.id)
      setSelected(ids)
      void generate(ids)
    }
    const clearConvocation=async()=>{
      try{
        await clearTodayConvocation(sport)
        setSelected([]);setGroups([]);setPicked(null);setError('')
      }catch(err){setError(err instanceof Error?err.message:'No se pudo borrar la convocatoria local')}
    }
    const swap=(team:number,index:number)=>{
      if(!picked){setPicked({team,index});return}
      if(picked.team===team&&picked.index===index){setPicked(null);return}
      const next=groups.map(group=>[...group])
      const first=next[picked.team][picked.index]
      const second=next[team][index]
      if(!first||!second){setPicked(null);return}
      next[picked.team][picked.index]=second
      next[team][index]=first
      setGroups(next);setPicked(null)
    }
    const save=async(direct:boolean)=>{
      if(groups.length!==2)return
      setSaving(true);setError('')
      try{
        const match=await api<Match>('/quick-match',{
          method:'POST',
          body:JSON.stringify({
            sport,round_name:'Partido semanal',
            home_player_ids:groups[0].map(player=>player.id),
            away_player_ids:groups[1].map(player=>player.id),
          }),
        })
        onCreated({...match,sport},direct)
        if(!direct){setGroups([]);setSelected([])}
      }catch(err){setError(err instanceof Error?err.message:'No se pudo guardar el encuentro')}
      finally{setSaving(false)}
    }

    if(!players.length)return <><PageTitle eyebrow="Partido semanal" title="Armar Partido" subtitle="Convoca, equilibra por ELO y arranca la pachanga en unos toques."/><section className="card grid place-items-center border-dashed p-8 text-center"><div><Users size={30} className="mx-auto mb-3 text-slate-600"/><h2 className="text-sm font-extrabold">Primero crea tu plantilla</h2><p className="mt-2 text-xs text-slate-500">Añade jugadores para poder formar dos equipos y empezar un partido en directo.</p><button onClick={onCreatePlayer} className="btn-primary mt-4 min-h-11"><CirclePlus size={16}/>Crear primer jugador</button></div></section></>

    return <><PageTitle eyebrow="Partido semanal" title="Armar Partido" subtitle="Convoca, equilibra por ELO y arranca la pachanga en unos toques."/>
      <div className="grid min-w-0 gap-4 xl:grid-cols-[350px_minmax(0,1fr)]">
        <section className="card min-w-0 p-4 sm:p-5">
          <div className="mb-4 grid grid-cols-2 gap-2">{(['FUTBOL7','PADEL'] as Sport[]).map(value=><button key={value} onClick={()=>changeSport(value)} className={`min-h-11 rounded-xl text-xs font-extrabold ${sport===value?'bg-[#dfff73] text-[#10130b]':'border border-white/10 text-slate-400'}`}>{value==='FUTBOL7'?'Fútbol 7':'Pádel'}</button>)}</div>
          <div className="mb-3 flex flex-wrap gap-2">
            {quickCounts.map(count=><button key={count} disabled={convocationLoading||available.length<count} onClick={()=>selectQuick(count)} className="min-h-11 rounded-lg border border-white/10 px-2.5 text-[11px] font-bold text-slate-300 disabled:opacity-40">{sport==='PADEL'?'Convocar 4':`Convocar ${count}`}</button>)}
          </div>
          <div className="mb-2 flex items-center justify-between gap-2"><div><h2 className="text-sm font-extrabold">Convocatoria de hoy</h2><p className="mt-1 text-[10px] text-slate-500">{selected.length} confirmados · guardada en este dispositivo</p>{sport==='PADEL'&&<p className="mt-1 text-[10px] text-slate-600">Los confirmados se distribuirán en parejas equilibradas.</p>}</div><button onClick={()=>void clearConvocation()} disabled={convocationLoading||!selected.length} className="min-h-11 rounded-lg px-2 text-[10px] font-bold text-slate-500 hover:text-white disabled:opacity-40">Vaciar</button></div>
          <div className="max-h-[45vh] space-y-1 overflow-y-auto overscroll-contain pr-1 sm:max-h-[520px]">
            {available.map(player=><button key={player.id} aria-pressed={selected.includes(player.id)} disabled={convocationLoading} onClick={()=>togglePlayer(player.id)} className={`flex min-h-12 w-full min-w-0 items-center gap-2 rounded-xl px-2 text-left disabled:opacity-50 ${selected.includes(player.id)?'bg-[#dfff73]/10':'hover:bg-white/[0.04]'}`}>
              <span className={`grid h-5 w-5 shrink-0 place-items-center rounded border ${selected.includes(player.id)?'border-[#dfff73] bg-[#dfff73] text-[#10130b]':'border-slate-700'}`}>{selected.includes(player.id)&&<Check size={13}/>}</span>
              <span className="min-w-0 flex-1 truncate text-xs font-bold">{player.name}</span><span className="shrink-0 text-[10px] text-slate-500">{player.position??'—'}</span><b className="w-6 shrink-0 text-right text-xs text-[#dfff73]">{player.elo}</b>
            </button>)}
            {!available.length&&<p className="py-8 text-center text-xs text-slate-600">No hay jugadores de este deporte.</p>}
          </div>
          <button onClick={()=>void generate()} disabled={!canGenerate} className="btn-primary mt-4 min-h-12 w-full justify-center"><Zap size={16}/>{convocationLoading?'Recuperando convocatoria…':'Equilibrar confirmados'}</button>
        </section>
        <section className="min-w-0">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div><p className="text-[10px] font-black uppercase tracking-wider text-slate-500">Propuesta por ELO</p><p className="mt-1 text-xs text-slate-400">{groups.length===2?`Diferencia de medias: ${Math.abs(average(groups[0])-average(groups[1]))}`:'Selecciona una convocatoria para generar la propuesta.'}</p></div>
            {groups.length===2&&<div className="flex w-full gap-2 sm:w-auto"><button disabled={saving} onClick={()=>void save(false)} className="min-h-11 flex-1 rounded-xl border border-white/10 px-3 text-xs font-extrabold text-slate-300 sm:flex-none">Guardar partido</button><button disabled={saving} onClick={()=>void save(true)} className="btn-primary min-h-11 flex-1 justify-center px-3 text-xs sm:flex-none"><Timer size={15}/>{saving?'Preparando…':'Iniciar en directo'}</button></div>}
          </div>
          {groups.length===2?<div className="grid min-w-0 gap-3 sm:grid-cols-2">
            {groups.map((group,index)=><div key={index} className="min-w-0 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-3 sm:p-4">
              <div className="mb-3 flex items-center justify-between gap-2"><h2 className="truncate text-sm font-extrabold">{index===0?'Equipo Local':'Equipo Visitante'}</h2><span className="shrink-0 rounded-lg bg-[#dfff73]/10 px-2 py-1 text-[10px] text-[#dfff73]">Media {average(group)}</span></div>
              <div className="space-y-2">{group.map((player,playerIndex)=><button key={player.id} onClick={()=>swap(index,playerIndex)} className={`flex min-h-12 w-full min-w-0 items-center gap-2 rounded-xl border px-2 ${picked?.team===index&&picked.index===playerIndex?'border-[#dfff73] bg-[#dfff73]/10':'border-white/[0.06] bg-[#0d1016]'}`}><span className="min-w-0 flex-1 truncate text-left text-xs font-bold">{player.name}</span><span className="shrink-0 text-[10px] text-slate-500">{player.position??''}</span><b className="shrink-0 text-xs text-[#dfff73]">{player.elo}</b></button>)}</div>
            </div>)}
          </div>:<div className="grid min-h-60 place-items-center rounded-2xl border border-dashed border-white/10 px-5 text-center"><div><Users className="mx-auto mb-3 text-slate-600"/><p className="text-sm font-bold text-slate-400">Los equipos equilibrados aparecerán aquí</p><p className="mt-1 text-xs text-slate-600">Toca un jugador y después otro para intercambiarlos.</p></div></div>}
          {error&&<p role="alert" className="mt-3 rounded-xl border border-red-400/20 bg-red-400/[0.06] p-3 text-xs text-red-200">{error}</p>}
        </section>
      </div>
    </>
}

type HeadToHeadStats={played:number;wins:number;draws:number;losses:number;for:number;against:number}
type HeadToHeadData={together:HeadToHeadStats;against:HeadToHeadStats;recent:Array<{match_id:number;round_name:string;played_at:string|null;outcome:'W'|'D'|'L';for:number;against:number;sport_score:string|null}>}

function HeadToHeadView({players,onCreatePlayer}:{players:Player[];onCreatePlayer:()=>void}) {
    const [sport,setSport]=useState<Sport>('PADEL')
    const [mode,setMode]=useState<'players'|'pairs'>('players')
    const [ids,setIds]=useState<number[]>([0,0,0,0])
    const [data,setData]=useState<HeadToHeadData|null>(null)
    const [error,setError]=useState('')
    const [loading,setLoading]=useState(false)
    const candidates=players.filter(player=>player.preferred_sport===sport)
    useEffect(()=>{
      const count=mode==='players'?2:4
      const selected=ids.slice(0,count)
      if(selected.some(id=>!id)||new Set(selected).size!==selected.length){setData(null);setLoading(false);setError('');return}
      let active=true
      setLoading(true);setError('')
      const left=selected.slice(0,mode==='players'?1:2).join(',')
      const right=selected.slice(mode==='players'?1:2).join(',')
      api<HeadToHeadData>(`/head-to-head?left=${left}&right=${right}`).then(result=>{if(active)setData(result)})
        .catch(err=>{if(active)setError(err instanceof Error?err.message:'No se pudo calcular el cara a cara')})
        .finally(()=>{if(active)setLoading(false)})
      return ()=>{active=false}
    },[ids,mode])
    const choose=(index:number,value:string)=>setIds(current=>current.map((id,i)=>i===index?Number(value):id))
    const resetSport=(value:Sport)=>{setSport(value);setIds([0,0,0,0]);setData(null)}
    const stats=(label:string,value:HeadToHeadStats)=><div key={label} className="card min-w-0 p-4"><div className="mb-3 flex items-center justify-between gap-2"><h3 className="truncate text-sm font-extrabold">{label}</h3><span className="shrink-0 text-[10px] text-slate-500">{value.played} partidos</span></div><div className="grid grid-cols-3 gap-1 text-center"><HeadStat label="V" value={value.wins}/><HeadStat label="E" value={value.draws}/><HeadStat label="D" value={value.losses}/></div><p className="mt-3 text-center text-xs text-slate-500">A favor <b className="text-white">{value.for}</b><span className="px-2 text-slate-700">·</span>En contra <b className="text-white">{value.against}</b></p></div>
    if(!players.length)return <><PageTitle eyebrow="Estadísticas" title="Cara a Cara" subtitle="Compara resultados históricos de jugadores y parejas habituales."/><section className="card grid place-items-center border-dashed p-8 text-center"><div><Swords size={30} className="mx-auto mb-3 text-slate-600"/><h2 className="text-sm font-extrabold">Aún no hay jugadores que comparar</h2><p className="mt-2 text-xs text-slate-500">Crea jugadores y registra partidos para consultar sus enfrentamientos.</p><button onClick={onCreatePlayer} className="btn-primary mt-4 min-h-11"><CirclePlus size={16}/>Crear primer jugador</button></div></section></>
    return <><PageTitle eyebrow="Estadísticas" title="Cara a Cara" subtitle="Compara resultados históricos de jugadores y parejas habituales."/>
      <section className="card mb-4 min-w-0 p-4 sm:p-5">
        <div className="mb-4 grid grid-cols-2 gap-2 sm:flex">{(['FUTBOL7','PADEL'] as Sport[]).map(value=><button key={value} onClick={()=>resetSport(value)} className={`min-h-10 rounded-lg px-3 text-xs font-extrabold ${sport===value?'bg-[#dfff73] text-[#10130b]':'border border-white/10 text-slate-400'}`}>{value==='PADEL'?'Pádel':'Fútbol 7'}</button>)}{(['players','pairs'] as const).map(value=><button key={value} onClick={()=>{setMode(value);setIds([0,0,0,0])}} className={`min-h-10 rounded-lg px-3 text-xs font-extrabold ${mode===value?'bg-white/10 text-white':'text-slate-500'}`}>{value==='players'?'Dos jugadores':'Dos parejas'}</button>)}</div>
        {!candidates.length?<div className="rounded-xl border border-dashed border-white/10 p-4 text-center text-xs text-slate-500">Aún no hay jugadores de {sport==='PADEL'?'pádel':'Fútbol 7'} en la plantilla. Puedes cambiar el deporte o crear más jugadores.</div>:<div className="grid min-w-0 gap-3 sm:grid-cols-2">
          {Array.from({length:mode==='players'?2:4},(_,index)=><label key={index} className="field min-w-0">{mode==='players'?(index===0?'Jugador A':'Jugador B'):(index<2?'Pareja A · jugador':'Pareja B · jugador')}<select value={ids[index]||''} onChange={event=>choose(index,event.target.value)}><option value="">Seleccionar jugador</option>{candidates.map(player=><option key={player.id} value={player.id}>{player.name} · ELO {player.elo}</option>)}</select></label>)}
        </div>}
        {error&&<p role="alert" className="mt-3 text-xs text-red-300">{error}</p>}
      </section>
      {loading?<div className="card p-5 text-center text-xs text-slate-500">Calculando historial…</div>:data?<><div className="grid min-w-0 gap-3 sm:grid-cols-2">{stats('Como rivales',data.against)}{stats('Juntos en el mismo equipo',data.together)}</div><section className="card mt-4 min-w-0 p-4"><h2 className="mb-3 text-sm font-extrabold">Últimos cruces</h2>{data.recent.length?<div className="space-y-2">{data.recent.map(row=><div key={row.match_id} className="flex min-w-0 items-center gap-2 rounded-lg bg-black/15 px-3 py-3"><span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md text-[10px] font-black ${row.outcome==='W'?'bg-[#dfff73] text-[#10130b]':row.outcome==='L'?'bg-red-400/10 text-red-300':'bg-white/10 text-slate-300'}`}>{row.outcome}</span><span className="min-w-0 flex-1 truncate text-xs text-slate-400">{row.round_name}</span><b className="shrink-0 text-xs">{row.for}–{row.against}</b></div>)}</div>:<p className="py-4 text-center text-xs text-slate-600">Aún no hay partidos compartidos o enfrentamientos finalizados.</p>}</section></>:<div className="rounded-2xl border border-dashed border-white/10 p-8 text-center text-xs text-slate-500">Selecciona los participantes para ver las estadísticas.</div>}
    </>
}

function HeadStat({label,value}:{label:string;value:number}) {
    return <div><p className="text-[9px] font-bold text-slate-600">{label}</p><p className="mt-1 text-lg font-black text-[#dfff73]">{value}</p></div>
}

function SeasonsView({events,onChanged,onCreateEvent}:{events:EventRow[];onChanged:()=>void;onCreateEvent:()=>void}) {
    const [archives,setArchives]=useState<Array<{
      id:string;source_event_id:number;name:string;sport:Sport;format:string;started_at:string;ended_at:string;
      podium:Array<{rank:number;team_id:number;name:string;points:number;goal_difference:number}>;next_event_id:number|null
    }>>([])
    const [selectedEvent,setSelectedEvent]=useState<number|null>(null)
    const [detail,setDetail]=useState<any>(null)
    const [standings,setStandings]=useState<Standing[]>([])
    const [selectedArchive,setSelectedArchive]=useState<string|null>(null)
    const [newName,setNewName]=useState('')
    const [eloReset,setEloReset]=useState<'keep'|'soft'>('keep')
    const [error,setError]=useState('')
    const [busy,setBusy]=useState(false)
    const refresh=async()=>{
      const rows=await api<typeof archives>('/seasons')
      setArchives(rows)
    }
    useEffect(()=>{void refresh().catch(err=>setError(err instanceof Error?err.message:'No se pudieron cargar las temporadas'))},[])
    useEffect(()=>{
      let active=true
      if(!selectedEvent){setDetail(null);setStandings([]);return}
      void Promise.all([api<any>(`/events/${selectedEvent}`),api<Standing[]>(`/events/${selectedEvent}/standings`)])
        .then(([eventDetail,table])=>{if(active){setDetail(eventDetail);setStandings(table)}})
        .catch(err=>{if(active)setError(err instanceof Error?err.message:'No se pudo cargar la clasificación')})
      return()=>{active=false}
    },[selectedEvent])
    const readyToArchive=!!detail?.matches?.length&&detail.matches.every((match:Match)=>match.status==='FINALIZADO')
    const archive=async()=>{
      if(!selectedEvent||!readyToArchive)return
      setBusy(true);setError('')
      try{
        const event=events.find(row=>row.id===selectedEvent)
        await api('/seasons/archive',{method:'POST',body:JSON.stringify({event_id:selectedEvent,name:event?.name})})
        setSelectedEvent(null);setDetail(null);await refresh();onChanged()
      }catch(err){setError(err instanceof Error?err.message:'No se pudo archivar la temporada')}
      finally{setBusy(false)}
    }
    const start=async(archiveId:string)=>{
      setBusy(true);setError('')
      try{
        await api('/seasons/start',{method:'POST',body:JSON.stringify({archive_id:archiveId,name:newName,elo_reset:eloReset})})
        setSelectedArchive(null);setNewName('');await refresh();onChanged()
      }catch(err){setError(err instanceof Error?err.message:'No se pudo iniciar la temporada')}
      finally{setBusy(false)}
    }
    return <><PageTitle eyebrow="Historial competitivo" title="Temporadas" subtitle="Cierra competiciones completadas, conserva el podio y prepara el siguiente ciclo."/>
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <section className="card min-w-0 p-4 sm:p-5"><div className="mb-4 flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-[#dfff73]/10 text-[#dfff73]"><CalendarRange size={19}/></span><div><h2 className="text-sm font-extrabold">Cerrar temporada</h2><p className="text-xs text-slate-500">Solo se archiva cuando todos los partidos tienen acta final.</p></div></div>
          {events.some(event=>event.status==='ACTIVO')?<label className="field">Competición activa<select value={selectedEvent??''} onChange={event=>setSelectedEvent(event.target.value?Number(event.target.value):null)}><option value="">Seleccionar competición</option>{events.filter(event=>event.status==='ACTIVO').map(event=><option key={event.id} value={event.id}>{event.name}</option>)}</select></label>:<div className="rounded-xl border border-dashed border-white/10 p-4"><p className="text-sm font-bold">No hay temporadas activas</p><p className="mt-1 text-xs text-slate-500">Crea una competición para empezar un nuevo ciclo.</p><button onClick={onCreateEvent} className="btn-primary mt-3 min-h-11"><CirclePlus size={16}/>Crear competición</button></div>}
          {selectedEvent&&detail&&<><div className="mt-3 rounded-xl border border-white/[0.06] p-3"><p className="text-xs text-slate-400">{detail.matches.filter((match:Match)=>match.status==='FINALIZADO').length} / {detail.matches.length} partidos finalizados</p>{standings.slice(0,3).map((row,index)=><div key={row.team_id} className="mt-2 flex min-w-0 items-center gap-2 text-xs"><b className="w-5 shrink-0 text-[#dfff73]">{index+1}.</b><span className="min-w-0 flex-1 truncate">{row.name}</span><span className="shrink-0 text-slate-500">{row.puntos} pts</span></div>)}</div><button disabled={!readyToArchive||busy} onClick={()=>void archive()} className="btn-primary mt-3 min-h-11 w-full justify-center disabled:opacity-40"><Medal size={16}/>{busy?'Archivando…':'Archivar podio y cerrar'}</button>{!readyToArchive&&<p className="mt-2 text-[10px] text-amber-200/70">Completa primero todos los partidos de esta competición.</p>}</>}
        </section>
        <section className="card min-w-0 p-4 sm:p-5"><h2 className="mb-1 text-sm font-extrabold">Temporadas archivadas</h2><p className="mb-4 text-xs text-slate-500">El podio y la clasificación quedan guardados en este dispositivo.</p>
          {archives.length?<div className="space-y-3">{archives.map(archive=><article key={archive.id} className="min-w-0 rounded-xl border border-white/[0.07] p-3"><div className="flex min-w-0 items-start justify-between gap-2"><div className="min-w-0"><h3 className="truncate text-sm font-bold">{archive.name}</h3><p className="mt-1 text-[10px] text-slate-500">{archive.sport==='PADEL'?'Pádel':'Fútbol 7'} · {new Date(archive.ended_at).toLocaleDateString('es-ES')}</p></div><Medal className="shrink-0 text-[#dfff73]" size={17}/></div><div className="mt-3 space-y-1">{archive.podium.map(row=><p key={row.rank} className="flex min-w-0 items-center gap-2 text-xs"><span className="w-5 shrink-0 text-slate-600">{row.rank}.</span><span className="min-w-0 flex-1 truncate">{row.name}</span><span className="shrink-0 text-slate-500">{row.points} pts</span></p>)}</div>
            {archive.next_event_id?<p className="mt-3 text-[10px] font-bold text-emerald-300">Nueva temporada iniciada</p>:selectedArchive===archive.id?<div className="mt-3 space-y-3"><label className="field">Nombre<input value={newName} onChange={event=>setNewName(event.target.value)} placeholder={`${archive.name} · nueva temporada`}/></label><label className="field">ELO<select value={eloReset} onChange={event=>setEloReset(event.target.value as 'keep'|'soft')}><option value="keep">Mantener ELO actual</option><option value="soft">Soft reset hacia 100</option></select></label><p className="text-[10px] leading-4 text-slate-500">El soft reset conserva el 25% de la distancia de cada jugador respecto a 100; el historial no se borra.</p><div className="flex gap-2"><button disabled={busy||newName.trim().length<2} onClick={()=>void start(archive.id)} className="btn-primary min-h-10 flex-1 justify-center text-xs">{busy?'Iniciando…':'Empezar temporada'}</button><button onClick={()=>setSelectedArchive(null)} className="min-h-10 rounded-lg border border-white/10 px-3 text-xs">Cancelar</button></div></div>:<button onClick={()=>{setSelectedArchive(archive.id);setNewName(`${archive.name} · nueva temporada`)}} className="mt-3 min-h-10 w-full rounded-lg border border-[#dfff73]/20 text-xs font-bold text-[#dfff73]">Empezar nueva temporada</button>}
          </article>)}</div>:<div className="rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-slate-600">Todavía no hay temporadas archivadas.</div>}
        </section>
      </div>
      {error&&<p role="alert" className="mt-4 rounded-xl border border-red-400/20 bg-red-400/[0.06] p-3 text-xs text-red-200">{error}</p>}
    </>
}

function PlayersView({ players,hasPlayers,onChanged,onOpen,onEdit,onCreate }: { players:Player[];hasPlayers:boolean;onChanged:()=>void;onOpen:(p:Player)=>void;onEdit:(p:Player)=>void;onCreate:()=>void }) {
  const remove=async(id:number)=>{if(confirm('¿Eliminar jugador?')){await api(`/players/${id}`,{method:'DELETE'});onChanged()}}
  if(!players.length)return <><PageTitle eyebrow="Plantilla" title="Jugadores" subtitle="ELO, deporte y posición preferida"/><section className="card grid place-items-center border-dashed p-8 text-center"><div><Users size={30} className="mx-auto mb-3 text-slate-600"/><h2 className="text-sm font-extrabold">{hasPlayers?'No hay jugadores que coincidan':'Tu plantilla está vacía'}</h2><p className="mt-2 text-xs text-slate-500">{hasPlayers?'Prueba otra búsqueda.':'Crea el primer perfil para empezar a formar equipos y registrar estadísticas.'}</p>{!hasPlayers&&<button onClick={onCreate} className="btn-primary mt-4 min-h-11"><CirclePlus size={16}/>Crear primer jugador</button>}</div></section></>
  return <><PageTitle eyebrow="Plantilla" title="Jugadores" subtitle="ELO, deporte y posición preferida"/><div className="card overflow-x-auto"><table className="w-full min-w-[700px] text-left"><thead className="border-b border-white/[0.06] text-[10px] uppercase tracking-wider text-slate-600"><tr><th className="px-5 py-4">Jugador</th><th className="px-5 py-4">Deporte</th><th className="px-5 py-4">Posición / lado</th><th className="px-5 py-4 text-right">ELO</th><th className="px-5 py-4"></th></tr></thead><tbody>{players.map(p=><tr key={p.id} className="border-b border-white/[0.04] last:border-0"><td className="px-5 py-4"><button onClick={()=>onOpen(p)} className="flex items-center gap-3 text-left"><div className="grid h-10 w-10 place-items-center rounded-full bg-white/[0.06] text-xs font-extrabold text-[#dfff73]">{p.name.split(' ').map(n=>n[0]).join('').slice(0,2)}</div><div><b className="hover:text-[#dfff73]">{p.name}</b>{p.nickname&&<p className="text-xs text-slate-600">"{p.nickname}"</p>}</div></button></td><td className="px-5 py-4 text-sm">{p.preferred_sport==='PADEL'?'Pádel':'Fútbol 7'}</td><td className="px-5 py-4 text-sm text-slate-500">{p.position??'—'}</td><td className="px-5 py-4 text-right"><span className="rounded-lg bg-[#dfff73]/10 px-2.5 py-1.5 font-extrabold text-[#dfff73]">{p.elo}</span></td><td className="px-5 py-4 text-right"><div className="flex justify-end gap-2"><button aria-label={`Editar ${p.name}`} onClick={()=>onEdit(p)} className="grid h-10 w-10 place-items-center rounded-lg text-slate-500 hover:bg-white/[0.06] hover:text-[#dfff73]"><Pencil size={16}/></button><button aria-label={`Eliminar ${p.name}`} onClick={()=>remove(p.id)} className="grid h-10 w-10 place-items-center rounded-lg text-slate-600 hover:bg-red-500/10 hover:text-red-400"><X size={16}/></button></div></td></tr>)}</tbody></table></div></>
}

function MatchesView({ matches,players,onOpen,onLive,onCard,onCreateMatch,onCreatePlayer,onBuildMatch }: {
  matches:Match[]
  players:Player[]
  onOpen:(m:Match)=>void
  onLive:(m:Match)=>void
  onCard:(m:Match)=>void
  onCreateMatch:()=>void
  onCreatePlayer:()=>void
  onBuildMatch:()=>void
}) {
  const [sportFilter,setSportFilter]=useState<'ALL'|Sport>('ALL')
  const [playerFilter,setPlayerFilter]=useState('ALL')
  const [search,setSearch]=useState('')
  const query=search.trim().toLocaleLowerCase('es')
  const selectedPlayer=playerFilter==='ALL'?null:Number(playerFilter)
  const filtered=matches.filter(match=>{
    if(sportFilter!=='ALL'&&match.sport!==sportFilter)return false
    if(selectedPlayer!==null&&!match.home_player_ids?.includes(selectedPlayer)&&!match.away_player_ids?.includes(selectedPlayer))return false
    if(!query)return true
    const participantNames=[...(match.home_player_ids??[]),...(match.away_player_ids??[])]
      .map(id=>players.find(player=>player.id===id)?.name??'')
    return [match.home_name,match.away_name,match.event_name,match.round_name,...participantNames]
      .some(value=>value?.toLocaleLowerCase('es').includes(query))
  })
  const completed=filtered.filter(match=>match.status==='FINALIZADO')
  const playerResults=selectedPlayer===null?[]:completed.map(match=>{
    const isHome=match.home_player_ids?.includes(selectedPlayer)??false
    return {
      outcome:match.home_score===match.away_score?'E':
        (isHome?match.home_score>match.away_score:match.away_score>match.home_score)?'V':'D',
      for:isHome?match.home_score:match.away_score,
      against:isHome?match.away_score:match.home_score,
    }
  })
  const summary=selectedPlayer===null
    ?[
      ['Finalizados',completed.length],
      ['Victoria local',completed.filter(match=>match.home_score>match.away_score).length],
      ['Empates',completed.filter(match=>match.home_score===match.away_score).length],
      ['Victoria visitante',completed.filter(match=>match.away_score>match.home_score).length],
    ] as Array<[string,number]>
    :[
      ['PJ',playerResults.length],
      ['Victorias',playerResults.filter(result=>result.outcome==='V').length],
      ['Empates',playerResults.filter(result=>result.outcome==='E').length],
      ['Derrotas',playerResults.filter(result=>result.outcome==='D').length],
      ['A favor',playerResults.reduce((sum,result)=>sum+result.for,0)],
      ['En contra',playerResults.reduce((sum,result)=>sum+result.against,0)],
    ] as Array<[string,number]>
  if(!matches.length)return <><PageTitle eyebrow="Calendario" title="Partidos" subtitle="Historial, actas, resultados y estadísticas"/><section className="card grid place-items-center border-dashed p-8 text-center"><div><Volleyball size={30} className="mx-auto mb-3 text-slate-600"/><h2 className="text-sm font-extrabold">Todavía no hay partidos</h2><p className="mt-2 text-xs text-slate-500">{players.length?'Equilibra una convocatoria para crear tu primer encuentro o programa un partido.':'Crea jugadores antes de formar equipos y empezar en directo.'}</p><div className="mt-4 flex flex-wrap justify-center gap-2">{players.length?<><button onClick={onBuildMatch} className="btn-primary min-h-11"><Zap size={16}/>Armar e iniciar partido</button><button onClick={onCreateMatch} className="min-h-11 rounded-xl border border-white/10 px-4 text-sm font-bold">Programar partido</button></>:<button onClick={onCreatePlayer} className="btn-primary min-h-11"><CirclePlus size={16}/>Crear primer jugador</button>}</div></div></section></>
  return <><PageTitle eyebrow="Calendario" title="Partidos" subtitle="Historial, actas, resultados y estadísticas"/>
    <section aria-label="Filtros de partidos" className="card mb-4 grid min-w-0 gap-3 p-4 sm:grid-cols-3">
      <label className="field text-xs">Deporte<select aria-label="Filtrar por deporte" className="min-h-11" value={sportFilter} onChange={event=>setSportFilter(event.target.value as 'ALL'|Sport)}><option value="ALL">Todos los deportes</option><option value="FUTBOL7">Fútbol 7</option><option value="PADEL">Pádel</option></select></label>
      <label className="field text-xs">Jugador<select aria-label="Filtrar por jugador" className="min-h-11" value={playerFilter} onChange={event=>setPlayerFilter(event.target.value)}><option value="ALL">Todos los jugadores</option>{players.map(player=><option key={player.id} value={player.id}>{player.name}</option>)}</select></label>
      <label className="field text-xs">Búsqueda<input aria-label="Buscar partidos" className="min-h-11" value={search} onChange={event=>setSearch(event.target.value)} placeholder="Equipo, evento, ronda o jugador"/></label>
    </section>
    <section aria-label="Estadísticas del historial" className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">{summary.map(([label,value])=><div key={label} className="card min-w-0 p-3"><p className="truncate text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</p><p className="mt-2 text-xl font-black text-white">{value}</p></div>)}</section>
    <p className="mb-3 text-xs text-slate-500">Mostrando {filtered.length} de {matches.length} partidos · {completed.length} finalizados</p>
    <div className="grid min-w-0 gap-3">{filtered.map(m=><div key={m.id} className="card flex min-w-0 items-center justify-between gap-3 p-3 sm:p-5"><button onClick={()=>onOpen(m)} className="min-w-0 flex-1 text-left"><p className="text-[10px] font-bold uppercase tracking-wider text-slate-600">{m.round_name} · {m.event_name??'Partido suelto'}</p><h3 className="mt-2 truncate text-sm font-bold sm:text-base">{m.home_name??'Por definir'} <span className="mx-1 text-slate-600">vs</span> {m.away_name??'Visitante'}</h3></button><div className="ml-auto flex shrink-0 items-center gap-2">{m.status==='FINALIZADO'?<><b className="text-lg sm:text-xl">{m.home_score}-{m.away_score}</b><button aria-label="Compartir tarjeta" onClick={()=>onCard(m)} className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-[#dfff73]/15 bg-[#dfff73]/10 text-[#dfff73]"><Share2 size={16}/></button></>:<><span className="hidden status-dot sm:inline-flex">{m.status}</span><button aria-label={`Iniciar ${m.home_name??'partido'} en directo`} onClick={()=>onLive(m)} className="flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-lg bg-[#dfff73] px-3 text-xs font-extrabold text-[#10130b]"><Timer size={15}/><span className="hidden sm:inline">Directo</span></button></>}</div></div>)}
      {!filtered.length&&<div className="card p-8 text-center text-sm text-slate-500">No hay partidos que coincidan con esos filtros.</div>}
    </div>
  </>
}

function ModalShell({ title, subtitle, onClose, children }: { title:string;subtitle:string;onClose:()=>void;children:ReactNode }) {
  return <div className="modal-overlay fixed inset-0 z-[60] grid place-items-center overflow-y-auto bg-black/70 backdrop-blur-sm" onMouseDown={onClose}><div onMouseDown={e=>e.stopPropagation()} className="my-4 w-full max-w-2xl rounded-2xl border border-white/[0.08] bg-[#11141a] p-5 shadow-2xl sm:p-6"><div className="flex justify-between gap-4"><div><h2 className="display text-xl font-extrabold">{title}</h2><p className="mt-1 text-sm text-slate-500">{subtitle}</p></div><button onClick={onClose} className="modal-close shrink-0 text-slate-500 hover:text-white" aria-label="Cerrar"><X size={20}/></button></div>{children}</div></div>
}

function EventModal({ onClose,onSaved }: { onClose:()=>void;onSaved:()=>void }) {
  const [name,setName]=useState('');const [sport,setSport]=useState<Sport>('PADEL');const [format,setFormat]=useState('LIGA');const [saving,setSaving]=useState(false)
  const submit=async(e:FormEvent)=>{e.preventDefault();setSaving(true);try{await api('/events',{method:'POST',body:JSON.stringify({name,sport,format,status:'ACTIVO'})});onSaved()}catch(err){alert(err instanceof Error?err.message:'Error')}finally{setSaving(false)}}
  return <ModalShell title="Nueva competición" subtitle="Configura el formato de juego" onClose={onClose}><form onSubmit={submit} className="mt-6 space-y-4"><label className="field">Nombre<input required value={name} onChange={e=>setName(e.target.value)} placeholder="Ej. Copa Viernes"/></label><div className="grid gap-4 sm:grid-cols-2"><label className="field">Deporte<select value={sport} onChange={e=>setSport(e.target.value as Sport)}><option value="PADEL">Pádel</option><option value="FUTBOL7">Fútbol 7</option></select></label><label className="field">Formato<select value={format} onChange={e=>setFormat(e.target.value)}><option value="LIGA">Liga</option><option value="ELIMINATORIA">Eliminatoria</option><option value="AMERICANO_PADEL" disabled={sport==='FUTBOL7'}>Americano Pádel</option></select></label></div><button disabled={saving} className="btn-primary w-full justify-center py-3">{saving?'Guardando...':'Crear competición'}</button></form></ModalShell>
}

function PlayerModal({ player,onClose,onSaved }: { player:Player|null;onClose:()=>void;onSaved:()=>void }) {
  const [name,setName]=useState(player?.name??'');const [nickname,setNickname]=useState(player?.nickname??'');const [sport,setSport]=useState<Sport>(player?.preferred_sport??'PADEL');const [elo,setElo]=useState(String(player?.elo??75));const [position,setPosition]=useState(player?.position??'');const [saving,setSaving]=useState(false)
  const submit=async(e:FormEvent)=>{e.preventDefault();setSaving(true);try{const payload={name,nickname:nickname||null,preferred_sport:sport,elo:Number(elo),position:position||null};await api(player?`/players/${player.id}`:'/players',{method:player?'PUT':'POST',body:JSON.stringify(payload)});onSaved()}catch(err){alert(err instanceof Error?err.message:'Error')}finally{setSaving(false)}}
  return <ModalShell title={player?'Editar jugador':'Nuevo jugador'} subtitle={player?'Actualiza los datos de la plantilla':'Añade un perfil a la plantilla'} onClose={onClose}><form onSubmit={submit} className="mt-6 grid gap-4 sm:grid-cols-2"><label className="field sm:col-span-2">Nombre<input required value={name} onChange={e=>setName(e.target.value)} placeholder="Nombre completo"/></label><label className="field">Apodo<input value={nickname} onChange={e=>setNickname(e.target.value)} placeholder='Ej. "El Muralla"'/></label><label className="field">ELO<input type="number" min="1" max="100" value={elo} onChange={e=>setElo(e.target.value)}/></label><label className="field">Deporte<select value={sport} onChange={e=>setSport(e.target.value as Sport)}><option value="PADEL">Pádel</option><option value="FUTBOL7">Fútbol 7</option></select></label><label className="field">Posición / lado<input value={position} onChange={e=>setPosition(e.target.value)} placeholder={sport==='PADEL'?'Drive / Revés':'Portero / Defensa / Medio / Delantero'}/></label><button disabled={saving} className="btn-primary sm:col-span-2 justify-center py-3">{saving?'Guardando...':player?'Guardar cambios':'Crear jugador'}</button></form></ModalShell>
}

function MatchModal({ match,players,teams,events,onClose,onSaved,onStartLive }: { match:Match|null;players:Player[];teams:Team[]|any[];events:EventRow[]|any[];onClose:()=>void;onSaved:()=>void;onStartLive:(match:Match)=>void }) {
  const [round,setRound]=useState(match?.round_name??'Jornada 1')
  const [eventId,setEventId]=useState(String(match?.event_id??events[0]?.id??''))
  const [home,setHome]=useState(String(match?.home_team_id??teams[0]?.id??''))
  const [away,setAway]=useState(String(match?.away_team_id??teams[1]?.id??''))
  const [homeScore,setHomeScore]=useState(String(match?.home_score??0))
  const [awayScore,setAwayScore]=useState(String(match?.away_score??0))
  const [sportScore,setSportScore]=useState(match?.sport_score??'')
  const [mvp,setMvp]=useState(String(match?.mvp_player_id??''))
  const [stats,setStats]=useState<Record<number,{goals:number;assists:number;points:number}>>({})
  const [saving,setSaving]=useState(false)

  const submit=async(e:FormEvent)=>{
    e.preventDefault();setSaving(true)
    try{
      if(match){
        const resultStats=players.filter(p=>Object.prototype.hasOwnProperty.call(stats,p.id)).map(p=>({player_id:p.id,goals:stats[p.id]?.goals??0,assists:stats[p.id]?.assists??0,yellow_cards:0,red_cards:0,points_won:stats[p.id]?.points??0}))
        await api(`/matches/${match.id}/result`,{method:'POST',body:JSON.stringify({home_score:Number(homeScore),away_score:Number(awayScore),sport_score:sportScore||null,mvp_player_id:mvp?Number(mvp):null,stats:resultStats})})
      }else{
        await api('/matches',{method:'POST',body:JSON.stringify({event_id:eventId?Number(eventId):null,round_name:round,home_team_id:home?Number(home):null,away_team_id:away?Number(away):null,status:'PROGRAMADO'})})
      }
      onSaved()
    }catch(err){alert(err instanceof Error?err.message:'Error')}
    finally{setSaving(false)}
  }
  const setStat=(id:number,field:'goals'|'assists'|'points',value:number)=>setStats(s=>({...s,[id]:{...{goals:0,assists:0,points:0},...s[id],[field]:Math.max(0,value)}}))
  return <ModalShell title={match?'Registrar acta':'Nuevo partido'} subtitle={match?'Resultado, estadísticas y MVP':'Programa un encuentro'} onClose={onClose}><form onSubmit={submit} className="mt-6 space-y-5">
    {!match&&<div className="grid gap-4 sm:grid-cols-2"><label className="field">Ronda<input required value={round} onChange={e=>setRound(e.target.value)}/></label><label className="field">Competición<select value={eventId} onChange={e=>setEventId(e.target.value)}><option value="">Partido suelto</option>{events.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label><label className="field">Local<select value={home} onChange={e=>setHome(e.target.value)}><option value="">Por definir</option>{teams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label><label className="field">Visitante<select value={away} onChange={e=>setAway(e.target.value)}><option value="">Por definir</option>{teams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</select></label></div>}
    {match&&<><div className="rounded-xl border border-white/[0.07] bg-black/10 p-4"><div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-center"><div><p className="mb-3 text-xs font-bold text-slate-500">LOCAL</p><b>{match.home_name??'Por definir'}</b></div><div className="flex items-center gap-2"><input aria-label="Marcador local" type="number" min="0" value={homeScore} onChange={e=>setHomeScore(e.target.value)} className="score-input"/><span className="text-slate-600">—</span><input aria-label="Marcador visitante" type="number" min="0" value={awayScore} onChange={e=>setAwayScore(e.target.value)} className="score-input"/></div><div><p className="mb-3 text-xs font-bold text-slate-500">VISITANTE</p><b>{match.away_name??'Por definir'}</b></div></div></div><div className="grid gap-4 sm:grid-cols-2"><label className="field">Marcador deportivo<input value={sportScore} onChange={e=>setSportScore(e.target.value)} placeholder="Ej. 6-3, 6-4"/></label><label className="field">Jugador MVP<select value={mvp} onChange={e=>setMvp(e.target.value)}><option value="">Seleccionar MVP</option>{players.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div><div><p className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-500">Estadísticas individuales</p><div className="max-h-48 space-y-1 overflow-y-auto">{players.map(p=><div key={p.id} className="grid grid-cols-[1fr_58px_58px_58px] items-center gap-2 rounded-lg px-2 py-2 hover:bg-white/[0.025]"><span className="truncate text-sm font-semibold">{p.name}</span><label className="text-center text-[9px] text-slate-600">Goles<input type="number" min="0" value={stats[p.id]?.goals??0} onChange={e=>setStat(p.id,'goals',Number(e.target.value))} className="stat-input"/></label><label className="text-center text-[9px] text-slate-600">Asist.<input type="number" min="0" value={stats[p.id]?.assists??0} onChange={e=>setStat(p.id,'assists',Number(e.target.value))} className="stat-input"/></label><label className="text-center text-[9px] text-slate-600">Puntos<input type="number" min="0" value={stats[p.id]?.points??0} onChange={e=>setStat(p.id,'points',Number(e.target.value))} className="stat-input"/></label></div>)}</div></div></>}
    <div className="grid gap-3 sm:grid-cols-2"><button disabled={saving} className="btn-primary min-h-12 w-full justify-center py-3">{saving?'Guardando...':match?'Guardar resultado y actualizar ELO':'Crear partido'}</button>{match&&match.status!=='FINALIZADO'&&<button type="button" onClick={()=>onStartLive(match)} className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#dfff73]/25 px-4 text-sm font-extrabold text-[#dfff73]"><Timer size={17}/>Abrir partido en directo</button>}</div>
  </form></ModalShell>
}

type PlayerProfile = {
  player:Player
  summary:{played:number;wins:number;draws:number;losses:number;winRate:number;recent:('W'|'L'|'D')[]}
  history:{match:number;date:string;elo:number;outcome:'W'|'L'|'D';round:string}[]
  bestPartner:{name:string;rate:number;matches:number}|null
  nemesis:{name:string;rate:number;matches:number}|null
  badges:Array<{id:string;name:string;description:string}>
}

type PlayerMatchStat={match_id:number;player_id:number;goals:number;assists:number;yellow_cards:number;red_cards:number;points_won:number}

function PlayerProfileModal({ player,onClose }: { player:Player;onClose:()=>void }) {
  const [profile,setProfile]=useState<PlayerProfile|null>(null)
  const [playerStats,setPlayerStats]=useState<PlayerMatchStat[]>([])
  const [statsError,setStatsError]=useState('')
  const [loading,setLoading]=useState(true)
  useEffect(()=>{
    let active=true
    setLoading(true);setProfile(null);setPlayerStats([]);setStatsError('')
    const profileRequest=api<PlayerProfile>(`/players/${player.id}/profile`)
      .then(data=>{if(active)setProfile(data)})
      .catch(()=>{if(active)setProfile(null)})
    const statsRequest=api<PlayerMatchStat[]>('/match-stats')
      .then(rows=>{if(active)setPlayerStats(rows)})
      .catch(err=>{if(active)setStatsError(err instanceof Error?err.message:'No se pudieron cargar las estadísticas acumuladas')})
    void Promise.all([profileRequest,statsRequest]).finally(()=>{if(active)setLoading(false)})
    return ()=>{active=false}
  },[player.id])
  const data=profile?.history.map((point,index)=>({index:index+1,elo:point.elo,label:point.round}))
  const totals=calculatePlayerStatTotals(player.id,profile?.history.map(point=>point.match)??[],playerStats)
  const streak=summarizeCurrentStreak(profile?.history.map(point=>point.outcome)??[])
  const streakWord=streak.outcome==='W'?'victoria':streak.outcome==='L'?'derrota':'empate'
  const streakText=streak.length?`${streak.length} ${streakWord}${streak.length===1?'':'s'}`:'Sin encuentros'
  return <ModalShell title={player.name} subtitle={`${player.nickname?`“${player.nickname}” · `:''}${player.preferred_sport==='PADEL'?'Pádel':'Fútbol 7'}`} onClose={onClose}>
    {loading?<div className="grid h-80 place-items-center text-sm text-slate-500">Calculando estadísticas...</div>:profile?<div className="mt-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <ProfileStat label="Partidos" value={String(profile.summary.played)}/>
        <ProfileStat label="Victorias" value={String(profile.summary.wins)}/>
        <ProfileStat label="Empates" value={String(profile.summary.draws)}/>
        <ProfileStat label="Derrotas" value={String(profile.summary.losses)}/>
        <ProfileStat label="% victorias" value={`${profile.summary.winRate}%`}/>
        <ProfileStat label="Racha actual" value={streakText}/>
        <ProfileStat label="ELO actual" value={String(profile.player.elo)} accent/>
        <ProfileStat label="Posición" value={player.position??'—'} />
      </div>
      <section className="mt-4"><h3 className="mb-2 text-[10px] font-black uppercase tracking-wider text-slate-500">Estadísticas acumuladas</h3><div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        <ProfileStat label="Goles" value={String(totals.goals)}/>
        <ProfileStat label="Asistencias" value={String(totals.assists)}/>
        <ProfileStat label="Amarillas" value={String(totals.yellowCards)}/>
        <ProfileStat label="Rojas" value={String(totals.redCards)}/>
        <ProfileStat label="Puntos" value={String(totals.points)}/>
      </div>{statsError&&<p role="status" className="mt-2 text-[10px] text-amber-200">{statsError}</p>}</section>
      {profile.badges.length>0&&<div className="mt-4"><p className="mb-2 text-[10px] font-black uppercase tracking-wider text-slate-500">Insignias</p><div className="flex flex-wrap gap-2">{profile.badges.map(badge=><span key={badge.id} title={badge.description} className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[#dfff73]/15 bg-[#dfff73]/[0.06] px-3 py-1.5 text-[10px] font-bold text-[#dfff73]"><Medal size={12}/><span className="truncate">{badge.name}</span></span>)}</div></div>}
      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_260px]">
        <div className="card p-4"><div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-extrabold">Evolución de ELO</h3><TrendingUp size={16} className="text-[#dfff73]"/></div>{data?.length?<div className="h-56"><Suspense fallback={<div className="grid h-full place-items-center text-xs text-slate-600">Cargando gráfico...</div>}><PlayerEloChart data={data}/></Suspense></div>:<div className="grid h-56 place-items-center text-xs text-slate-600">Sin partidos suficientes para mostrar evolución</div>}</div>
        <div className="card p-4"><h3 className="mb-4 text-sm font-extrabold">Últimos partidos <span className="font-normal text-slate-500">(V / D / E)</span></h3><div className="flex gap-2">{profile.summary.recent.length?profile.summary.recent.map((r,i)=><div key={i} aria-label={r==='W'?'Victoria':r==='L'?'Derrota':'Empate'} className={`grid h-9 w-9 place-items-center rounded-lg text-xs font-black ${r==='W'?'bg-[#dfff73] text-[#10130b]':r==='L'?'bg-red-500/15 text-red-300':'bg-slate-500/15 text-slate-300'}`}>{r==='W'?'V':r==='L'?'D':'E'}</div>):<span className="text-xs text-slate-600">Sin encuentros</span>}</div><div className="mt-5 space-y-3 border-t border-white/[0.06] pt-4"><div><p className="text-[10px] font-bold uppercase text-slate-600">Mejor socio</p><p className="mt-1 text-sm font-bold">{profile.bestPartner?profile.bestPartner.name:'Sin datos'}</p>{profile.bestPartner&&<p className="text-xs text-[#dfff73]">{profile.bestPartner.rate}% victorias · {profile.bestPartner.matches} juntos</p>}</div><div><p className="text-[10px] font-bold uppercase text-slate-600">Bestia negra</p><p className="mt-1 text-sm font-bold">{profile.nemesis?profile.nemesis.name:'Sin datos'}</p>{profile.nemesis&&<p className="text-xs text-red-300">{profile.nemesis.rate}% derrotas · {profile.nemesis.matches} encuentros</p>}</div></div></div>
      </div>
    </div>:<div className="grid h-80 place-items-center text-sm text-slate-600">No hay estadísticas disponibles.</div>}
  </ModalShell>
}

function ProfileStat({ label,value,accent=false }: { label:string;value:string;accent?:boolean }) {
  return <div className="card p-3"><p className="text-[9px] font-bold uppercase tracking-wider text-slate-600">{label}</p><p className={`mt-2 truncate text-lg font-extrabold ${accent?'text-[#dfff73]':'text-white'}`}>{value}</p></div>
}

function MatchCardModal({ match,onClose }: { match:Match;onClose:()=>void }) {
  const cardRef=useRef<HTMLDivElement>(null)
  const [feedback,setFeedback]=useState('')
  const [busy,setBusy]=useState(false)
  const [mvpName,setMvpName]=useState('Sin MVP')
  const [mvpBadges,setMvpBadges]=useState<Array<{id:string;name:string}>>([])
  const [highlights,setHighlights]=useState<Array<{name:string;goals:number;assists:number;points:number}>>([])
  const [summaryInput,setSummaryInput]=useState<MatchSummaryInput|null>(null)
  const [summaryText,setSummaryText]=useState('')
  const [showSummaryText,setShowSummaryText]=useState(false)

  useEffect(()=>{
    let active=true
    const profileRequest=match.mvp_player_id
      ?api<{badges:Array<{id:string;name:string}>}>(`/players/${match.mvp_player_id}/profile`).catch(()=>({badges:[]}))
      :Promise.resolve({badges:[]})
    Promise.all([
      api<Player[]>('/players'),
      api<any[]>('/match-stats'),
      profileRequest,
      localDb.eloHistory.where('match_id').equals(match.id).toArray(),
      localDb.liveEvents.where('match_id').equals(match.id).toArray(),
    ]).then(([players,stats,profile,eloChanges,liveEvents])=>{
      if(!active)return
      const mvp=players.find(p=>p.id===match.mvp_player_id)
      setMvpName(mvp?.name??'Sin MVP')
      setMvpBadges(profile.badges.slice(0,2))
      const forMatch=stats.filter((stat:any)=>stat.match_id===match.id)
      const topHighlights=forMatch.sort((a,b)=>(b.goals+b.assists+b.points_won)-(a.goals+a.assists+a.points_won))
        .slice(0,3).map((stat:any)=>({
          name:stat.player_name,goals:stat.goals,assists:stat.assists,points:stat.points_won,
        }))
      setHighlights(topHighlights)
      const playersById=new Map(players.map(player=>[player.id,player.name]))
      setSummaryInput({
        sport:match.sport==='FUTBOL7'?'FUTBOL7':'PADEL',
        homeName:match.home_name??'Local',
        awayName:match.away_name??'Visitante',
        homeScore:match.home_score,
        awayScore:match.away_score,
        sportScore:match.sport_score,
        eventName:match.event_name,
        roundName:match.round_name,
        mvpName:mvp?.name??'Sin MVP',
        highlights:topHighlights,
        events:liveEvents.map(event=>({
          kind:event.kind,side:event.side,
          playerName:event.player_id===null?null:playersById.get(event.player_id)??null,
          elapsedSeconds:event.elapsed_seconds,
        })),
        eloChanges:eloChanges.map(change=>({
          name:playersById.get(change.player_id)??'Jugador',
          delta:change.delta,
          eloBefore:change.elo_before,
          eloAfter:change.elo_after,
        })),
      })
    }).catch(err=>{
      if(active)setFeedback(err instanceof Error?`No se pudo preparar el resumen: ${err.message}`:'No se pudo preparar el resumen.')
    })
    return ()=>{active=false}
  },[match])

  const copyWhatsAppSummary=async()=>{
    if(!summaryInput){setFeedback('El resumen todavía se está preparando.');return}
    const text=formatWhatsAppMatchSummary(summaryInput)
    setBusy(true);setFeedback('');setSummaryText(text);setShowSummaryText(false)
    try {
      if(isNativePlatform()){
        await shareNativeText('Resumen MatchDay Pro',text)
        setFeedback('Resumen listo para compartir por WhatsApp.')
      }else if(navigator.clipboard?.writeText){
        await navigator.clipboard.writeText(text)
        setFeedback('Resumen copiado. Pégalo en WhatsApp.')
      }else if(navigator.share){
        await navigator.share({title:'Resumen MatchDay Pro',text})
        setFeedback('Resumen compartido correctamente.')
      }else{
        setShowSummaryText(true)
        setFeedback('No se pudo acceder al portapapeles. Selecciona y copia el texto mostrado.')
      }
    }catch(err){
      if(err instanceof DOMException&&err.name==='AbortError')setFeedback('Compartir cancelado.')
      else{
        setShowSummaryText(true)
        setFeedback('No se pudo copiar automáticamente. Selecciona y copia el texto mostrado.')
      }
    }finally{setBusy(false)}
  }

  const capture=async()=>{if(!cardRef.current)throw new Error('No se pudo preparar la tarjeta');const {toPng}=await import('html-to-image');return toPng(cardRef.current,{width:1080,height:1350,pixelRatio:1,cacheBust:true,style:{transform:'none',transformOrigin:'top left'}})}
  const download=async()=>{
    setBusy(true);setFeedback('')
    try{
      const url=await capture()
      if(isNativePlatform()){
        await shareNativeFile({
          filename:`matchday-${match.id}.png`,
          data:url.slice(url.indexOf(',')+1),
          encoding:'base64',
          title:'Guardar MatchDay Card',
          text:`${match.home_name??'Local'} ${match.home_score} — ${match.away_score} ${match.away_name??'Visitante'}`,
        })
        setFeedback('Tarjeta preparada. Elige dónde compartirla o guardarla.')
        return
      }
      const link=document.createElement('a');link.download=`matchday-${match.id}.png`;link.href=url;link.click()
      setFeedback('PNG descargada correctamente')
    }catch{setFeedback('No se pudo generar la imagen. Inténtalo de nuevo.')}
    finally{setBusy(false)}
  }
  const copy=async()=>{
    setBusy(true);setFeedback('')
    try{
      if(!navigator.clipboard||!window.ClipboardItem){setFeedback('Tu navegador no permite copiar imágenes: se usará descarga directa');await download();return}
      const {toBlob}=await import('html-to-image')
      const blob=await toBlob(cardRef.current!,{width:1080,height:1350,pixelRatio:1,cacheBust:true,style:{transform:'none',transformOrigin:'top left'}})
      if(!blob)throw new Error('Blob vacío')
      await navigator.clipboard.write([new ClipboardItem({'image/png':blob})])
      setFeedback('Imagen copiada al portapapeles')
    }catch{
      setFeedback('El navegador bloqueó el portapapeles: descargando PNG')
      try{await download()}catch{}
    }finally{setBusy(false)}
  }
  const share=async()=>{
    setBusy(true);setFeedback('')
    try {
      if(isNativePlatform()){
        const url=await capture()
        await shareNativeFile({
          filename:`matchday-${match.id}.png`,
          data:url.slice(url.indexOf(',')+1),
          encoding:'base64',
          title:'MatchDay Pro',
          text:`${match.home_name??'Local'} ${match.home_score} — ${match.away_score} ${match.away_name??'Visitante'}`,
        })
        setFeedback('Tarjeta compartida.')
        return
      }
      if (!navigator.share) {
        setFeedback('Compartir no está disponible en este navegador; se ofrece la copia o descarga.')
        await copy()
        return
      }
      const {toBlob}=await import('html-to-image')
      const blob=await toBlob(cardRef.current!,{width:1080,height:1350,pixelRatio:1,cacheBust:true,style:{transform:'none',transformOrigin:'top left'}})
      if(!blob)throw new Error('No se pudo generar la imagen')
      const file=new File([blob],`matchday-${match.id}.png`,{type:'image/png'})
      const shareData={files:[file],title:'MatchDay Pro',text:`${match.home_name??'Local'} ${match.home_score} — ${match.away_score} ${match.away_name??'Visitante'}`}
      if(navigator.canShare&&!navigator.canShare({files:[file]})){
        setFeedback('Este navegador no admite compartir imágenes directamente; prueba copiar o descargar.')
        await copy()
        return
      }
      await navigator.share(shareData)
      setFeedback('Tarjeta compartida correctamente.')
    } catch(err) {
      if(err instanceof DOMException&&err.name==='AbortError') {
        setFeedback('Compartir cancelado.')
      } else if(isNativePlatform()) {
        setFeedback('No se pudo abrir la hoja nativa de compartir.')
      } else {
        setFeedback('No se pudo compartir directamente; descargando la tarjeta.')
        await download()
      }
    } finally {setBusy(false)}
  }

  const dateValue=match.played_at??match.created_at
  const date=new Date(dateValue??Date.now()).toLocaleDateString('es-ES',{day:'2-digit',month:'long',year:'numeric'})
  return <ModalShell title="Compartir Match Card" subtitle="Formato vertical 1080 × 1350 px" onClose={onClose}>
    <div className="mt-5 grid gap-5 lg:grid-cols-[346px_1fr]">
      <div className="match-card-preview mx-auto overflow-hidden rounded-xl border border-white/[0.08]">
        <div ref={cardRef} style={{width:1080,height:1350}} className="match-card-canvas relative overflow-hidden bg-[#0a0d12] text-white" >
          <div className="absolute inset-0" style={{background:'radial-gradient(circle at 78% 18%,rgba(223,255,115,.18),transparent 22%),linear-gradient(145deg,#171b22 0%,#090b0f 68%)'}}/>
          <div className="absolute left-0 top-0 h-[18px] w-full bg-[#dfff73]"/>
          <div className="relative px-[78px] pt-[98px]">
            <div className="flex items-center justify-between"><div><p style={{fontSize:34}} className="font-black tracking-[.18em] text-[#dfff73]">MATCHDAY</p><p style={{fontSize:18}} className="mt-2 font-bold tracking-[.45em] text-slate-400">PRO</p></div><div className="text-right"><p className="font-black tracking-[.2em] text-[#dfff73]" style={{fontSize:19}}>{match.sport==='PADEL'?'PÁDEL':'FÚTBOL 7'}</p><p className="mt-2 rounded-full border border-white/10 px-8 py-4" style={{fontSize:22}}>{match.event_name??'PARTIDO FINAL'}</p></div></div>
            <div className="mt-[130px] grid grid-cols-[1fr_210px_1fr] items-center text-center"><div><div className="mx-auto grid h-[210px] w-[210px] place-items-center rounded-[52px] bg-violet-400/10 font-black text-violet-200" style={{fontSize:82}}>{match.home_name?.trim().charAt(0).toUpperCase()??'H'}</div><p className="mt-8 font-black" style={{fontSize:39}}>{match.home_name??'Local'}</p></div><div><p className="font-black text-[#dfff73]" style={{fontSize:84}}>{match.home_score}<span className="mx-5 text-slate-600">—</span>{match.away_score}</p><p className="mt-5 font-bold text-slate-500" style={{fontSize:21}}>{match.sport_score??match.round_name}</p></div><div><div className="mx-auto grid h-[210px] w-[210px] place-items-center rounded-[52px] bg-sky-400/10 font-black text-sky-200" style={{fontSize:82}}>{match.away_name?.trim().charAt(0).toUpperCase()??'V'}</div><p className="mt-8 font-black" style={{fontSize:39}}>{match.away_name??'Visitante'}</p></div></div>
            <div className="mt-[115px] rounded-[38px] border border-white/[0.08] bg-white/[0.035] p-[42px]"><p className="font-bold tracking-[.28em] text-slate-500" style={{fontSize:20}}>DESTACADOS</p><div className="mt-8 grid grid-cols-3 gap-5">{highlights.length?highlights.map((h,i)=><div key={i} className="rounded-[24px] border border-white/[0.07] bg-black/20 p-7"><p style={{fontSize:24}} className="truncate font-black">{h.name}</p><p style={{fontSize:18}} className="mt-3 text-[#dfff73]">{h.goals>0?`${h.goals} goles`:h.points>0?`${h.points} puntos`:'Destacado'}</p></div>):[0,1,2].map(i=><div key={i} className="rounded-[24px] border border-white/[0.07] bg-black/20 p-7"><p style={{fontSize:24}} className="font-black">{i===0?'MVP':'Jugadores'}</p><p style={{fontSize:18}} className="mt-3 text-slate-500">Sin estadística</p></div>)}</div></div>
            <div className="mt-[48px] flex items-center justify-between rounded-[38px] bg-[#dfff73] px-[48px] py-[38px] text-[#10130b]"><div><p className="font-black tracking-[.12em]" style={{fontSize:18}}>JUGADOR DEL PARTIDO</p><p className="mt-2 font-black" style={{fontSize:42}}>{mvpName}</p>{mvpBadges.length>0&&<p className="mt-2 truncate font-bold opacity-70" style={{fontSize:16}}>INSIGNIAS · {mvpBadges.map(badge=>badge.name).join(' · ')}</p>}</div><Trophy size={74}/></div>
            <p className="mt-[54px] text-center font-bold text-slate-600" style={{fontSize:19}}>{date} · {match.round_name}</p>
          </div>
        </div>
      </div>
      <div className="flex min-w-0 flex-col justify-between"><div><p className="text-xs font-bold uppercase tracking-wider text-slate-600">Vista previa</p><p className="mt-2 text-sm text-slate-400">La imagen incluye el marcador, evento, MVP y destacados registrados.</p></div><div className="mt-5 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">{feedback&&<div role="status" className="rounded-xl border border-[#dfff73]/15 bg-[#dfff73]/5 px-4 py-3 text-xs font-bold text-[#dfff73] sm:col-span-2 lg:col-span-1">{feedback}</div>}<button disabled={busy||!summaryInput} onClick={()=>void copyWhatsAppSummary()} className="btn-primary min-h-11 w-full justify-center py-3"><Copy size={17}/>Copiar resumen WhatsApp</button>{showSummaryText&&<textarea readOnly aria-label="Resumen WhatsApp para copiar manualmente" value={summaryText} className="min-h-36 w-full max-w-full rounded-xl border border-white/[0.09] bg-black/20 p-3 text-xs leading-5 text-slate-200"/>}<button disabled={busy} onClick={share} className="btn-primary min-h-11 w-full justify-center py-3"><Share2 size={17}/>Compartir imagen</button><button disabled={busy} onClick={download} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/[0.09] bg-white/[0.03] py-3 text-sm font-bold hover:bg-white/[0.06]"><Download size={17}/>Descargar PNG</button><button disabled={busy} onClick={copy} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-white/[0.09] bg-white/[0.03] py-3 text-sm font-bold hover:bg-white/[0.06] sm:col-span-2 lg:col-span-1"><Copy size={17}/>Copiar al portapapeles</button></div></div>
    </div>
  </ModalShell>
}

function SyncConflictModal({ plan,choices,onChoose,onApply,onClose,busy }: {
  plan:SyncConflictPlan
  choices:Record<string,'local'|'remote'>
  onChoose:(key:string,choice:'local'|'remote')=>void
  onApply:()=>void
  onClose:()=>void
  busy:boolean
}) {
  const describe = (value:unknown) => {
    if (value === null) return 'Eliminado en este dispositivo'
    if (!value || typeof value !== 'object') return String(value)
    const row=value as Record<string,unknown>
    if ('name' in row) return `${row.name}${'elo' in row?` · ELO ${row.elo}`:''}${'status' in row?` · ${row.status}`:''}`
    if ('home_score' in row) return `${row.round_name} · ${row.home_score}–${row.away_score} · ${row.status}`
    if ('match_id' in row) return `Partido ${row.match_id} · ${JSON.stringify(row)}`
    return JSON.stringify(row)
  }
  const resolved=plan.conflicts.filter(conflict=>choices[`${conflict.table}:${conflict.key}`]).length
  return <ModalShell title="Resolver conflictos" subtitle="Los datos no se sobrescribirán hasta que confirmes esta selección." onClose={onClose}>
    <div className="mt-4 rounded-xl border border-amber-400/15 bg-amber-400/[0.05] p-3 text-xs leading-5 text-amber-100">Hay {plan.conflicts.length} registro(s) modificados tanto aquí como en el servidor. Elige qué versión conservar para cada uno.</div>
    <div className="mt-4 max-h-[52vh] space-y-3 overflow-y-auto pr-1">
      {plan.conflicts.map(conflict=>{
        const key=`${conflict.table}:${conflict.key}`
        const choice=choices[key]
        return <section key={key} className="rounded-xl border border-white/[0.08] bg-black/10 p-4">
          <div className="mb-3 flex items-center justify-between gap-3"><h3 className="truncate text-sm font-bold">{conflict.label}</h3><span className="shrink-0 text-[10px] uppercase text-slate-500">{conflict.table.replace(/_/g,' ')}</span></div>
          <div className="grid gap-2 sm:grid-cols-2">
            {(['local','remote'] as const).map(side=><button key={side} aria-pressed={choice===side} onClick={()=>onChoose(key,side)} className={`min-h-16 rounded-lg border p-3 text-left ${choice===side?'border-[#dfff73]/40 bg-[#dfff73]/[0.07]':'border-white/[0.07] bg-white/[0.02]'}`}><span className="block text-[10px] font-black uppercase tracking-wide text-[#dfff73]">{side==='local'?'Este dispositivo':'Servidor'}</span><span className="mt-1 block break-words text-xs text-slate-300">{describe(conflict[side])}</span></button>)}
          </div>
        </section>
      })}
    </div>
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <p className="text-xs text-slate-500">{resolved} / {plan.conflicts.length} resueltos</p>
      <button disabled={busy||resolved!==plan.conflicts.length} onClick={onApply} className="btn-primary justify-center">{busy?'Sincronizando…':'Aplicar selección y sincronizar'}</button>
    </div>
  </ModalShell>
}

function BackupView({ onRestored }: { onRestored:()=>void }) {
  const fileInputRef=useRef<HTMLInputElement>(null)
  const [backup,setBackup]=useState<LocalBackup|null>(null)
  const [fileName,setFileName]=useState('')
  const [confirmation,setConfirmation]=useState('')
  const [feedback,setFeedback]=useState('')
  const [busy,setBusy]=useState(false)

  const exportBackup=async()=>{
    setBusy(true);setFeedback('')
    try {
      const backupData=await api<any>('/backup')
      const contents=JSON.stringify(backupData,null,2)
      if(isNativePlatform()){
        await shareNativeFile({
          filename:`matchday-backup-${new Date().toISOString().slice(0,10)}.json`,
          data:contents,
          encoding:'utf8',
          title:'Copia de seguridad MatchDay Pro',
          text:'Copia de seguridad de MatchDay Pro en formato JSON.',
        })
        setFeedback('Copia preparada. Elige dónde compartirla o guardarla.')
        return
      }
      const file=new Blob([contents],{type:'application/json'})
      const url=URL.createObjectURL(file)
      const link=document.createElement('a')
      link.href=url;link.download=`matchday-backup-${new Date().toISOString().slice(0,10)}.json`;link.click()
      window.setTimeout(()=>URL.revokeObjectURL(url),1000)
      setFeedback('Copia JSON descargada correctamente.')
    } catch(err) {
      setFeedback(err instanceof Error?err.message:'No se pudo exportar la base de datos.')
    } finally {setBusy(false)}
  }

  const selectFile=async(file:File|null)=>{
    setBackup(null);setFileName('');setConfirmation('');setFeedback('')
    if(!file)return
    if(file.size>50*1024*1024){setFeedback('El archivo supera el límite de 50 MB.');return}
    try {
      const validated=validateLocalBackup(JSON.parse(await file.text()) as unknown)
      setBackup(validated);setFileName(file.name)
    } catch(err) {
      setFeedback(err instanceof Error?err.message:'El archivo no contiene JSON válido.')
    }
  }

  const restore=async()=>{
    if(!backup||confirmation!=='RESTAURAR')return
    setBusy(true);setFeedback('')
    try {
      const result=await api<{ok:boolean}>('/backup/import',{method:'POST',body:JSON.stringify({confirmation,backup})})
      if(result.ok){setFeedback('Copia restaurada. La interfaz se actualizará con los datos importados.');setBackup(null);setFileName('');setConfirmation('');if(fileInputRef.current)fileInputRef.current.value='';onRestored()}
    } catch(err) {
      setFeedback(err instanceof Error?err.message:'No se pudo restaurar la copia.')
    } finally {setBusy(false)}
  }

  const counts=backup?Object.entries(backup.data as unknown as Record<string,unknown[]>):[]
  return <><PageTitle eyebrow="Herramientas" title="Copia de seguridad" subtitle="Exporta o restaura el estado completo de la aplicación"/>
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="card p-5 sm:p-6"><div className="grid h-11 w-11 place-items-center rounded-xl bg-[#dfff73]/10 text-[#dfff73]"><Download size={20}/></div><h2 className="display mt-5 text-lg font-extrabold">Exportar datos</h2><p className="mt-2 text-sm leading-6 text-slate-500">Descarga un JSON versionado con jugadores, competiciones, equipos, partidos, actas, estadísticas y el historial de ELO.</p><button disabled={busy} onClick={exportBackup} className="btn-primary mt-5"><Download size={16}/>Descargar copia JSON</button></section>
      <section className="card p-5 sm:p-6"><div className="grid h-11 w-11 place-items-center rounded-xl bg-orange-400/10 text-orange-300"><Upload size={20}/></div><h2 className="display mt-5 text-lg font-extrabold">Restaurar datos</h2><p className="mt-2 text-sm leading-6 text-slate-500">La restauración reemplaza todos los datos actuales. Primero validamos el archivo completo y sus relaciones; cualquier error cancela la operación sin cambios parciales.</p><label className="mt-5 block cursor-pointer rounded-xl border border-dashed border-white/[0.12] p-4 text-center text-sm font-bold text-slate-300 hover:border-[#dfff73]/40"><Upload className="mx-auto mb-2 text-slate-500" size={18}/>{fileName||'Selecciona una copia JSON'}<input ref={fileInputRef} type="file" accept="application/json,.json" className="hidden" onChange={e=>void selectFile(e.target.files?.[0]??null)}/></label>
        {backup&&<><div className="mt-4 rounded-xl border border-white/[0.06] bg-black/10 p-4"><p className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">Contenido a importar</p><div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">{counts.map(([key,value])=><p key={key} className="truncate text-slate-400">{key.split('_').join(' ')}: <b className="text-white">{value.length}</b></p>)}</div></div><label className="field mt-4">Escribe RESTAURAR para confirmar<input value={confirmation} onChange={e=>setConfirmation(e.target.value)} autoComplete="off" placeholder="RESTAURAR"/></label><div className="mt-4 flex gap-3"><button disabled={busy||confirmation!=='RESTAURAR'} onClick={restore} className="btn-primary flex-1 justify-center bg-orange-300 hover:bg-orange-200">Reemplazar y restaurar</button><button type="button" disabled={busy} onClick={()=>{setBackup(null);setFileName('');setConfirmation('');if(fileInputRef.current)fileInputRef.current.value=''}} className="rounded-xl border border-white/[0.08] px-4 text-sm font-bold text-slate-400 hover:text-white">Cancelar</button></div></>}
      </section>
    </div>
    {feedback&&<div role="status" className="mt-5 rounded-xl border border-[#dfff73]/15 bg-[#dfff73]/5 p-4 text-sm text-[#dfff73]">{feedback}</div>}
  </>
}
