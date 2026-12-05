import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, ChevronRight, Compass, Flag, History, LoaderCircle, Pause, Play, Rocket, Sparkles, Star, X, MessageCircle } from 'lucide-react'
import { pathApi } from './pathApi'
import { planetImage } from './pathGraphics'
import type { Basis, PathEvent, PathRun, PathTask, Plan, Stage } from './pathTypes'
import { ThemeToggle } from './ThemeProvider'
import { GrowthConstellation, MissionTasks } from './components/JourneyUI'
import { RoutePlanner } from './components/RoutePlanner'
import { JourneyViewport, StageRail } from './components/JourneyViewport'
import { useJourneyRewards } from './useJourneyRewards'
import { arrivedAt, nextStageDeparture, planCandidate, stageReady, startDeparture, type RouteDeparture } from './journeyTransfer'
import { galaxyPlanetIndex, routeGalaxyIndex } from './galaxyArt'
import { useJourneyTransfer } from './useJourneyTransfer'
import { TransferJourney } from './components/TransferJourney'
import type { CompanionPageLocation } from './companionPage'
import { CompanionPageHelp, CompanionSlot, useCompanion, useCompanionPage } from './components/CompanionDock'
import { ExperiencePanel } from './components/ExperiencePanel'
import { AccountControls, useAuth } from './AuthProvider'
import { PageTour } from './components/PageTour'
import tourSteps from './guide/tourSteps.json'
import './paths.css'
import './flight.css'

const basisLabel = {case: '案例证据', synthesis: '综合建议', hypothesis: '待验证假设'}

const galaxyTour = [
  tourSteps['galaxy-preview'],
  tourSteps['galaxy-compare'],
  tourSteps['galaxy-approach'],
  tourSteps['galaxy-depart'],
]

const missionTour = [
  tourSteps['mission-stages'],
  tourSteps['mission-object'],
  tourSteps['mission-task'],
  tourSteps['mission-advance'],
]

const unexpandedMissionTour = [
  tourSteps['mission-stages'],
  tourSteps['mission-criteria'],
  tourSteps['mission-expand'],
  tourSteps['mission-advance'],
]

export function PathEntry({ runId }: {runId: string}) {
  const result = useQuery({queryKey: ['path-entry', runId], queryFn: () => pathApi.lookup(runId)})
  return <section className="path-entry"><div className="path-entry-art" aria-hidden="true"><span/><img src={planetImage(4)} alt=""/></div><div><span>下一步 · 把线索变成行动</span><h2>你的下一站，会在哪里？</h2><p>结合这些经历，探索几条适合自己的路线。每一步都可以调整。</p></div>
    <Link to={'/explore/' + runId}><Rocket size={18}/>{result.data?.plan ? '继续太空探索' : '探索我的人生路径'}<ArrowRight size={17}/></Link></section>
}

export function Dialog({title, close, children, guide, headerAction}: {title: string; close: () => void; children: React.ReactNode; guide?: React.ReactNode; headerAction?: React.ReactNode}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialog.showModal()
    return () => {
      dialog.close()
      document.body.style.overflow = overflow
      if (opener?.isConnected && opener !== document.body && !dialog.contains(opener)) opener.focus({preventScroll: true})
    }
  }, [])
  return <dialog aria-label={title} className={guide ? "space-dialog space-dialog-guided" : "space-dialog"} ref={ref} onCancel={close} onClick={e => {if (e.target === e.currentTarget) close()}}><header><h2>{title}</h2>{guide}{headerAction}<button autoFocus aria-label="关闭" onClick={close}><X size={20}/></button></header><div className="space-dialog-body">{children}</div></dialog>
}

export default function PathsPage() {
  const {runId = ''} = useParams()
  return <PathJourney key={runId} runId={runId}/>
}

