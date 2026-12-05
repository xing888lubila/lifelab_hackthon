import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUp, AudioLines, ChevronUp, CircleCheck, Square, SquarePen, X } from 'lucide-react'
import { MiniMascot } from './mini/MiniMascot'
import { useMiniVoice } from './mini/useMiniVoice'
import './companion-mini.css'

export interface CompanionMiniProps {
  variant: 'home' | 'map' | 'dock'
  draft: string
  onDraftChange: (value: string) => void
  onAppendTranscript?: (text: string) => void
  onSend: (text: string) => boolean | Promise<boolean>
  onOpenChat: () => void
  onActivate?: () => void
  busy?: boolean
  disabled?: boolean
  panelOpen?: boolean
  lastUserText?: string | null
  lastReply?: string | null
  replyStatus?: string
  replyRead?: boolean
  error?: string | null
  className?: string
}

const focusable = 'a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex="0"]'

export function CompanionMini({
  variant, draft, onDraftChange, onAppendTranscript, onSend, onOpenChat, onActivate,
  busy = false, disabled = false, panelOpen = false, lastUserText, lastReply, replyStatus, replyRead = false, error, className = '',
}: CompanionMiniProps) {
  const root = useRef<HTMLDivElement>(null)
  const pet = useRef<HTMLButtonElement>(null)
  const tools = useRef<HTMLDivElement>(null)
  const controls = useRef<HTMLDivElement>(null)
  const statusSlot = useRef<HTMLDivElement>(null)
  const statusCard = useRef<HTMLDivElement>(null)
  const restoreStatusFocus = useRef(false)
  const editor = useRef<HTMLTextAreaElement>(null)
  const firstTool = useRef<HTMLButtonElement>(null)
  const focusEditor = useRef(false)
  const suppressFocus = useRef(false)
  const hoverTimer = useRef<number | undefined>(undefined)
  const sending = useRef(false)
  const alive = useRef(false)
  const [over, setOver] = useState(false)
  const [toolsAbove, setToolsAbove] = useState(false)
  const [focused, setFocused] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [quick, setQuick] = useState(false)
  const [showVoice, setShowVoice] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [sendError, setSendError] = useState('')
  const [replying, setReplying] = useState(false)
  const lastResponse = useRef(lastReply)
  const currentDraft = useRef(draft)
  useLayoutEffect(() => { currentDraft.current = draft }, [draft])
  const id = useId()
  const visible = !panelOpen && (quick || (!dismissed && (over || focused || pinned)))
  const owner = root.current?.closest('dialog[open],[role="dialog"],[role="alertdialog"]') ?? document.body
  const append = (text: string) => {
    if (onAppendTranscript) onAppendTranscript(text)
    else {
      const previous = currentDraft.current
      onDraftChange((previous + (previous && !/\s$/.test(previous) ? ' ' : '') + text).slice(0, 6000))
    }
  }
  const voice = useMiniVoice(append)
  const thinking = busy || submitting
  const message = sendError || error
  const awaitingActions = replyStatus === 'awaiting_actions'
  const hasReply = !replyRead && (replyStatus === 'completed' || awaitingActions) && !!lastReply?.trim() && !message && !thinking && !voice.isListening
  const showStatus = !panelOpen && (!replyRead || thinking || voice.isListening || !!message)
  const stackedStatus = showStatus && visible && toolsAbove
  const replyLabel = awaitingActions ? '查看待确认事项' : '查看奶龙的回复'
  const status = voice.isListening
    ? ({ starting: '正在开启麦克风', stopping: '正在整理听写', listening: '正在听你说' } as Record<string, string>)[voice.status]
    : thinking ? '正在思考' : message ? '查看消息提示' : hasReply ? replyLabel : quick ? '等你写下想说的话' : '在这里陪你'

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; window.clearTimeout(hoverTimer.current) }
  }, [])

  useEffect(() => {
    const received = lastReply && lastReply !== lastResponse.current
    lastResponse.current = lastReply
    setReplying(!!received)
    if (!received) return
    const timer = window.setTimeout(() => setReplying(false), 2800)
    return () => window.clearTimeout(timer)
  }, [lastReply])

  function inside(node: EventTarget | null) {
    return node instanceof Node && (root.current?.contains(node) || tools.current?.contains(node))
  }

  function close(restoreFocus = false) {
    voice.cancel()
    setQuick(false)
    setPinned(false)
    setShowVoice(false)
    setFocused(false)
    setOver(false)
    setDismissed(true)
    if (restoreFocus) {
      suppressFocus.current = true
      pet.current?.focus({ preventScroll: true })
      suppressFocus.current = false
    }
  }

  useEffect(() => {
    if (panelOpen) close()
  }, [panelOpen, voice.cancel])

  useEffect(() => {
    if (!visible) return
    function outside(event: PointerEvent) {
      if (inside(event.target)) return
      setFocused(false)
      setPinned(false)
      setOver(false)
      if (!currentDraft.current.trim() && !voice.isListening) {
        setQuick(false)
        setDismissed(true)
      }
    }
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      // A modal stacked above the Mini owns its own Escape key.
      const dialogs = document.querySelectorAll('dialog:modal,[role="dialog"][aria-modal="true"],[role="alertdialog"][aria-modal="true"]')
      const top = Array.from(dialogs).at(-1)
      if (top && !top.contains(root.current)) return
      if (inside(document.activeElement) || quick) {
        event.preventDefault()
        event.stopPropagation()
        close(true)
      } else close()
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape, true)
    }
  }, [visible, quick, voice.isListening, voice.cancel])

  useLayoutEffect(() => {
    if (!visible) {
      setToolsAbove(false)
      return
    }
    if (!pet.current || !tools.current || !controls.current) return
    const anchor = pet.current
    const layer = tools.current
    const toolBlock = controls.current
    if (restoreStatusFocus.current) {
      restoreStatusFocus.current = false
      statusCard.current?.querySelector('button')?.focus({ preventScroll: true })
    }
    function place() {
      const rect = anchor.getBoundingClientRect()
      const viewport = window.visualViewport
      const viewportLeft = viewport?.offsetLeft ?? 0
      const viewportTop = viewport?.offsetTop ?? 0
      const viewportRight = viewportLeft + (viewport?.width ?? document.documentElement.clientWidth)
      const viewportBottom = viewportTop + (viewport?.height ?? document.documentElement.clientHeight)
      const dialog = owner === document.body ? null : owner.getBoundingClientRect()
      const left = Math.max(viewportLeft, dialog?.left ?? viewportLeft)
      const top = Math.max(viewportTop, dialog?.top ?? viewportTop)
      const width = Math.min(viewportRight, dialog?.right ?? viewportRight) - left
      const height = Math.min(viewportBottom, dialog?.bottom ?? viewportBottom) - top
      const margin = 8, gap = 3
      const bound = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))
      layer.style.maxWidth = Math.max(1, width - margin * 2) + 'px'
      layer.style.maxHeight = Math.max(1, height - margin * 2) + 'px'
      // A transformed, scrolled dialog establishes its own origin for fixed descendants.
      layer.style.left = '0px'
      layer.style.top = '0px'
      const panel = layer.getBoundingClientRect()
      const scaleX = panel.width / (layer.offsetWidth || 1) || 1
      const scaleY = panel.height / (layer.offsetHeight || 1) || 1
      const slot = statusSlot.current
      const card = statusCard.current
      if (slot && card) {
        // Keep the mascot anchored when its status moves into the floating stack.
        slot.style.setProperty('--mini-status-height', card.offsetHeight + 'px')
        layer.style.setProperty('--mini-status-width', slot.getBoundingClientRect().width / scaleX + 'px')
      }
      const center = rect.left + rect.width / 2
      const blockLeft = bound(center - panel.width / 2, left + margin, left + width - margin - panel.width)
      const below = top + height - margin - rect.bottom - gap
      const above = rect.top - gap - top - margin
      const upward = toolBlock.getBoundingClientRect().height > below && above > below
      if (upward !== stackedStatus && card?.contains(document.activeElement)) restoreStatusFocus.current = true
      setToolsAbove(upward)
      const blockTop = upward ? rect.top - panel.height - gap : rect.bottom + gap
      layer.dataset.side = upward ? 'above' : 'below'
      layer.style.left = (blockLeft - panel.left) / scaleX + 'px'
      layer.style.top = (bound(blockTop, top + margin, top + height - margin - panel.height) - panel.top) / scaleY + 'px'
      const pill = toolBlock.firstElementChild as HTMLElement
      pill.style.marginLeft = bound((center - blockLeft) / scaleX - pill.offsetWidth / 2, 0, layer.offsetWidth - pill.offsetWidth) + 'px'
      if (stackedStatus && card) {
        card.style.marginLeft = bound((center - blockLeft) / scaleX - card.offsetWidth / 2, 0, layer.offsetWidth - card.offsetWidth) + 'px'
      }
      layer.style.visibility = 'visible'
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(anchor)
    observer.observe(layer)
    observer.observe(toolBlock)
    if (statusSlot.current) observer.observe(statusSlot.current)
    if (statusCard.current) observer.observe(statusCard.current)
    if (owner !== document.body) {
      observer.observe(owner)
      owner.addEventListener('animationend', place)
    }
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    window.visualViewport?.addEventListener('resize', place)
    window.visualViewport?.addEventListener('scroll', place)
    return () => {
      observer.disconnect()
      owner.removeEventListener('animationend', place)
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('scroll', place)
    }
  }, [visible, quick, owner, showStatus, stackedStatus])

  useLayoutEffect(() => {
    if (quick && focusEditor.current) {
      editor.current?.focus({ preventScroll: true })
      focusEditor.current = false
    }
  }, [quick])

  function showEditor() {
    onActivate?.()
    if (voice.isListening) voice.stop()
    setShowVoice(false)
    setSendError('')
    if (quick) editor.current?.focus({ preventScroll: true })
    else { focusEditor.current = true; setQuick(true) }
  }

  function toggleVoice() {
    onActivate?.()
    focusEditor.current = false
    setShowVoice(true)
    setQuick(true)
    if (voice.isListening) voice.stop()
    else voice.start()
  }

  function openFull() {
    if (voice.isListening) voice.commit()
    close(true)
    onOpenChat()
  }

  async function submit() {
    const text = (editor.current?.value ?? currentDraft.current).trim()
    if (!text || thinking || disabled || sending.current || voice.isListening) return
    sending.current = true
    setSubmitting(true)
    setSendError('')
    try {
      const accepted = await onSend(text)
      if (!alive.current) return
      if (!accepted) setSendError('消息暂未发送，请重试或打开完整聊天。')
      else if (editor.current && (currentDraft.current.trim() === text || !currentDraft.current.trim())) close(true)
    } catch {
      if (alive.current) setSendError('消息暂未发送，请重试或打开完整聊天。')
    } finally {
      sending.current = false
      if (alive.current) setSubmitting(false)
    }
  }

  function enter() {
    window.clearTimeout(hoverTimer.current)
    setOver(true)
    setDismissed(false)
  }
  function leave() {
    window.clearTimeout(hoverTimer.current)
    hoverTimer.current = window.setTimeout(() => setOver(false), 175)
  }
  function tabOut(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab') return
    const buttons = Array.from(tools.current!.querySelectorAll<HTMLElement>(focusable))
    if (event.shiftKey && event.target === buttons[0]) {
      event.preventDefault()
      pet.current?.focus()
    } else if (!event.shiftKey && event.target === buttons.at(-1)) {
      const candidates = Array.from(owner.querySelectorAll<HTMLElement>(focusable))
        .filter(node => node.getClientRects().length && !tools.current?.contains(node) && !node.closest('[inert]'))
      const next = candidates[candidates.indexOf(pet.current!) + 1]
      if (next && next !== pet.current) { event.preventDefault(); next.focus() }
    }
  }

  const statusContent = <>
    {hasReply
      ? <CircleCheck className="companion-mini-reply-check" aria-hidden="true" size={17} strokeWidth={2.5}/>
      : <i aria-hidden="true" data-active={thinking || voice.isListening}/>}
    <span className="companion-mini-copy"><strong>{(!replyRead && lastUserText) || '奶龙随航'}</strong><span>{status}</span></span>
    {hasReply && <ChevronUp aria-hidden="true" size={14}/>}
  </>
  const focus = (event: React.FocusEvent) => {
    if (suppressFocus.current || (!visible && event.target !== pet.current)) return
    setFocused(true)
    if (root.current?.contains(document.activeElement) && document.activeElement?.matches(':focus-visible')) setDismissed(false)
  }
  const hoverPet = (event: React.PointerEvent) => { if (event.pointerType !== 'touch') enter() }
  const pointerAndFocus = {
    onPointerEnter: (event: React.PointerEvent) => { if (visible) hoverPet(event) },
    onPointerLeave: (event: React.PointerEvent) => { if (event.pointerType !== 'touch') leave() },
    onFocusCapture: focus,
    onBlurCapture: (event: React.FocusEvent) => { if (!inside(event.relatedTarget)) setFocused(false) },
  }
  const capsule = <div ref={statusCard} className="companion-mini-status" aria-live="polite">
    {message || hasReply
      ? <button type="button" className="companion-mini-capsule" title={message || lastReply || undefined}
          onClick={sendError && !error && !panelOpen ? showEditor : openFull}>{statusContent}</button>
      : <div className="companion-mini-capsule">{statusContent}</div>}
  </div>
  return <div ref={root} className={'companion-mini ' + className} data-mini-variant={variant} data-mini-active={visible} {...pointerAndFocus}>
    {showStatus && <div ref={statusSlot} className="companion-mini-status-slot">{!stackedStatus && capsule}</div>}
    <button type="button" ref={pet} data-companion-anchor className="companion-mini-pet" aria-label="奶龙随航，展开或收起工具"
      aria-expanded={visible} aria-controls={visible ? id : undefined}
      onPointerEnter={hoverPet}
      onKeyDown={event => {
        if (event.key === 'Tab' && !event.shiftKey && visible && firstTool.current) {
          event.preventDefault(); firstTool.current.focus()
        }
      }}
      onClick={() => {
        if (panelOpen) { onOpenChat(); return }
        onActivate?.()
        if (quick || (pinned && !dismissed)) close(true)
        else { setDismissed(false); setPinned(true) }
      }}>
      <MiniMascot state={voice.isListening ? 'listening' : thinking ? 'thinking' : replying ? 'replying' : 'idle'}/>
    </button>
    {visible && createPortal(<div id={id} ref={tools} className="companion-mini-float" data-mini-variant={variant} data-quick={quick}
      onKeyDown={tabOut} {...pointerAndFocus}>
      <div ref={controls} className="companion-mini-controls">
        <div className="companion-mini-tools" role="group" aria-label="随航工具">
          <button type="button" ref={firstTool} aria-label="文字输入" title="文字输入" aria-expanded={quick && !showVoice}
            onClick={() => quick && !showVoice ? close(true) : showEditor()}><SquarePen/></button>
          <button type="button" aria-label={voice.isListening ? '结束语音输入' : '语音输入'} title="语音输入" aria-pressed={voice.isListening} onClick={toggleVoice}>
            {voice.isListening ? <Square size={15} fill="currentColor"/> : <AudioLines/>}</button>
          <button type="button" aria-label="打开完整聊天" title="打开完整聊天" aria-haspopup="dialog" onClick={openFull}><ChevronUp/></button>
        </div>
        {quick && <form className="companion-mini-editor" aria-label="和奶龙说句话"
          onSubmit={event => { event.preventDefault(); event.stopPropagation(); void submit() }}>
          <header><strong>和奶龙说句话</strong><button type="button" aria-label="收起输入框" title="收起输入框" onClick={() => close(true)}><X size={16}/></button></header>
          <div className="companion-mini-input"><textarea ref={editor} aria-label="给奶龙的消息" rows={1} maxLength={6000}
            value={draft} placeholder={voice.isListening ? '听写结束后可以修改…' : '和奶龙说点什么…'}
            onChange={event => {
              currentDraft.current = event.target.value
              setSendError('')
              onDraftChange(event.target.value)
            }}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
                event.preventDefault(); event.stopPropagation(); void submit()
              }
            }}/>
            <button type="submit" aria-label="发送消息" disabled={!draft.trim() || thinking || disabled || voice.isListening}><ArrowUp size={18}/></button>
          </div>
          {showVoice && (voice.isListening || voice.error) && <div className="companion-mini-feedback" role="status">
            {voice.isListening ? voice.transcript || status + '…' : voice.error}
            {voice.isListening && <button type="button" onClick={() => { voice.cancel(); setShowVoice(false) }}>取消听写</button>}
          </div>}
          {message && <p className="companion-mini-feedback" role="alert">{error || sendError}</p>}
        </form>}
      </div>
      {stackedStatus && capsule}
    </div>, owner)}
  </div>
}
