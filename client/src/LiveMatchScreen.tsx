import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, BellOff, BellRing, Check, Clock3, LockKeyhole, Pause,
  Play, RotateCcw, Undo2, Volume2, VolumeX,
} from 'lucide-react'
import { localDb, type LiveEventKind, type LiveEventRecord, type LiveSessionRecord } from './localDb'
import { addLiveEvent, getLiveEvents, removeLiveSession, resetCurrentLiveSet, saveLiveSession, undoLastLiveEvent } from './liveMatchStore'
import { localApiRequest } from './localApi'

type LivePlayer = { id:number; name:string; preferred_sport:'PADEL'|'FUTBOL7' }
type LiveMatch = {
  id:number
  home_team_id?:number
  away_team_id?:number
  home_name?:string
  away_name?:string
  event_name?:string
  sport?:'PADEL'|'FUTBOL7'
  round_name:string
  home_score:number
  away_score:number
  status:string
  played_at?:string|null
  created_at?:string
  sport_score?:string|null
  mvp_player_id?:number
}

type Props = {
  match:LiveMatch
  players:LivePlayer[]
  onCancel:()=>void
  onComplete:(match:LiveMatch)=>void
}
type PeriodKey = '1.ª parte'|'Descanso'|'2.ª parte'|'Prórroga 1'|'Prórroga 2'|'Penaltis'|'Partido'
type WakeLockSentinel = { release:()=>Promise<void> }
function playTone(muted:boolean, frequency=660) {
  if (muted || typeof window === 'undefined') return
  try {
    const audio = new AudioContext()
    const oscillator = audio.createOscillator()
    const gain = audio.createGain()
    oscillator.frequency.value = frequency
    oscillator.type = 'sine'
    gain.gain.setValueAtTime(0.035,audio.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.001,audio.currentTime+0.16)
    oscillator.connect(gain)
    gain.connect(audio.destination)
    oscillator.start()
    oscillator.stop(audio.currentTime+0.16)
    oscillator.onended = () => void audio.close()
  } catch {
    // Audio is optional; the visual timer and controls remain available.
  }
}

function makeSession(matchId:number, period:PeriodKey, elapsed:number, halfMinutes:number, extra:boolean, penalties:boolean, rule:'golden'|'advantage'):LiveSessionRecord {
  return { match_id:matchId,period,elapsed_seconds:elapsed,half_minutes:halfMinutes,extra_time:extra,penalties,point_rule:rule }
}

function scores(events:LiveEventRecord[], soccer:boolean) {
  if (soccer) {
    return {
      home:events.filter(event=>event.kind==='GOAL'&&event.side==='home').length,
      away:events.filter(event=>event.kind==='GOAL'&&event.side==='away').length,
      setsHome:0,setsAway:0,gamesHome:0,gamesAway:0,setDetails:[] as string[],
    }
  }
  let setsHome=0,setsAway=0,gamesHome=0,gamesAway=0
  const setDetails:string[]=[]
  for (const event of events) {
    if (event.kind==='GAME') {
      if(event.side==='home')gamesHome++;else gamesAway++
    } else if(event.kind==='SET') {
      if(event.side==='home')setsHome++;else setsAway++
      setDetails.push(`${gamesHome}-${gamesAway}`)
      gamesHome=0;gamesAway=0
    }
  }
  return { home:setsHome,away:setsAway,setsHome,setsAway,gamesHome,gamesAway,setDetails }
}

