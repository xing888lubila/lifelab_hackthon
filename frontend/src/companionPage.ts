type PageView =
  | {page: 'home'; view: 'compose'}
  | {page: 'archive'; view: 'all' | 'running' | 'finished'}
  | {page: 'retrieval'; view: 'loading' | 'load_error' | 'running' | 'awaiting_input' | 'finished' | 'empty' | 'unavailable' | 'cancelled' | 'failed' | 'trace' | 'evidence'}
  | {page: 'galaxy'; view: 'select' | 'compare' | 'switch' | 'switch_compare' | 'planning' | 'clarification' | 'failed' | 'trace' | 'evidence' | 'transfer'}
  | {page: 'mission'; view: 'current_stage' | 'stage_preview' | 'paused' | 'completed' | 'ended' | 'revision' | 'revision_confirm' | 'experience' | 'trace' | 'evidence' | 'transfer'}
  | {page: 'growth'; view: 'skills'}
  | {page: 'flight_log'; view: 'versions' | 'version_detail'}

export type CompanionPageLocation = PageView & {
  retrieval_run_id?: string
  candidate_id?: string
  plan_version?: number
  viewed_stage_id?: string
}

export type CompanionScreen = {
  location: CompanionPageLocation
  stageId?: string
  taskId?: string
}

// Retransmitting a failed request keeps its id only when the user is still
// asking about the same screen. Explicit retry uses the original payload.
export function sameCompanionPage(a?: CompanionPageLocation, b?: CompanionPageLocation) {
  if (!a || !b) return a === b
  return a.page === b.page && a.view === b.view &&
    a.retrieval_run_id === b.retrieval_run_id && a.candidate_id === b.candidate_id &&
    a.plan_version === b.plan_version && a.viewed_stage_id === b.viewed_stage_id
}