function PathJourney({runId}: {runId: string}) {
  const {user} = useAuth()
  const cache = useQueryClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [selectedStage, setSelectedStage] = useState('')
  const [focusedTask, setFocusedTask] = useState<{stageId: string; taskId: string} | null>(null)
  const [panel, setPanel] = useState('')
  const [previewCandidate, setPreviewCandidate] = useState('')
  const [comparing, setComparing] = useState(false)
  const [suspendedPanel,setSuspendedPanel] = useState('')
  const [basis, setBasis] = useState<Basis | null>(null)
  const [custom, setCustom] = useState('')
  const [revision, setRevision] = useState('')
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [events, setEvents] = useState<PathEvent[]>([])
  const [connected, setConnected] = useState(false)
  const [historical, setHistorical] = useState<Plan | null>(null)
  const [toast, setToast] = useState('')
  useEffect(() => {if (!toast) return; const timer = setTimeout(() => setToast(''), 3500); return () => clearTimeout(timer)}, [toast])
  const {openCompanion,isOpen:companionOpen} = useCompanion()
  useLayoutEffect(() => {if (!companionOpen) setSuspendedPanel('')}, [companionOpen])
  const [experienceOpen,setExperienceOpen]=useState(false)
  const creating = useRef(false)
  useEffect(() => { const previous = document.title; document.title = '人生实验室 · 太空探索'; return () => {document.title = previous} }, [])
  const query = useQuery({queryKey: ['path', runId], queryFn: () => pathApi.lookup(runId), refetchInterval: q => q.state.data?.status === 'running' ? 1500 : 7000})
  const run = query.data
  // Opening an older itinerary also prepares its remaining tasks. The server deduplicates jobs.
  const activePath = run?.plan && run.journey_status === 'active' && user?.model_configured ? run.id : null
  const preparation = useQuery({
    queryKey: ['prepare-stage-tasks',activePath],
    enabled: !!activePath,
    staleTime: Infinity,
    queryFn: async () => {
      const saved = await pathApi.prepareStages(activePath!)
      void cache.invalidateQueries({queryKey:['path',runId]})
      return saved.id
    },
  })
  const rewards = useJourneyRewards(run)
  const [departure, setDeparture] = useState<RouteDeparture | null>(null)
  const [hiddenFlight, setHiddenFlight] = useState('')
  const recovered = useRef('')
  const {transfer: confirmed, finish: finishConfirmed} = useJourneyTransfer(run, !!departure)
  const arrived = !!departure && arrivedAt(departure, run)
  const landingIndex = arrived ? run!.plan!.stages.findIndex(s => s.id === run!.current_stage_id) : -1
  const transfer = departure?.flight.kind === 'stage' ? departure.flight : departure ? {...departure.flight, toIndex: landingIndex,
    stageCount: arrived ? run!.plan!.stages.length : departure.flight.stageCount,
    destinationStage: run?.plan?.stages[landingIndex]?.title || '目标星系'} : confirmed
  const flightReady = departure ? arrived : !confirmed || confirmed.kind === 'route' || stageReady(confirmed,run)
  const finishTransfer = useCallback((id: string) => {
    if (!flightReady) {setHiddenFlight(id); return}
    if (departure?.flight.id === id) setDeparture(null)
    else finishConfirmed(id)
  }, [departure?.flight.id, flightReady, finishConfirmed])
  useLayoutEffect(() => {
    if (!run) return
    // Restore an ongoing flight after a refresh or when a second tab starts planning.
    if (run.status === 'running' && run.operation?.kind === 'plan' && run.selection) {
      const key = run.operation.id || run.selection.route_id
      if (recovered.current !== key) {
        recovered.current = key
        if (!departure) setDeparture({...startDeparture(run, run.selection.candidate_id, run.selection.custom_goal, key, run.selection.route_id), expectedRoute: run.selection.route_id})
      }
    }
    if (run.status === 'running' && run.operation?.kind === 'expand' && run.operation.payload?.advance_from === run.current_stage_id) {
      const next = nextStageDeparture(run)
      const key = run.operation.id || next?.flight.id
      if (key && recovered.current !== key && next && next.flight.toStageId === run.operation.payload?.stage_id) {
        recovered.current = key
        if (!departure) {setHiddenFlight(''); setDeparture(next)}
      }
    }
    if (confirmed?.kind === 'stage' && (run.error || (confirmed.toStageId && run.stage_preparations?.[confirmed.toStageId] === 'failed') ||
        (flightReady && hiddenFlight === confirmed.id) || run.current_stage_id !== confirmed.toStageId)) finishConfirmed(confirmed.id)
    if (!departure) return
    if (departure.flight.kind === 'stage') {
      if (run.error || (departure.expectedRoute && run.plan?.route_id !== departure.expectedRoute) ||
          (run.current_stage_id && run.current_stage_id === departure.flight.toStageId && run.stage_preparations?.[run.current_stage_id] === 'failed' && run.status !== 'running') ||
          (arrived && hiddenFlight === departure.flight.id)) setDeparture(null)
      return
    }
    if (!departure.expectedRoute) return
    if (run.selection?.route_id !== departure.expectedRoute || run.error || run.status === 'failed' || (arrived && hiddenFlight === departure.flight.id)) {
      setDeparture(null)
    }
  }, [run, departure, arrived, hiddenFlight, confirmed, flightReady, finishConfirmed])
  const save = (value: PathRun) => { cache.setQueryData(['path', runId], value); cache.invalidateQueries({queryKey: ['path-entry', runId]}) }
  useEffect(() => {
    if (query.isSuccess && query.data === null && !creating.current) {
      creating.current = true
      pathApi.create(runId).then(save).catch(e => setError(e.message))
    }
  }, [query.isSuccess, query.data, runId]) // creation is idempotent on the server
  useEffect(() => {
    if (!run?.id) return
    const source = new EventSource(`/api/paths/${run.id}/events`)
    source.onopen = () => setConnected(true)
    source.onerror = () => setConnected(false)
    source.addEventListener('trace', message => {
      const event = JSON.parse((message as MessageEvent).data) as PathEvent
      setEvents(old => old.some(item => item.sequence === event.sequence) ? old : [...old, event].slice(-400))
      cache.invalidateQueries({queryKey: ['path', runId]})
    })
    return () => source.close()
  }, [run?.id, runId, cache])
  const currentId = run?.current_stage_id
  useLayoutEffect(() => {if (currentId) {setSelectedStage(currentId); setFocusedTask(null)}}, [currentId, run?.plan?.route_id, arrived])
  async function action(name: string, body: object = {}, method = 'POST') {
    if (!run || busy || transfer) return
    setBusy(true); setError('')
    try {
      const updated = await pathApi.action(run.id, name, body, method)
      await cache.cancelQueries({queryKey: ['path', runId], exact: true})
      const latest = cache.getQueryData<PathRun>(['path', runId])
      if (!latest || latest.version < updated.version ||
          (latest.version === updated.version && (latest.updated_at ?? 0) <= (updated.updated_at ?? 0))) save(updated)
      if (name === 'advance' && updated.journey_status === 'completed') setToast('这段旅程已完成。新的可能，正等着你。')
      return updated
    } catch(e) {setError((e as Error).message); cache.invalidateQueries({queryKey: ['path', runId]})} finally {setBusy(false)}
  }
  async function advanceStage() {
    if (!run || !run.current_stage_id || busy || transfer) return
    const next = nextStageDeparture(run)
    if (next) { setHiddenFlight(''); setDeparture(next) }
    const updated = await action('advance', {stage_id:run.current_stage_id, version:run.version})
    if (!updated || updated.journey_status === 'completed') setDeparture(null)
  }
  const input = run?.input_request
  const respond = (body: object) => action('respond', {input_id: input?.id, ...body})
  const plan = run?.plan
  const missionRef = useRef<HTMLElement>(null)
  useEffect(() => { if (plan) window.scrollTo({top: 0}) }, [!!plan])
  const stage = plan?.stages.find(s => s.id === selectedStage) || plan?.stages.find(s => s.id === currentId)
  useEffect(() => {missionRef.current?.querySelector('.mission-body')?.scrollTo({top:0})}, [stage?.id])
  const inspectStage = (next: Stage) => {
    setSelectedStage(next.id); setFocusedTask(null)
    requestAnimationFrame(() => document.querySelector('.planet-orbit-scene')?.scrollIntoView({block:'start', behavior:matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'}))
  }
  const selectedTaskId = focusedTask && stage && focusedTask.stageId === stage.id && (focusedTask.taskId === '' || stage.tasks.some(t => t.id === focusedTask.taskId))
    ? focusedTask.taskId : stage?.tasks.find(t => !['completed', 'skipped'].includes(run?.progress[stage.id + ':' + t.id]?.status || 'pending'))?.id || ''
  const selectTask = (taskId: string | null) => setFocusedTask(taskId === null || !stage ? null : {stageId: stage.id, taskId})
  const inspectTask = (taskId: string) => {
    selectTask(taskId)
    requestAnimationFrame(() => {
      const target = document.getElementById('task-detail-' + stage?.id + taskId)
      target?.scrollIntoView({block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'})
    })
  }
  const working = busy || run?.status === 'running' || !!transfer
  const editable = run?.status === 'ready' && run.journey_status === 'active' && !busy && !transfer
  const done = (s: Stage) => s.already_completed || !!s.tasks.length && s.tasks.every(t => ['completed', 'skipped'].includes(run?.progress[s.id + ':' + t.id]?.status || 'pending'))
  const completed = plan?.stages.filter(done).length || 0
  async function flyTo(candidateId: string | null, customGoal: string, actionName: string, body: object, savedRouteId?:string) {
    if (!run || working) return
    const initial = startDeparture(run, candidateId, customGoal, crypto.randomUUID(), savedRouteId)
    setDeparture(initial)
    setPanel('')
    const updated = await action(actionName, body)
    setDeparture(current => {
      if (current?.flight.id !== initial.flight.id) return current
      if (!updated?.selection) return null
      return {...current, expectedRoute: updated.selection.route_id}
    })
  }
  const choose = (candidate_id?: string, saved?: NonNullable<PathRun['planned_routes']>[number]) => {
    const custom_goal = candidate_id ? '' : (saved?.custom_goal ?? custom).trim()
    const body = {candidate_id, custom_goal}
    if (input?.kind === 'selection') void flyTo(candidate_id ?? null, custom_goal, 'respond', {...body, input_id: input.id})
    else void flyTo(candidate_id ?? null, custom_goal, 'select', {...body, version: run?.version, route_id: saved?.route_id}, saved?.route_id)
  }
  const progress = async (task: PathTask, status: string, text?: string) => { await action('progress', {version: run?.version, stage_id: stage?.id, task_id: task.id, status, note: text ?? run?.progress[stage!.id + ':' + task.id]?.note ?? ''}, 'PATCH') }
  const tourAvailable = !working && !experienceOpen && !companionOpen &&
    !run?.error && !error && !query.error && !rewards.rewards.length && input?.kind !== 'revision' && input?.kind !== 'clarification'
  const tour = !plan && input?.kind === 'selection' && run?.candidates.length ? 'galaxy'
    : plan && stage ? 'mission' : null
  const tourSteps = tour === 'galaxy' ? galaxyTour : stage?.tasks.length ? missionTour : unexpandedMissionTour
  const choosing = panel === 'routes' || (!plan && input?.kind === 'selection')
  const candidate = run?.candidates.find(item => item.id === previewCandidate) ?? run?.candidates[0]
  function screenLocation(): CompanionPageLocation {
    if (panel === 'skills') return {page:'growth',view:'skills'}
    if (panel === 'versions') return historical
      ? {page:'flight_log',view:'version_detail',plan_version:historical.version}
      : {page:'flight_log',view:'versions'}
    if (transfer && transfer.id !== hiddenFlight) return {page:transfer.kind === 'stage' ? 'mission' : 'galaxy',view:'transfer'}
    if (panel === 'trace') return {page:plan ? 'mission' : 'galaxy',view:'trace'}
    if (choosing) {
      const view = basis ? 'evidence' : panel === 'routes' ? (comparing ? 'switch_compare' : 'switch') : (comparing ? 'compare' : 'select')
      return {page:'galaxy',view,candidate_id:candidate?.id}
    }
    if (!plan) return {page:'galaxy',view:input?.kind === 'clarification' ? 'clarification'
      : (run?.status === 'failed' || query.isError || !!error) ? 'failed' : 'planning'}
    const view = basis ? 'evidence' : experienceOpen ? 'experience'
      : input?.kind === 'revision' ? 'revision_confirm' : panel === 'revise' ? 'revision'
      : stage?.id !== currentId ? 'stage_preview' : run.journey_status === 'paused' ? 'paused'
      : run.journey_status === 'completed' ? 'completed' : run.journey_status === 'ended' ? 'ended' : 'current_stage'
    return {page:'mission',view,plan_version:plan.version,candidate_id:planCandidate(run) ?? undefined}
  }
  const location = screenLocation()
  useCompanionPage({...location,retrieval_run_id:runId,
    viewed_stage_id:location.page === 'mission' ? stage?.id : undefined},stage?.id,selectedTaskId || undefined)
  const candidates = <>

    <RoutePlanner selected={previewCandidate} setSelected={setPreviewCandidate} compare={comparing} setCompare={setComparing} candidates={run?.candidates||[]} busy={!!working} choose={choose} evidence={setBasis} companion={<CompanionSlot variant="map" context={run ? {path:run} : undefined} beforeOpen={()=>setSuspendedPanel(panel)}/>}/>
    <form className="space-custom" onSubmit={e => {e.preventDefault(); choose()}}><label htmlFor="custom-goal"><Compass size={18}/><span>有自己的方向？</span></label><div><input id="custom-goal" placeholder="写下你的目标、可投入的时间与需要保留的条件" value={custom} maxLength={1500} onChange={e => setCustom(e.target.value)}/><button disabled={working || custom.trim().length < 5}>按这个方向规划<ChevronRight size={16}/></button></div></form>
    {run?.planned_routes?.some(route => !route.candidate_id) && <div className="saved-custom-routes">
      {run.planned_routes.filter(route => !route.candidate_id).map(route => <button key={route.route_id} disabled={!!working} onClick={() => choose(undefined, route)}><History size={16}/>继续自定义航线 · {route.title}</button>)}
    </div>}
  </>

  return <div className={'path-page flight-page'+(companionOpen?' with-companion':'')+(transfer?' is-transferring':'')}>
    <header className="space-nav"><Link className="space-brand" to={'/retrieval/' + runId}><span className="space-logo"><Compass size={23}/></span><span>人生实验室</span></Link><nav><button className={!['skills','versions'].includes(panel) ? 'active' : ''} onClick={() => setPanel('')}>我的星图</button><button className={panel === 'skills' ? 'active' : ''} onClick={() => setPanel('skills')}>成长星座</button>{run && <button onClick={() => {openCompanion({path:run}, true)}}><MessageCircle size={15}/>随航伙伴</button>}<button className={panel === 'versions' ? 'active' : ''} onClick={() => setPanel('versions')}><History size={15}/>航行记录</button></nav><div className="space-nav-actions">
      {user && tour && <PageTour key={tour} tour={tour} userId={user.id} steps={tourSteps} enabled={tourAvailable && !panel && !basis}
        autoStart={tour === 'galaxy' || (run?.status === 'ready' && run.journey_status === 'active' && stage?.id === currentId)}/>}
      <ThemeToggle/><AccountControls/><Link className="space-back" to={'/retrieval/' + runId}><ArrowLeft size={15}/>返回检索</Link></div></header>
    <div className="space-status"><span><span className={'space-dot' + (working ? ' pulse' : '')}/>{working ? '领航员正在规划' : run?.journey_status === 'paused' ? '已暂停，按自己的节奏来' : run?.journey_status === 'completed' ? '这段探索已完成' : run?.journey_status==='ended'?'这段探索已结束':'你的旅程，由你掌舵'}</span><button onClick={() => setPanel('trace')}>{connected ? '●' : '○'} Agent Trace {run?.operation && `· ${run.operation.tokens_used.toLocaleString()} tokens`}</button></div>
    {(error || query.error || run?.error) && <div className="space-error" role="alert">{error || query.error?.message || run?.error}<button disabled={busy} onClick={() => {if (run?.error && run.selection && run.operation?.kind === 'plan') void flyTo(run.selection.candidate_id, run.selection.custom_goal, 'retry', {}); else if (run?.error) void action('retry'); else {creating.current = false; setError(''); void query.refetch()}}}>重试</button></div>}
    {!run && <main className="space-loading"><LoaderCircle className="spin" size={30}/><h1>准备你的星图</h1><p>正在连接已保存的检索结果…</p></main>}
    {run && !plan && input?.kind !== 'selection' && input?.kind !== 'clarification' && <main className="space-loading"><img src={planetImage(2)} alt=""/><h1>{run.status === 'failed' ? '这次规划暂未完成' : '正在规划路径'}</h1><p>正在结合你的背景与检索证据，寻找不同的出发方向。</p>{working && <LoaderCircle className="spin"/>}</main>}
    {run && !plan && input?.kind === 'selection' && <main className="route-selection">{candidates}</main>}
    {input?.kind === 'clarification' && <main className="space-clarify"><Sparkles/><h1>出发前，再了解你一点。</h1><p>只补充会影响路线选择的信息；暂时不确定也可以直接说明。</p><form onSubmit={e => {e.preventDefault(); void respond({answers})}}>{input.data.questions?.map(q => <label key={q.id}>{q.question}<small>{q.reason}</small><textarea required maxLength={2000} value={answers[q.id] || ''} onChange={e => setAnswers({...answers, [q.id]: e.target.value})}/></label>)}<button className="space-primary" disabled={working}>保存并继续<ArrowRight size={16}/></button></form></main>}
    {plan && stage && <>
      <section className="space-heading"><div><span className="space-eyebrow">计划 V{run.version}</span><h1>{plan.title}</h1><p>{plan.goal}</p></div><div className="space-heading-actions"><button disabled={working} onClick={()=>setExperienceOpen(true)}>经历复盘</button><button disabled={working} onClick={() => setPanel('routes')}>切换航线</button><button disabled={working} onClick={() => setPanel('revise')}>调整计划</button><button aria-label={run.journey_status === 'paused' ? '继续探索' : '暂停探索'} disabled={working || ['completed','ended'].includes(run.journey_status)} onClick={() => void action('journey', {paused: run.journey_status !== 'paused'}, 'PATCH')}>{run.journey_status === 'paused' ? <Play size={15}/> : <Pause size={15}/>}</button></div></section>
      <StageRail stages={plan.stages} currentId={currentId||null} selectedId={stage.id} done={done} select={inspectStage}/>
      <div className="expedition-layout"><main className="space-map-column"><div className="map-caption"><span><Compass size={15}/>你的成长航线</span><small>{completed} / {plan.stages.length} 颗星球已探索</small></div>
        <JourneyViewport stage={stage} index={galaxyPlanetIndex(routeGalaxyIndex(run.candidates, planCandidate(run)), plan.stages.indexOf(stage))} progress={run.progress} selectedTaskId={selectedTaskId} selectTask={inspectTask} companion={<CompanionSlot variant="map" context={{path:run,stageId:stage.id,task:stage.tasks.find(item => item.id === selectedTaskId)}}/>} {...rewards}/>
        <details className="space-limitations"><summary>规划依据与边界 · {plan.limitations.length} 条提醒</summary>{plan.limitations.map((text, i) => <p key={i}>{text}</p>)}<p>任务完成由你自行报告；预计投入不代表结果保证。</p></details>
      </main><aside ref={missionRef} className="mission-pane" id="mission-pane"><div className="mission-top"><span className="space-eyebrow">行动面板 · {String(plan.stages.indexOf(stage) + 1).padStart(2, '0')}</span><button className="mobile-map-back" onClick={() => window.scrollTo({top: 0, behavior: 'smooth'})}>返回星图 ↑</button><span className="mission-state">{stage.id === currentId ? '当前阶段' : '阶段预览'}</span></div><div className="mission-body"><h2>{stage.title}</h2><p>{stage.objective}</p><button className="basis-chip" onClick={() => setBasis(stage.basis)}>{basisLabel[stage.basis.kind]} ↗</button><div className="stage-criteria" data-tour="mission-criteria"><Flag size={15}/><div><strong>抵达的标志</strong><p>{stage.completion_criteria}</p>{stage.effort_hours_min != null && <small>预计投入 {stage.effort_hours_min}–{stage.effort_hours_max ?? stage.effort_hours_min} 小时</small>}</div></div>
        <div className="task-section-title"><h3>这一站的小行动</h3><span>{stage.tasks.length} 个任务</span></div>
        {!stage.tasks.length && <div className="unexpanded"><p>{stage.already_completed ? '根据已有记录，这一站已经完成。' : run.stage_preparations?.[stage.id] === 'failed' ? '这一站的任务暂未准备好，可以重试。' : run.stage_preparations?.[stage.id] === 'running' ? '正在为这一站规划具体任务。' : run.stage_preparations?.[stage.id] === 'queued' ? '这一站已加入后台规划队列。' : preparation.isError ? '后台准备尚未启动，可优先准备这一站。' : '这一站的具体任务尚未准备好。'}</p><button data-tour="mission-expand" disabled={working} onClick={() => void action('expand', {stage_id: stage.id, version: run.version})}>{run.stage_preparations?.[stage.id] === 'failed' ? '重新准备这一站' : '优先准备这一站'}</button></div>}
        <MissionTasks selectedTaskId={selectedTaskId} selectTask={selectTask} stage={stage} run={run} editable={!!editable} progress={progress} evidence={setBasis} help={task => {openCompanion({path: run, task, stageId: stage.id})}}/></div>
        <div className="mission-actions"><button className="space-primary" data-tour="mission-advance" disabled={!editable || stage.id !== currentId || !done(stage) || rewards.rewards.length>0} onClick={() => void advanceStage()}>{working ? <LoaderCircle size={17} className="spin"/> : <Rocket size={17}/>} {run.journey_status === 'completed' ? '探索已完成' : done(stage)&&rewards.rewards.length>0 ? '奶龙正在收集行动之星' : plan.stages.indexOf(stage) === plan.stages.length - 1 ? '完成这段探索' : '登舱，前往下一站'}<ArrowRight size={17}/></button></div></aside></div></>}
    {input?.kind === 'revision' && run?.pending_revision && <Dialog title="确认这次航线调整" close={() => {void respond({approve: false})}}><p>原计划：{plan?.title}</p><h3>{run.pending_revision.title}</h3>{run.pending_revision.stages.map(s => <div className="revision-stage" key={s.id}><strong>{s.title}</strong><p>{s.objective}</p></div>)}<p>已完成的行动记录会保留，只有确认后才保存新版本。</p><div className="dialog-actions"><button disabled={working} onClick={() => void respond({approve: false})}>保留原计划</button><button className="space-primary" disabled={working} onClick={() => void respond({approve: true})}>采用新计划</button></div></Dialog>}
    {panel && !(companionOpen && suspendedPanel === panel) && <Dialog
      headerAction={run && ['skills','versions','trace'].includes(panel) ? <CompanionPageHelp onClick={() => {setSuspendedPanel(panel);openCompanion()}}/> : undefined}
      guide={panel === 'routes' && user && !!run?.candidates.length && tourAvailable
      ? <PageTour tour="galaxy" userId={user.id} steps={galaxyTour}/> : undefined} title={({routes: '选择另一条航线', revise: '调整你的探索计划', trace: '路径 Agent · 运行轨迹', versions: '航行记录与计划版本', skills: '你的成长星座'} as Record<string, string>)[panel]} close={() => {setPanel(''); setHistorical(null)}}>
      {panel === 'routes' && candidates}
      {panel === 'revise' && <form onSubmit={e => {e.preventDefault(); void action('revise', {version: run?.version, instruction: revision}); setPanel('')}}><p>说说你的新情况，例如每周时间减少、目标变化、已有能力或遇到困难。新计划需要你确认后才生效。</p><textarea required minLength={5} maxLength={3000} value={revision} onChange={e => setRevision(e.target.value)} placeholder="我每周只能投入 4 小时，希望降低强度，先验证方向…"/><button className="space-primary" disabled={working || revision.trim().length < 5}>生成调整方案</button></form>}
      {panel === 'trace' && <><p className="space-muted">展示工作流节点、证据校验和预算使用，不展示模型内部思考。{connected ? '实时连接中' : '连接恢复中，页面仍会轮询更新'}</p>{run?.operation && <p>本次操作：{run.operation.kind} · {run.operation.tokens_used} / {run.operation.limits.tokens} tokens · {Math.round(run.operation.elapsed_seconds)} / {run.operation.limits.seconds} 秒</p>}<ol className="path-events">{events.map(event => <li key={event.sequence}><small>{new Date(event.occurred_at * 1000).toLocaleTimeString()} · {event.node}</small><strong>{event.title}</strong><details><summary>节点数据</summary><pre>{JSON.stringify(event.payload, null, 2)}</pre></details></li>)}</ol></>}
      {panel === 'versions' && <><p>所有进度保存在本地。旧版本只读，切换方向不会抹去已经完成的行动。</p>{run?.versions.slice().reverse().map(v => <button className="version-row" key={v.version} onClick={() => {pathApi.version(run.id, v.version).then(setHistorical).catch(e => setError(e.message))}}><span>V{v.version} · {v.title}<small>{v.reason}</small></span><ChevronRight size={16}/></button>)}{historical && <section><h3>V{historical.version} · {historical.title}</h3>{historical.stages.map(s => <p key={s.id}>{s.title} — {s.objective}</p>)}</section>}</>}
      {panel === 'skills' && <><p className="space-muted">每颗星都来自你已完成的行动。点击一个能力标签，回看它背后的真实记录。</p><GrowthConstellation work={run?.completed_work || []}/><p className="growth-disclaimer">能力标签由任务提取，完成状态来自你的反馈，不代表外部能力认证。</p></>}
    </Dialog>}
    {basis && <Dialog title={basisLabel[basis.kind]} close={() => setBasis(null)}>
      <div className="route-basis-detail">
        <p className="basis-explanation">{basis.explanation}</p>
        {basis.validation_action && <section className="basis-validation">
          <h3>验证方法</h3><p>{basis.validation_action}</p>
        </section>}
        {basis.evidence_ids.map(id => {
          const evidence = run?.evidence_catalog[id]
          if (!evidence) return null
          const {source} = evidence
          return <figure key={id} className="basis-citation">
            <blockquote>“{evidence.quote}”</blockquote>
            <figcaption>
              {evidence.value && <p>{evidence.value}</p>}
              {source.url && /^(https?:\/\/|\/shared-cases\/)/.test(source.url) &&
                <a href={source.url} target="_blank" rel="noreferrer">{source.title || '查看来源'} ↗</a>}
            </figcaption>
          </figure>
        })}
        {!basis.evidence_ids.length && <p className="space-muted">这条建议没有直接案例引文，需要结合你的实际情况验证。</p>}
      </div>
    </Dialog>}
    {run && experienceOpen && <ExperiencePanel path={run} close={()=>setExperienceOpen(false)} refresh={()=>{void cache.invalidateQueries({queryKey:['path',runId]});void cache.invalidateQueries({queryKey:['path-entry',runId]})}}/>}
    {toast && <div className="journey-toast" role="status"><Star size={16} fill="currentColor"/><span>{toast}</span></div>}
    {transfer && hiddenFlight === transfer.id && !flightReady && <div className="flight-background-status" role="status"><Rocket size={18}/>{transfer.kind === 'route' ? '正在为你规划航线' : '正在准备下一站的任务'} <button onClick={() => setHiddenFlight('')}>查看飞行</button></div>}
    {transfer && hiddenFlight !== transfer.id && <TransferJourney key={transfer.id} transfer={transfer} ready={flightReady} candidates={run?.candidates || []} finish={finishTransfer}/>}
  </div>
}