export default function LiveMatchScreen({match,players,onCancel,onComplete}:Props) {
  const soccer=match.sport==='FUTBOL7'
  const [events,setEvents]=useState<LiveEventRecord[]>([])
  const [sidePlayers,setSidePlayers]=useState<Record<'home'|'away',LivePlayer[]>>({home:[],away:[]})
  const [period,setPeriod]=useState<PeriodKey>(soccer?'1.ª parte':'Partido')
  const [elapsed,setElapsed]=useState(0)
  const [running,setRunning]=useState(false)
  const [periodExpired,setPeriodExpired]=useState(false)
  const [halfMinutes,setHalfMinutes]=useState(25)
  const [extraTime,setExtraTime]=useState(false)
  const [penalties,setPenalties]=useState(false)
  const [pointRule,setPointRule]=useState<'golden'|'advantage'>('golden')
  const [muted,setMuted]=useState(false)
  const [wakeLock,setWakeLock]=useState(false)
  const [wakeSupported,setWakeSupported]=useState(true)
  const [selectedPlayer,setSelectedPlayer]=useState<Record<'home'|'away',number|null>>({home:null,away:null})
  const [confirmFinish,setConfirmFinish]=useState(false)
  const [finalHome,setFinalHome]=useState(0)
  const [finalAway,setFinalAway]=useState(0)
  const [mvp,setMvp]=useState('')
  const [busy,setBusy]=useState(false)
  const [eventMutationBusy,setEventMutationBusy]=useState(false)
  const [error,setError]=useState('')
  const startedAt=useRef(0)
  const persistedSecond=useRef(-1)
  const eventMutationRef=useRef(false)
  const lastEventMutationAt=useRef(Number.NEGATIVE_INFINITY)
  const eventMutationTimer=useRef<number|undefined>(undefined)
  const sessionRef=useRef<LiveSessionRecord>(makeSession(match.id,'Partido',0,25,false,false,'golden'))
  sessionRef.current=makeSession(match.id,period,elapsed,halfMinutes,extraTime,penalties,pointRule)

  const eligiblePlayers=useMemo(()=>({
    home:sidePlayers.home.filter(player=>player.preferred_sport===(soccer?'FUTBOL7':'PADEL')),
    away:sidePlayers.away.filter(player=>player.preferred_sport===(soccer?'FUTBOL7':'PADEL')),
  }),[sidePlayers,soccer])
  const matchPlayers=useMemo(()=>[...new Map([...eligiblePlayers.home,...eligiblePlayers.away].map(player=>[player.id,player])).values()],[eligiblePlayers])
  const score=useMemo(()=>scores(events,soccer),[events,soccer])
  const periodDuration=useMemo(()=>{
    if(!soccer)return null
    if(period==='1.ª parte'||period==='2.ª parte')return halfMinutes*60
    if(period==='Descanso')return 15*60
    if(period==='Prórroga 1'||period==='Prórroga 2')return 5*60
    return null
  },[halfMinutes,period,soccer])

  useEffect(()=>{
    let active=true
    void Promise.all([
      getLiveEvents(match.id),
      localDb.liveSessions.get(match.id),
      Promise.all([match.home_team_id,match.away_team_id].map(teamId=>teamId===undefined
        ?Promise.resolve([]):localDb.teamMembers.where('team_id').equals(teamId).toArray())),
    ]).then(([savedEvents,savedSession,memberRows])=>{
      if(!active)return
      setEvents(savedEvents)
      const homeIds=new Set(memberRows[0].map(row=>row.player_id))
      const awayIds=new Set(memberRows[1].map(row=>row.player_id))
      setSidePlayers({
        home:players.filter(player=>homeIds.has(player.id)),
        away:players.filter(player=>awayIds.has(player.id)),
      })
      if(savedSession){
        setPeriod(savedSession.period as PeriodKey)
        setElapsed(savedSession.elapsed_seconds)
        setHalfMinutes(savedSession.half_minutes)
        setExtraTime(savedSession.extra_time)
        setPenalties(savedSession.penalties)
        setPointRule(savedSession.point_rule)
      }
    }).catch(err=>setError(err instanceof Error?err.message:'No se pudo cargar la cronología local'))
    return ()=>{active=false}
  },[match.id,match.home_team_id,match.away_team_id,players])

  useEffect(()=>{
    if(!running)return
    const tick=()=>{
      const current=Math.floor((Date.now()-startedAt.current)/1000)
      setElapsed(current)
      if(periodDuration!==null&&current>=periodDuration){
        setRunning(false)
        setElapsed(periodDuration)
        setPeriodExpired(true)
        void saveLiveSession(makeSession(match.id,period,periodDuration,halfMinutes,extraTime,penalties,pointRule))
        playTone(muted,880)
      } else if(current%5===0&&persistedSecond.current!==current){
        persistedSecond.current=current
        void saveLiveSession(makeSession(match.id,period,current,halfMinutes,extraTime,penalties,pointRule))
      }
    }
    const timer=window.setInterval(tick,250)
    return ()=>window.clearInterval(timer)
  },[running,periodDuration,muted,match.id,period,halfMinutes,extraTime,penalties,pointRule])

  useEffect(()=>{
    const wakeApi=(navigator as Navigator & {wakeLock?:{request:(type:'screen')=>Promise<WakeLockSentinel>}}).wakeLock
    if(!wakeLock||!wakeApi){if(wakeLock&&!wakeApi)setWakeSupported(false);return}
    let sentinel:WakeLockSentinel|undefined
    let active=true
    void wakeApi.request('screen').then(value=>{if(active)sentinel=value;else void value.release()}).catch(()=>setWakeSupported(false))
    return ()=>{active=false;if(sentinel)void sentinel.release()}
  },[wakeLock])

  useEffect(()=>()=>{void saveLiveSession(sessionRef.current)},[match.id])
  useEffect(()=>()=>{if(eventMutationTimer.current!==undefined)window.clearTimeout(eventMutationTimer.current)},[])

  const changePeriod=(next:PeriodKey)=>{
    setRunning(false)
    setPeriod(next)
    setElapsed(0)
    setPeriodExpired(false)
    persistedSecond.current=-1
    startedAt.current=0
    playTone(muted)
    void saveLiveSession(makeSession(match.id,next,0,halfMinutes,extraTime,penalties,pointRule))
  }
  const periodList:PeriodKey[]=soccer
    ? ['1.ª parte','Descanso','2.ª parte',...(extraTime?['Prórroga 1' as const,'Prórroga 2' as const]:[]),...(penalties?['Penaltis' as const]:[])]
    : ['Partido']
  const advancePeriod=()=>{
    const index=periodList.indexOf(period)
    if(index>=0&&index<periodList.length-1)changePeriod(periodList[index+1])
    else setConfirmFinish(true)
  }
  const record=async(kind:LiveEventKind,side:'home'|'away')=>{
    if(!beginEventMutation())return
    setError('')
    try {
      const event=await addLiveEvent({
        match_id:match.id,kind,side,player_id:selectedPlayer[side],period,
        elapsed_seconds:elapsed,
      })
      setEvents(current=>[...current,event])
      playTone(muted,kind==='GOAL'||kind==='SET'?780:560)
    } catch(err) {setError(err instanceof Error?err.message:'No se pudo guardar la acción')}
    finally {endEventMutation()}
  }
  const undo=async()=>{
    if(!beginEventMutation())return
    setError('')
    try{
      const removed=await undoLastLiveEvent(match.id)
      if(removed)setEvents(current=>current.filter(event=>event.id!==removed.id))
      else setError('No hay acciones para deshacer.')
    }catch(err){setError(err instanceof Error?err.message:'No se pudo deshacer la acción')}
    finally {endEventMutation()}
  }
  const resetSet=async()=>{
    if(!beginEventMutation())return
    setError('')
    try{
      const removed=await resetCurrentLiveSet(match.id)
      if(!removed.length){setError('El set actual no tiene juegos que reiniciar.');return}
      const removedIds=new Set(removed.map(event=>event.id))
      setEvents(current=>current.filter(event=>!removedIds.has(event.id)))
    }catch(err){setError(err instanceof Error?err.message:'No se pudo reiniciar el set')}
    finally {endEventMutation()}
  }
  const toggleTimer=()=>{
    if(running){
      setRunning(false)
      playTone(muted,520)
      void saveLiveSession(makeSession(match.id,period,elapsed,halfMinutes,extraTime,penalties,pointRule))
    }else{
      startedAt.current=Date.now()-elapsed*1000
      setRunning(true)
      void saveLiveSession(makeSession(match.id,period,elapsed,halfMinutes,extraTime,penalties,pointRule))
      playTone(muted,720)
    }
  }
  const resetPeriod=()=>{
    setRunning(false)
    setElapsed(0)
    setPeriodExpired(false)
    persistedSecond.current=-1
    startedAt.current=0
    void saveLiveSession(makeSession(match.id,period,0,halfMinutes,extraTime,penalties,pointRule))
  }
  const commitResult=async()=>{
    setBusy(true);setError('')
    try{
      const totals=new Map<number,{goals:number;assists:number;yellow_cards:number;red_cards:number;points_won:number}>()
      for(const event of events){
        if(event.player_id===null)continue
        const row=totals.get(event.player_id)??{goals:0,assists:0,yellow_cards:0,red_cards:0,points_won:0}
        if(event.kind==='GOAL')row.goals++
        if(event.kind==='ASSIST')row.assists++
        if(event.kind==='YELLOW_CARD')row.yellow_cards++
        if(event.kind==='RED_CARD')row.red_cards++
        if(event.kind==='GAME')row.points_won++
        totals.set(event.player_id,row)
      }
      const stats=[...totals].map(([player_id,row])=>({player_id,...row}))
      const setScore=score.setDetails.join(', ')
      const sportScore=soccer?null:`${score.setsHome}-${score.setsAway}${setScore?` · ${setScore}`:''}`
      await localApiRequest(`/matches/${match.id}/result`,{
        method:'POST',
        body:JSON.stringify({home_score:finalHome,away_score:finalAway,sport_score:sportScore,mvp_player_id:mvp?Number(mvp):null,stats}),
      })
      await removeLiveSession(match.id)
      onComplete({
        ...match,home_score:finalHome,away_score:finalAway,status:'FINALIZADO',
        sport_score:sportScore,played_at:new Date().toISOString(),
        mvp_player_id:mvp?Number(mvp):undefined,
      })
    }catch(err){setError(err instanceof Error?err.message:'No se pudo finalizar el partido')}
    finally{setBusy(false)}
  }

  const formatClock=(value:number)=>`${String(Math.floor(value/60)).padStart(2,'0')}:${String(value%60).padStart(2,'0')}`
  const displayedClock=soccer&&periodDuration!==null?formatClock(Math.max(0,periodDuration-elapsed)):formatClock(elapsed)
  const sideName=(side:'home'|'away')=>side==='home'?(match.home_name??'Local'):(match.away_name??'Visitante')
  const actionButtons:LiveEventKind[]=soccer?['GOAL','ASSIST','YELLOW_CARD','RED_CARD']:['GAME','SET']
  const actionLabel:Record<LiveEventKind,string>={GOAL:'Gol',ASSIST:'Asistencia',YELLOW_CARD:'Amarilla',RED_CARD:'Roja',GAME:'Juego',SET:'Set'}
  const beginEventMutation=()=>{
    if(eventMutationRef.current)return false
    const now=Date.now()
    eventMutationRef.current=true
    lastEventMutationAt.current=now
    setEventMutationBusy(true)
    return true
  }
  const endEventMutation=()=>{
    const cooldown=Math.max(0,350-(Date.now()-lastEventMutationAt.current))
    eventMutationTimer.current=window.setTimeout(()=>{
      eventMutationRef.current=false
      setEventMutationBusy(false)
      eventMutationTimer.current=undefined
    },cooldown)
  }

  return <div className="fixed inset-0 z-[80] overflow-y-auto bg-[#07090d] text-white" role="dialog" aria-modal="true" aria-label="Partido en directo">
    <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-[max(12px,env(safe-area-inset-top))] sm:px-6">
      <header className="flex items-center justify-between gap-3 border-b border-white/[0.08] pb-3">
        <button onClick={onCancel} aria-label="Volver al partido" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-white/10 text-slate-300"><ArrowLeft size={20}/></button>
        <div className="min-w-0 flex-1 text-center"><p className="truncate text-[10px] font-bold uppercase tracking-[.18em] text-[#dfff73]">PARTIDO EN DIRECTO</p><p className="truncate text-xs text-slate-500">{match.event_name??match.round_name}</p></div>
        <button aria-label={muted?'Activar sonido':'Silenciar avisos'} onClick={()=>setMuted(value=>!value)} className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-white/10 text-slate-300">{muted?<VolumeX size={19}/>:<Volume2 size={19}/>}</button>
      </header>

      <section className="mt-4 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-center">
          <div className="min-w-0"><p className="truncate text-xs font-bold text-slate-400">{match.home_name??'Local'}</p><p className="display mt-1 text-5xl font-black text-[#dfff73]">{score.home}</p></div>
          <span className="text-sm font-bold text-slate-600">VS</span>
          <div className="min-w-0"><p className="truncate text-xs font-bold text-slate-400">{match.away_name??'Visitante'}</p><p className="display mt-1 text-5xl font-black text-[#dfff73]">{score.away}</p></div>
        </div>
        {!soccer&&<div className="mt-3 flex items-center justify-center gap-4 rounded-xl bg-black/20 py-2 text-xs">
          <span>Sets <b className="text-white">{score.setsHome} – {score.setsAway}</b></span>
          <span className="text-slate-700">·</span><span>Juegos <b className="text-white">{score.gamesHome} – {score.gamesAway}</b></span>
          <span className="text-slate-700">·</span><span>{pointRule==='golden'?'Punto de oro':'Ventaja'}</span>
        </div>}
      </section>

      <section className="mt-3 grid grid-cols-[1fr_auto] items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4">
        <div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-slate-500">{period}</p><p aria-live="polite" className="display mt-1 font-mono text-5xl font-extrabold tabular-nums">{displayedClock}</p>{periodExpired&&<p role="status" className="mt-1 text-[10px] font-bold uppercase tracking-wide text-amber-300">Periodo terminado</p>}</div>
        <div className="flex gap-2">
          <button onClick={toggleTimer} aria-label={running?'Pausar cronómetro':'Iniciar cronómetro'} className="grid h-14 w-14 place-items-center rounded-2xl bg-[#dfff73] text-[#10130b]">{running?<Pause size={23}/>:<Play size={23} className="ml-1"/>}</button>
          <button onClick={resetPeriod} aria-label="Reiniciar periodo" className="grid h-14 w-12 place-items-center rounded-2xl border border-white/10 text-slate-300"><RotateCcw size={19}/></button>
        </div>
      </section>

      <section className="mt-3 grid grid-cols-2 gap-3">
        {(['home','away'] as const).map(side=><div key={side} className="min-w-0 rounded-2xl border border-white/[0.08] bg-white/[0.025] p-3">
          <p className="mb-2 truncate text-[10px] font-bold uppercase tracking-wide text-slate-500">{sideName(side)}</p>
          <select aria-label={`Jugador ${sideName(side)}`} value={selectedPlayer[side]??''} onChange={event=>setSelectedPlayer(current=>({...current,[side]:event.target.value?Number(event.target.value):null}))} className="mb-2 min-h-11 w-full rounded-lg border border-white/10 bg-[#0b0e13] px-2 text-xs text-slate-200">
            <option value="">Acción de equipo</option>
            {eligiblePlayers[side].map(player=><option key={player.id} value={player.id}>{player.name}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-2">
            {actionButtons.map(kind=><button key={kind} disabled={eventMutationBusy} onClick={()=>void record(kind,side)} className="min-h-14 touch-manipulation rounded-xl border border-white/[0.08] bg-white/[0.035] px-2 text-xs font-extrabold active:scale-[.98] active:bg-[#dfff73]/10 disabled:cursor-wait disabled:opacity-50">+ {actionLabel[kind]}</button>)}
          </div>
        </div>)}
      </section>

      <section className="mt-3 flex flex-wrap items-center gap-2">
        {soccer&&<><label className="flex min-h-11 items-center gap-2 rounded-xl border border-white/10 px-3 text-xs text-slate-300"><Clock3 size={15}/><span>Parte (min)</span><input aria-label="Duración de cada parte en minutos" type="number" min="15" max="45" value={halfMinutes} onChange={event=>setHalfMinutes(Math.max(15,Math.min(45,Number(event.target.value)||25)))} className="w-12 bg-transparent text-center font-bold text-white"/></label><button aria-pressed={extraTime} onClick={()=>setExtraTime(value=>!value)} className={`min-h-11 rounded-xl border px-3 text-xs font-bold ${extraTime?'border-[#dfff73]/30 text-[#dfff73]':'border-white/10 text-slate-400'}`}>Prórroga {extraTime?'✓':'+'}</button><button aria-pressed={penalties} onClick={()=>setPenalties(value=>!value)} className={`min-h-11 rounded-xl border px-3 text-xs font-bold ${penalties?'border-[#dfff73]/30 text-[#dfff73]':'border-white/10 text-slate-400'}`}>Penaltis {penalties?'✓':'+'}</button></>}
        {!soccer&&<button onClick={()=>setPointRule(value=>value==='golden'?'advantage':'golden')} className="min-h-11 rounded-xl border border-white/10 px-3 text-xs font-bold text-slate-300">Regla: {pointRule==='golden'?'Punto de oro':'Ventaja'}</button>}
        {soccer&&<button onClick={advancePeriod} className="min-h-11 rounded-xl border border-[#dfff73]/20 px-3 text-xs font-bold text-[#dfff73]">{period==='Penaltis'?'Cerrar penaltis':'Siguiente periodo'}</button>}
        {!soccer&&<button disabled={eventMutationBusy} onClick={()=>void resetSet()} className="min-h-12 touch-manipulation rounded-xl border border-white/10 px-3 text-xs font-bold text-slate-400 disabled:opacity-50"><RotateCcw className="mr-1 inline" size={13}/>Reiniciar set</button>}
        <button disabled={eventMutationBusy} onClick={()=>void undo()} className="ml-auto flex min-h-12 min-w-12 touch-manipulation items-center justify-center gap-2 rounded-xl border border-white/10 px-3 text-xs font-bold text-slate-300 disabled:cursor-wait disabled:opacity-50"><Undo2 size={15}/>{eventMutationBusy?'Un momento…':'Deshacer'}</button>
      </section>

      {eventMutationBusy&&<p role="status" className="mt-2 text-center text-[11px] text-slate-500">Procesando acción; los controles se reactivan en un instante…</p>}
      {!wakeSupported&&<p role="status" className="mt-2 text-[11px] text-slate-500">El bloqueo de pantalla no está disponible en este navegador; el cronómetro seguirá funcionando.</p>}
      <button onClick={()=>setWakeLock(value=>!value)} aria-pressed={wakeLock} className="mt-2 flex min-h-11 items-center justify-center gap-2 rounded-xl border border-white/[0.08] text-xs font-bold text-slate-400"><LockKeyhole size={15}/>{wakeLock?'Mantener pantalla activa: activado':'Mantener pantalla activa'}</button>

      <section className="mt-4 min-h-24 flex-1 rounded-2xl border border-white/[0.08] bg-white/[0.02] p-3">
        <div className="mb-2 flex items-center justify-between"><h2 className="text-xs font-extrabold uppercase tracking-wide text-slate-400">Cronología</h2><span className="text-[10px] text-slate-600">{events.length} acciones</span></div>
        {events.length===0?<p className="py-4 text-center text-xs text-slate-600">Los goles, juegos y demás acciones aparecerán aquí.</p>:<div className="max-h-40 space-y-1 overflow-y-auto">{[...events].reverse().map(event=><div key={event.id} className="flex items-center gap-2 rounded-lg bg-black/15 px-2 py-2 text-xs"><span className="w-11 shrink-0 font-mono text-slate-500">{formatClock(event.elapsed_seconds)}</span><span className="min-w-0 flex-1 truncate"><b className={event.side==='home'?'text-[#dfff73]':'text-sky-300'}>{event.side==='home'?match.home_name??'Local':match.away_name??'Visitante'}</b><span className="text-slate-400"> · {actionLabel[event.kind]}{event.player_id?` · ${players.find(player=>player.id===event.player_id)?.name??''}`:''}</span></span><span className="text-[9px] text-slate-600">{event.period}</span></div>)}</div>}
      </section>

      {error&&<p role="alert" className="mt-3 rounded-xl border border-red-400/20 bg-red-400/[0.07] p-3 text-xs text-red-200">{error}</p>}
      <div className="mt-3 grid grid-cols-[auto_1fr] gap-3">
        <button onClick={()=>setMuted(value=>!value)} aria-label={muted?'Activar avisos acústicos':'Silenciar avisos acústicos'} className="grid min-h-14 w-14 place-items-center rounded-xl border border-white/10 text-slate-400">{muted?<BellOff size={19}/>:<BellRing size={19}/>}</button>
        <button onClick={()=>{const current=scores(events,soccer);setFinalHome(current.home);setFinalAway(current.away);setMvp('');setConfirmFinish(true)}} className="btn-primary min-h-14 justify-center text-sm"><Check size={18}/>Finalizar partido</button>
      </div>
    </div>

    {confirmFinish&&<div className="fixed inset-0 z-[90] grid place-items-center overflow-y-auto bg-black/80 p-4">
      <div className="my-auto w-full max-w-md rounded-2xl border border-white/10 bg-[#11141a] p-5">
        <h2 className="display text-xl font-extrabold">Cerrar acta</h2><p className="mt-1 text-xs text-slate-500">Confirma el resultado; al guardar se actualizará el ELO y se preparará la Match Card.</p>
        <div className="mt-5 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-center">
          <label className="text-xs text-slate-400">{match.home_name??'Local'}<input aria-label="Resultado final local" type="number" min="0" value={finalHome} onChange={event=>setFinalHome(Math.max(0,Number(event.target.value)))} className="score-input mx-auto mt-2 block"/></label>
          <span className="pt-5 text-slate-600">—</span>
          <label className="text-xs text-slate-400">{match.away_name??'Visitante'}<input aria-label="Resultado final visitante" type="number" min="0" value={finalAway} onChange={event=>setFinalAway(Math.max(0,Number(event.target.value)))} className="score-input mx-auto mt-2 block"/></label>
        </div>
        <label className="field mt-4">MVP<select value={mvp} onChange={event=>setMvp(event.target.value)}><option value="">Sin MVP</option>{matchPlayers.map(player=><option key={player.id} value={player.id}>{player.name}</option>)}</select></label>
        {error&&<p role="alert" className="mt-3 text-xs text-red-300">{error}</p>}
        <div className="mt-5 grid grid-cols-2 gap-3"><button onClick={()=>setConfirmFinish(false)} disabled={busy} className="min-h-12 rounded-xl border border-white/10 text-sm font-bold text-slate-300">Seguir jugando</button><button onClick={()=>void commitResult()} disabled={busy} className="btn-primary min-h-12 justify-center">{busy?'Guardando…':'Guardar y compartir'}</button></div>
      </div>
    </div>}
  </div>
}
