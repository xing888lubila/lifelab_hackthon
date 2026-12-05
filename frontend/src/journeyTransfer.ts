import type { PathRun } from './pathTypes'

export interface JourneyTransfer {
  id:string; kind:'stage'|'route'; fromTitle:string; toTitle:string
  fromCandidateId?:string|null; toCandidateId?:string|null
  fromIndex:number; toIndex:number; destinationStage:string; toStageId?:string; stageCount?:number
}

export function planCandidate(run: PathRun) {
  return run.plan?.candidate_id ?? (run.plan?.route_id === run.selection?.route_id ? run.selection?.candidate_id : null)
}

/** Compare persisted positions, never a selected preview or an in-flight API request. */
export function confirmedTransfer(before:PathRun|null|undefined,after:PathRun|null|undefined):JourneyTransfer|null {
  if(!before?.plan||!after?.plan||before.id!==after.id||after.version<before.version)return null
  const fromIndex=before.plan.stages.findIndex(stage=>stage.id===before.current_stage_id)
  const toIndex=after.plan.stages.findIndex(stage=>stage.id===after.current_stage_id)
  if(fromIndex<0||toIndex<0)return null
  const from=before.plan.stages[fromIndex],to=after.plan.stages[toIndex]
  const fromRoute=before.plan.route_id||before.plan.candidate_id
  const toRoute=after.plan.route_id||after.plan.candidate_id
  const routeChanged=!!fromRoute&&!!toRoute&&fromRoute!==toRoute
  if(routeChanged){
    if(after.status!=='ready'||after.error||after.version<=before.version)return null
    return {id:`${after.id}:route:${toRoute}:${after.version}`,kind:'route',fromCandidateId:planCandidate(before),toCandidateId:planCandidate(after),fromTitle:from.title,toTitle:after.plan.title,fromIndex,toIndex,destinationStage:to.title,stageCount:after.plan.stages.length}
  }
  // A plan revision or a read-only preview is not a completed-stage departure.
  if(from.id===to.id||toIndex<=fromIndex||after.operation?.kind==='revise'||after.journey_status==='completed'||after.journey_status==='ended')return null
  const complete=from.already_completed||from.tasks.length>0&&from.tasks.every(task=>['completed','skipped'].includes(after.progress[from.id+':'+task.id]?.status||'pending'))
  if(!complete)return null
  return stageFlight(after, fromIndex, toIndex)
}

function stageFlight(run: PathRun, fromIndex: number, toIndex: number): JourneyTransfer {
  const plan = run.plan!
  const from = plan.stages[fromIndex], to = plan.stages[toIndex]
  return {id:`${run.id}:stage:${from.id}:${to.id}`, kind:'stage',
    fromCandidateId:planCandidate(run), toCandidateId:planCandidate(run), fromIndex, toIndex,
    fromTitle:from.title, toTitle:to.title, destinationStage:to.title, toStageId:to.id}
}

export function nextStageDeparture(run: PathRun): RouteDeparture | null {
  const plan = run.plan
  if (!plan) return null
  const index = plan.stages.findIndex(stage => stage.id === run.current_stage_id)
  const next = plan.stages.findIndex((stage,i) => i > index && !stage.already_completed)
  if (index < 0 || next < 0) return null
  return {expectedRoute: plan.route_id ?? run.selection?.route_id ?? null, flight:stageFlight(run,index,next)}
}

export function stageReady(flight: JourneyTransfer, run: PathRun | undefined | null) {
  const destination = run?.plan?.stages.find(stage => stage.id === flight.toStageId)
  return !!destination && run?.current_stage_id === destination.id && destination.tasks.length > 0 && !run.error
}

export interface RouteDeparture {
  flight: JourneyTransfer
  expectedRoute: string | null
}

export function startDeparture(run: PathRun, candidateId: string | null, customGoal: string, id: string, savedRouteId?: string): RouteDeparture {
  const index = run.plan?.stages.findIndex(stage => stage.id === run.current_stage_id) ?? -1
  const candidate = run.candidates.find(option => option.id === candidateId)
  const title = candidate?.title || customGoal
  const normalizeGoal = (goal: string) => goal.normalize('NFC').trim().replace(/\s+/g, ' ')
  const saved = candidateId ? undefined : run.planned_routes?.find(route => savedRouteId ? route.route_id === savedRouteId
    : !route.candidate_id && normalizeGoal(route.custom_goal) === normalizeGoal(customGoal))
  return {
    expectedRoute: null,
    flight: {
      id, kind: 'route', fromTitle: run.plan?.stages[index]?.title || '出发空间站',
      toTitle: title, destinationStage: '目标星系', fromIndex: index, toIndex: -1,
      stageCount: candidate?.stage_count ?? saved?.stage_count ?? 4,
      fromCandidateId: planCandidate(run), toCandidateId: candidateId,
    },
  }
}

export function arrivedAt(departure: RouteDeparture, run: PathRun | null | undefined): boolean {
  if (departure.flight.kind === 'stage') {
    return (!departure.expectedRoute || run?.plan?.route_id === departure.expectedRoute) && stageReady(departure.flight,run)
  }
  if (!run || run.status !== 'ready' || run.error || !departure.expectedRoute || !run.plan) return false
  return run.selection?.route_id === departure.expectedRoute && run.plan.route_id === departure.expectedRoute &&
    (run.plan.candidate_id ?? run.selection?.candidate_id ?? null) === departure.flight.toCandidateId &&
    run.plan.stages.some(stage => stage.id === run.current_stage_id)
}
