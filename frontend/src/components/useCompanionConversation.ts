import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { QueryObserver, skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import { sameCompanionPage, type CompanionPageLocation, type CompanionScreen } from '../companionPage'
import { companionApi } from '../companionApi'
import type { CompanionPage, CompanionTurn } from '../companionApi'

type Mode = CompanionPage['session']['mode']
type Message = {text: string; mode: Mode; web_search: 'auto' | 'off'; stage_id: string | null; task_id: string | null; client_message_id: string; page_context?: CompanionPageLocation}
type Composer = {draft: string; pending?: Message}
export type CompanionMessageContext = {stageId?: string; taskId?: string}
export type CompanionMiniChat = {
  draft: string; setDraft: Dispatch<SetStateAction<string>>; activate(): Promise<void>; send(text?: string, context?: CompanionMessageContext): Promise<boolean>
  running: boolean; latestTurn: CompanionTurn | null; replyRead: boolean; error: string; retry(): Promise<void>
}

export function useCompanionConversation(userId: string, pathId: string | undefined, open: boolean,
  stageId: string | undefined, taskId: string | undefined, readScreen: () => CompanionScreen | undefined) {
  const cache = useQueryClient()
  const key = useMemo(() => ['companion', userId, pathId ?? null] as const, [userId, pathId])
  const composerKey = useMemo(() => [...key, 'composer'] as const, [key])
  // A controlled textarea must see its edit within the same input event. React Query's
  // usual React subscription schedules notifications, so subscribe to this local cache entry directly.
  const composerObserver = useMemo(() => new QueryObserver<Composer>(cache, {
    queryKey: composerKey, queryFn: skipToken, initialData: {draft: ''},
  }), [cache, composerKey])
  const subscribe = useCallback((onChange: () => void) => composerObserver.subscribe(onChange), [composerObserver])
  const readComposer = useCallback(() => composerObserver.getCurrentResult().data, [composerObserver])
  const composer = useSyncExternalStore(subscribe, readComposer, readComposer)
  const setDraft: CompanionMiniChat['setDraft'] = useCallback(value => {
    cache.setQueryData<Composer>(composerKey, old => old && {
      ...old, draft: typeof value === 'function' ? value(old.draft) : value,
    })
  }, [cache, composerKey])
  const load = useCallback(() => {
    const session = cache.getQueryData<CompanionPage>(key)?.session.id
    if (session) return companionApi.messages(session)
    return pathId ? companionApi.session(pathId) : companionApi.personal()
  }, [cache, key, pathId])
  const query = useQuery<CompanionPage>({queryKey: key, queryFn: load,
    enabled: q => open || !!q.state.data?.turns.some(turn => turn.status === 'running'),
    refetchInterval: q => q.state.data?.turns.some(turn => turn.status === 'running') ? 1200 : open ? 5000 : false,
  })
  const [pickedMode, setMode] = useState<Mode | null>(null)
  const [webEnabled, setWebEnabled] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const locked = useRef(false)
  const lastContext = useRef<CompanionMessageContext>({})
  const mounted = useRef(false)
  useLayoutEffect(() => {mounted.current = true; return () => {mounted.current = false}}, [])
  const data = query.data
  const latestTurn = data?.turns.at(-1) ?? null
  const running = submitting || !!data?.turns.some(turn => turn.status === 'running')
  const mode = pickedMode ?? data?.session.mode ?? 'auto'
  const draft = composer?.draft ?? ''

  async function activate() {
    try {await cache.fetchQuery({queryKey: key, queryFn: load, staleTime: 1500})}
    catch { /* React Query exposes the load error to both editors. */ }
  }
  function acknowledged(message: Message) {
    cache.setQueryData<Composer>(composerKey, old => {
      if (old?.pending?.client_message_id !== message.client_message_id) return old
      return {draft: old.draft.trim() === message.text ? '' : old.draft}
    })
  }
  useLayoutEffect(() => {
    const pending = composer?.pending
    if (pending && data?.turns.some(t => t.input.client_message_id === pending.client_message_id)) {
      acknowledged(pending)
      setError('')
    }
  }, [composer?.pending, data])

  async function accept(turn: CompanionTurn) {
    // An older snapshot may already be on the wire when the POST returns.
    await cache.cancelQueries({queryKey: key, exact: true})
    cache.setQueryData<CompanionPage>(key, page => {
      if (!page) return page
      const previous = page.turns.find(t => t.id === turn.id)
      const ordinal = previous?.ordinal ?? turn.ordinal ?? (page.turns.at(-1)?.ordinal ?? 0) + 1
      const turns = [...page.turns.filter(t => t.id !== turn.id), {...turn, ordinal}].sort((a, b) => a.ordinal - b.ordinal)
      return {...page, turns}
    })
    void cache.invalidateQueries({queryKey: key, exact: true})
  }
  async function submit(value?: string, context: CompanionMessageContext = {stageId, taskId}, retryMessage?: Message) {
    const text = (value ?? cache.getQueryData<Composer>(composerKey)?.draft ?? '').trim()
    if (!text || running || locked.current) return false
    if (value !== undefined) setDraft(value)
    const screen = readScreen()
    const liveMission = screen?.location.page === 'mission' && !!context.stageId
    const selectedStage = screen ? (liveMission ? screen.stageId : undefined) : context.stageId
    const selectedTask = screen ? (liveMission && context.taskId ? screen.taskId : undefined) : context.taskId
    locked.current = true
    lastContext.current = context
    setSubmitting(true); setError('')
    let message: Message | undefined
    try {
      const page = await cache.ensureQueryData({queryKey: key, queryFn: load})
      if (!mounted.current) return false
      const payload = {text, mode: pickedMode ?? page.session.mode, web_search: webEnabled ? 'auto' as const : 'off' as const,
        stage_id: pathId ? selectedStage ?? null : null, task_id: pathId ? selectedTask ?? null : null,
        page_context: screen?.location}
      const pending = cache.getQueryData<Composer>(composerKey)?.pending
      if (retryMessage) message = retryMessage
      else if (pending && pending.text === text && pending.mode === payload.mode && pending.web_search === payload.web_search &&
          pending.stage_id === payload.stage_id && pending.task_id === payload.task_id && sameCompanionPage(pending.page_context, payload.page_context)) message = pending
      else message = {...payload, client_message_id: crypto.randomUUID()}
      if (page.turns.some(t => t.input.client_message_id === message?.client_message_id)) {
        acknowledged(message); return true
      }
      if (page.turns.some(t => t.status === 'running')) return false
      const outgoing = message
      cache.setQueryData<Composer>(composerKey, old => old && {...old, pending: outgoing})
      const turn = await companionApi.send(page.session.id, outgoing)
      await accept(turn)
      acknowledged(outgoing)
      return true
    } catch (cause) {
      if (!mounted.current) return false
      const result = await query.refetch({cancelRefetch: false})
      if (message && result.data?.turns.some(t => t.input.client_message_id === message?.client_message_id)) {
        acknowledged(message); return true
      }
      setError((cause as Error).message)
      return false
    } finally {locked.current = false; if (mounted.current) setSubmitting(false)}
  }
  function send(value?: string, context?: CompanionMessageContext) {
    return submit(value, context)
  }
  async function retryTurn(turn: CompanionTurn) {
    if (locked.current || running || turn.reply || turn.status !== 'failed') return
    locked.current = true; setSubmitting(true); setError('')
    try {await accept(await companionApi.retry(turn.id))}
    catch (cause) {if (mounted.current) {setError((cause as Error).message); void query.refetch()}}
    finally {locked.current = false; if (mounted.current) setSubmitting(false)}
  }
  async function retry() {
    if (composer?.pending && composer.pending.text === draft.trim()) {
      await submit(draft, lastContext.current, composer.pending); return
    }
    if (error && draft.trim()) {await send(draft, lastContext.current); return}
    if (latestTurn?.status === 'failed' && !latestTurn.reply) {await retryTurn(latestTurn); return}
    if (query.error && draft.trim()) {await send(); return}
    setError(''); await activate()
  }
  return {query, key, data, draft, setDraft, activate, send, running, latestTurn, error, setError, retry, retryTurn,
    mode, setMode, webEnabled, setWebEnabled}
}
