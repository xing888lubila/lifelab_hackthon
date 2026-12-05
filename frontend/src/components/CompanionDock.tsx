import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { matchPath, useLocation } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { LoaderCircle, MessageCircle, X } from 'lucide-react'
import type { CompanionPageLocation, CompanionScreen } from '../companionPage'
import { pathApi } from '../pathApi'
import type { PathRun, PathTask } from '../pathTypes'
import { useAuth } from '../AuthProvider'
import { CompanionPanel, type CompanionMiniChat } from './CompanionPanel'
import { CompanionMini } from './CompanionMini'
import './companion-dock.css'

type TaskContext = {path: PathRun; task?: PathTask; stageId?: string}
type SlotOptions = {context?: TaskContext; beforeOpen?: () => void}
type Slot = {node: HTMLDivElement; variant: 'home' | 'map' | 'dock'; options: RefObject<SlotOptions>}
const DockContext = createContext<{
  openCompanion: (context?: TaskContext, preserveScope?: boolean) => void
  isOpen: boolean
  register: (slot: Slot) => () => void
  registerScreen: (screen: RefObject<CompanionScreen>) => () => void
  syncLinkedTask: (context?: TaskContext) => void
} | null>(null)
export function useCompanion() {
  const value = useContext(DockContext)
  if (!value) throw new Error('CompanionProvider is required')
  return value
}

// The page owns its UI state. Reading the committed screen at submission also
// covers navigation while the same conversation is open.
export function useCompanionPage(location: CompanionPageLocation, stageId?: string, taskId?: string) {
  const {registerScreen} = useCompanion()
  const screen = useRef<CompanionScreen>({location,stageId,taskId})
  useLayoutEffect(() => {screen.current = {location,stageId,taskId}}, [location,stageId,taskId])
  useLayoutEffect(() => registerScreen(screen), [registerScreen])
}

export function CompanionPageHelp({onClick}: {onClick: () => void}) {
  return <button type="button" className="companion-page-help" onClick={onClick} aria-label="和奶龙聊聊当前页面" title="和奶龙聊聊当前页面"><MessageCircle size={17}/><span>和奶龙聊聊</span></button>
}

// The launcher lives at the page's existing mascot position. The conversation stays
// mounted in the provider when the route picker opens above the mission viewport.
export function CompanionSlot({variant, context, beforeOpen}: SlotOptions & {variant: Slot['variant']}) {
  const {register,syncLinkedTask} = useCompanion()
  const node = useRef<HTMLDivElement>(null)
  const options = useRef<SlotOptions>({context,beforeOpen})
  useLayoutEffect(() => {options.current = {context,beforeOpen}}, [context,beforeOpen])
  useLayoutEffect(() => {syncLinkedTask(options.current.context)}, [
    context?.path.id, context?.path.version, context?.stageId, context?.task?.id, syncLinkedTask,
  ])
  useLayoutEffect(() => {
    if (node.current) return register({node:node.current, variant, options})
  }, [register,variant])
  return <div className={'companion-placement placement-' + variant} ref={node}/>
}

export function CompanionProvider({children}: {children: ReactNode}) {
  const location = useLocation()
  const {user, openKey} = useAuth()
  const cache = useQueryClient()
  const [open, setOpen] = useState(false)
  const [personal, setPersonal] = useState(false)
  const [lastPath, setLastPath] = useState<PathRun | null>(null)
  const [taskContext, setTaskContext] = useState<TaskContext | null>(null)
  const activeScreen = useRef<RefObject<CompanionScreen> | null>(null)
  const registerScreen = useCallback((screen: RefObject<CompanionScreen>) => {
    activeScreen.current = screen
    return () => {if (activeScreen.current === screen) activeScreen.current = null}
  }, [])
  const readScreen = useCallback(() => activeScreen.current?.current, [])
  const syncLinkedTask = useCallback((current?: TaskContext) => {
    if (!current?.stageId) return
    setTaskContext(linked => {
      if (!linked?.stageId || linked.path.id !== current.path.id) return linked
      if (linked.stageId === current.stageId && linked.task?.id === current.task?.id && linked.path.version === current.path.version) return linked
      return current
    })
  }, [])
  const [slots, setSlots] = useState<Slot[]>([])
  const opener = useRef<HTMLElement | null>(null)
  const register = useCallback((slot: Slot) => {
    setSlots(previous => [...previous, slot])
    return () => setSlots(previous => previous.filter(item => item !== slot))
  }, [])
  const slot = slots.find(item => item.node.closest('dialog')) ?? slots.at(-1)
  const match = matchPath('/explore/:runId', location.pathname) || matchPath('/retrieval/:runId', location.pathname)
  const runId = match?.params.runId
  const hidden = location.pathname === '/admin' || location.pathname.startsWith('/shared-cases/')
  const exploring = location.pathname.startsWith('/explore/')
  const floating = location.pathname.startsWith('/retrieval/')
  const lookup = useQuery({queryKey: ['path', runId], queryFn: () => pathApi.lookup(runId!), enabled: !!runId && !hidden})
  const currentPath = runId ? lookup.data ?? null : lastPath
  const path = personal ? null : currentPath
  const task = taskContext?.path.id === path?.id ? taskContext?.task || null : null
  const resolvingPath = !!runId && !personal && !lookup.data && (lookup.isPending || lookup.isError)

  useEffect(() => {setTaskContext(null)}, [runId])
  useEffect(() => {if (lookup.data?.plan) setLastPath(lookup.data)}, [lookup.data])
  useEffect(() => {if (hidden) setOpen(false)}, [hidden])
  const refreshPath = () => {
    if (!path) return
    void cache.invalidateQueries({queryKey: ['path', path.retrieval_run_id]})
    void cache.invalidateQueries({queryKey: ['path-entry', path.retrieval_run_id]})
    if (!runId) void pathApi.lookup(path.retrieval_run_id).then(value => setLastPath(old => old?.id === path.id && value?.plan ? value : old)).catch(() => {})
  }
  const openCompanion = (context?: TaskContext, preserveScope = false) => {
    if (!open) opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    else requestAnimationFrame(() => document.querySelector<HTMLElement>('#global-companion-panel[open] .buddy-composer textarea')?.focus({preventScroll:true}))
    if (!context && !currentPath && !resolvingPath) setPersonal(true)
    if (!context && readScreen()?.location.page !== 'mission') setTaskContext(null)
    if (context && !(preserveScope && personal)) {
      cache.setQueryData(['path', context.path.retrieval_run_id], context.path)
      setLastPath(context.path); setTaskContext(context); setPersonal(false)
    }
    setOpen(true)
  }
  const close = () => {
    setOpen(false)
    requestAnimationFrame(() => {
      const target = opener.current?.isConnected && !opener.current.closest('dialog:not([open])')
        ? opener.current : document.querySelector<HTMLElement>('[data-companion-anchor]')
      target?.focus({preventScroll:true})
    })
  }
  function renderMini(chat: CompanionMiniChat) {
    if (!user || (!slot && !floating)) return null
    if (resolvingPath && lookup.isPending) return null
    const context = slot?.options.current.context
    const latest = chat.latestTurn
    const mini = <CompanionMini variant={slot?.variant ?? 'dock'} panelOpen={open}
      draft={chat.draft} onDraftChange={chat.setDraft}
      onAppendTranscript={text => chat.setDraft(old => (old + (old && !/\s$/.test(old) ? ' ' : '') + text).slice(0, 6000))}
      busy={chat.running} error={chat.error || latest?.error || null}
      lastUserText={latest?.input.text} lastReply={latest?.reply?.message} replyStatus={latest?.status} replyRead={chat.replyRead}
      onActivate={() => {
        if (context && !personal) setTaskContext(context)
        if (!resolvingPath) void chat.activate()
      }}
      onSend={async text => {
        if (resolvingPath) {openCompanion(); return false}
        if (!currentPath) setPersonal(true)
        const source = slot?.options.current.context
        return chat.send(text, source && !personal ? {stageId:source.stageId,taskId:source.task?.id} : undefined)
      }}
      onOpenChat={() => {
        slot?.options.current.beforeOpen?.()
        openCompanion(personal ? undefined : context)
      }}
    />
    return slot ? createPortal(mini, slot.node) : <div className="companion-dock">{mini}</div>
  }
  return <DockContext.Provider value={{openCompanion, isOpen:open, register, registerScreen, syncLinkedTask}}>{children}
    {user && !hidden && <>
      {open && resolvingPath && <div className="companion-dock-notice" role={lookup.isError ? 'alert' : 'status'}>
        {lookup.isError ? <>航程暂未载入<button onClick={() => void lookup.refetch()}>重试</button><button onClick={() => setPersonal(true)}>先聊聊</button></> :
          <><LoaderCircle size={16} className="spin"/>正在读取当前航程…</>}
        <button onClick={close} aria-label="关闭"><X size={16}/></button>
      </div>}
      <CompanionPanel key={JSON.stringify([user.id, path?.id, resolvingPath])} userId={user.id} journey={exploring} open={open && !resolvingPath}
        renderMini={renderMini} readScreen={readScreen} path={path} task={task} stageId={taskContext?.stageId} close={close} unlink={() => setTaskContext(null)} refreshPath={refreshPath}
        contextControls={<div className="buddy-scope-switch">
          <button aria-pressed={!path} onClick={() => {setPersonal(true); setTaskContext(null)}}>日常陪伴</button>
          {currentPath && <button aria-pressed={!!path} onClick={() => setPersonal(false)}>聊聊这条航线</button>}
          {!user.model_configured && <button className="buddy-key-reminder" onClick={openKey}>设置 API Key</button>}
        </div>}/>
    </>}
  </DockContext.Provider>
}
