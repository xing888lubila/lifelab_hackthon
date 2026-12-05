import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ArrowRight, CircleHelp } from 'lucide-react'
import { useTourHistory, type TourName } from '../useTourHistory'
import './page-tour.css'

export type TourStep = {
  target: string
  title: string
  body: string
  /** Enable only for controls that can be tried without submitting work or leaving the page. */
  allowInteraction?: boolean
}
type Props = { tour: TourName; userId: string; steps: readonly TourStep[]; autoStart?: boolean; enabled?: boolean }
type Box = { left: number; top: number; right: number; bottom: number }
type TourLocation = { target: HTMLElement; indices: number[]; index: number; box: Box; screen: Box }
const remembered = new Set<string>()
const focusables = 'a[href],button:not(:disabled),input:not(:disabled):not([type=hidden]),textarea:not(:disabled),select:not(:disabled),summary,[tabindex]:not([tabindex="-1"]),[contenteditable="true"]'
const modalSelector = 'dialog[open],[aria-modal="true"][role="dialog"],[aria-modal="true"][role="alertdialog"]'

function wasSeen(key: string) {
  try { return remembered.has(key) || localStorage.getItem(key) === 'seen' } catch { return remembered.has(key) }
}

function rememberLocally(key: string) {
  remembered.add(key)
  try { localStorage.setItem(key, 'seen') } catch { /* Storage can be disabled in private browsing. */ }
}

function visible(element: HTMLElement) {
  const bounds = element.getBoundingClientRect()
  return !element.closest('[inert],[hidden],[aria-hidden="true"],dialog:not([open])') &&
    bounds.width > 0 && bounds.height > 0 && getComputedStyle(element).visibility === 'visible'
}

function hasOtherDialog(owner: HTMLDialogElement | null) {
  return (owner !== null && !owner.open) ||
    [...document.querySelectorAll<HTMLElement>(modalSelector)].some(element => element !== owner && visible(element))
}

function visibleTarget(selector: string, owner: HTMLDialogElement | null) {
  return [...(owner ?? document).querySelectorAll<HTMLElement>(selector)].find(visible)
}

function viewport(): Box {
  const view = window.visualViewport
  const left = view?.offsetLeft ?? 0, top = view?.offsetTop ?? 0
  return { left, top, right: left + (view?.width ?? innerWidth), bottom: top + (view?.height ?? innerHeight) }
}

function targetViewport(owner: HTMLDialogElement | null, screen: Box): Box {
  if (!owner) return screen
  const bounds = owner.getBoundingClientRect()
  const header = owner.querySelector(':scope > header')?.getBoundingClientRect()
  return { left: Math.max(screen.left, bounds.left), top: Math.max(screen.top, header?.bottom ?? bounds.top),
    right: Math.min(screen.right, bounds.right), bottom: Math.min(screen.bottom, bounds.bottom) }
}

function clip(rect: DOMRect, screen: Box): Box {
  return { left: Math.max(screen.left, rect.left - 5), top: Math.max(screen.top, rect.top - 5),
    right: Math.min(screen.right, rect.right + 5), bottom: Math.min(screen.bottom, rect.bottom + 5) }
}

function sameBox(a: Box, b: Box) {
  return a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom
}

function cardPosition({ box, screen }: TourLocation, height: number) {
  const gap = 14, margin = 12, availableWidth = screen.right - screen.left - margin * 2
  const width = Math.min(354, availableWidth)
  const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
  const minX = screen.left + margin, maxX = screen.right - margin - width
  const minY = screen.top + margin, maxY = screen.bottom - margin - height
  let left = clamp((box.left + box.right - width) / 2, minX, maxX)
  let top = clamp(box.bottom + gap, minY, maxY)
  if (availableWidth > 620 && (box.right + gap <= maxX || box.left - gap - width >= minX)) {
    left = box.right + gap <= maxX ? box.right + gap : box.left - gap - width
    top = clamp((box.top + box.bottom - height) / 2, minY, maxY)
  } else if (box.bottom + gap > maxY && (box.top - gap - height >= minY || box.top - minY > screen.bottom - box.bottom)) {
    top = clamp(box.top - gap - height, minY, maxY)
  }
  return { left, top, width, maxHeight: Math.max(80, screen.bottom - screen.top - margin * 2) }
}

export function PageTour(props: Props) {
  if (!props.userId || props.enabled === false || props.steps.length === 0) return null
  return <AccountTour key={props.userId + ':' + props.tour} {...props} />
}

function AccountTour({ tour, userId, steps, autoStart = true }: Props) {
  const history = useTourHistory(userId)
  const storageKey = `lifelab:page-tour:v1:${encodeURIComponent(userId)}:${tour}`
  const [seen, setSeen] = useState(() => wasSeen(storageKey))
  const [index, setIndex] = useState<number | null>(null)
  const [location, setLocation] = useState<TourLocation | null>(null)
  const [cardHeight, setCardHeight] = useState(218)
  const card = useRef<HTMLElement>(null), replay = useRef<HTMLButtonElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)
  const lastTarget = useRef<HTMLElement | null>(null)
  const heading = useId(), description = useId(), progress = useId()
  const seenOnServer = history.seen.includes(tour)
  const {loaded, remember} = history
  const known = seen || seenOnServer
  const selectors = JSON.stringify(steps.map(step => step.target))

  useEffect(() => {
    if (seenOnServer && !seen) { rememberLocally(storageKey); setSeen(true) }
    if (loaded && seen && !seenOnServer) remember(tour)
  }, [seenOnServer, seen, storageKey, loaded, remember, tour])

  useEffect(() => {
    if (autoStart && loaded && !known) setIndex(current => current ?? 0)
  }, [autoStart, loaded, known])

  useLayoutEffect(() => {
    if (index === null) { lastTarget.current = null; setLocation(null); return }
    const targets: string[] = JSON.parse(selectors)
    let frame = 0
    const refresh = () => {
      const owner = replay.current?.closest('dialog') ?? null
      if (hasOtherDialog(owner)) { setLocation(null); lastTarget.current = null; return }
      const items = targets.map(selector => visibleTarget(selector, owner))
      const indices = items.flatMap((element, i) => element ? [i] : [])
      const current = indices.find(i => i >= index) ?? indices[indices.length - 1]
      const target = items[current]
      if (!target) { setLocation(null); return }
      const screen = viewport()
      const visibleArea = targetViewport(owner, screen)
      if (lastTarget.current !== target) {
        if (!previousFocus.current && document.activeElement instanceof HTMLElement) previousFocus.current = document.activeElement
        const bounds = target.getBoundingClientRect()
        if (bounds.top < visibleArea.top + 12 || bounds.bottom > visibleArea.bottom - 12 || bounds.left < visibleArea.left || bounds.right > visibleArea.right) {
          target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
        }
        lastTarget.current = target
        sizes.disconnect()
        sizes.observe(target)
      }
      const box = clip(target.getBoundingClientRect(), targetViewport(owner, screen))
      setLocation(previous => previous && previous.target === target && previous.index === current &&
        previous.indices.join() === indices.join() && sameBox(previous.box, box) && sameBox(previous.screen, screen)
        ? previous : { target, index: current, indices, box, screen })
    }
    const queue = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(refresh) }
    const sizes = new ResizeObserver(queue)
    const changes = new MutationObserver(records => {
      if (records.some(record => !(record.target instanceof Element && record.target.closest('[data-tour-overlay]')))) queue()
    })
    changes.observe(document.body, { subtree: true, childList: true, attributes: true,
      attributeFilter: ['class','style','open','hidden','inert','aria-hidden','aria-modal'] })
    refresh()
    window.addEventListener('resize', queue)
    window.addEventListener('scroll', queue, true)
    window.visualViewport?.addEventListener('resize', queue)
    window.visualViewport?.addEventListener('scroll', queue)
    return () => { cancelAnimationFrame(frame); sizes.disconnect(); changes.disconnect()
      window.removeEventListener('resize', queue); window.removeEventListener('scroll', queue, true)
      window.visualViewport?.removeEventListener('resize', queue); window.visualViewport?.removeEventListener('scroll', queue) }
  }, [index, selectors])

  const current = location?.index
  useLayoutEffect(() => {
    const el = card.current
    if (current === undefined || !el) return
    el.focus({ preventScroll: true })
    const measure = () => setCardHeight(el.getBoundingClientRect().height)
    measure()
    const size = new ResizeObserver(measure)
    size.observe(el)
    return () => size.disconnect()
  }, [current])

  function finish() {
    setIndex(null); setSeen(true)
    rememberLocally(storageKey)
    history.remember(tour)
    const previous = previousFocus.current
    previousFocus.current = null
    const restore = previous?.isConnected && previous !== document.body && visible(previous) ? previous : replay.current
    restore?.focus({ preventScroll: true })
  }
  const position = location ? location.indices.indexOf(location.index) : -1
  const next = () => {
    if (!location) return
    if (position === location.indices.length - 1) finish()
    else setIndex(location.indices[position + 1])
  }
  const back = () => { if (location && position > 0) setIndex(location.indices[position - 1]) }
  const step = current === undefined ? undefined : steps[current]

  useEffect(() => {
    if (!location || !step || !card.current) return
    const panel = card.current, target = location.target
    const owner = target.closest('dialog')
    const key = (event: KeyboardEvent) => {
      if (hasOtherDialog(owner) || event.isComposing) return
      const node = event.target instanceof HTMLElement ? event.target : null
      const editing = !!node?.closest('input,textarea,select,[contenteditable="true"]')
      if (event.key === 'Tab') {
        const fields = step.allowInteraction ? [target, ...target.querySelectorAll<HTMLElement>(focusables)].filter(el => el.matches(focusables) && visible(el)) : []
        const order = [...panel.querySelectorAll<HTMLElement>(focusables), ...fields]
        if (!order.length) return
        const i = order.indexOf(document.activeElement as HTMLElement)
        const nextIndex = event.shiftKey ? (i > 0 ? i - 1 : order.length - 1) : (i + 1) % order.length
        event.preventDefault(); order[nextIndex].focus({ preventScroll: true }); return
      }
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); finish(); return }
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey || (editing && node?.tagName !== 'TEXTAREA'))) {
        event.preventDefault(); event.stopImmediatePropagation(); return
      }
      if (editing || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault(); event.stopImmediatePropagation(); if (event.key === 'ArrowRight') next(); else back()
      }
    }
    const preventSubmit = (event: SubmitEvent) => {
      if (!hasOtherDialog(owner)) { event.preventDefault(); event.stopImmediatePropagation() }
    }
    document.addEventListener('keydown', key, true)
    document.addEventListener('submit', preventSubmit, true)
    return () => { document.removeEventListener('keydown', key, true); document.removeEventListener('submit', preventSubmit, true) }
  })

  const replayLabel = tour === 'home' ? (known ? '重看首页教程' : '首页使用教程') : (known ? '重看教程' : '使用教程')
  const box = location?.box
  const hasHole = box && box.right > box.left && box.bottom > box.top
  const hole = hasHole ? { left: box.left, top: box.top, width: box.right - box.left, height: box.bottom - box.top } : undefined
  const cutout = hasHole ? `polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0,${box.left}px ${box.top}px,${box.left}px ${box.bottom}px,${box.right}px ${box.bottom}px,${box.right}px ${box.top}px,${box.left}px ${box.top}px)` : undefined
  return <>
    <button ref={replay} type="button" className="page-tour-replay" data-tour-replay={tour} onClick={() => { previousFocus.current = replay.current; setIndex(0) }}>
      <CircleHelp size={17} aria-hidden="true" />{replayLabel}
    </button>
    {index !== null && location && step && createPortal(<div className="page-tour-layer" data-tour-overlay={tour} data-tour-step={location.index + 1}>
      <div className="page-tour-scrim" style={{ clipPath: cutout }} aria-hidden="true" />
      {hole && <><span className="page-tour-highlight" style={hole} aria-hidden="true"/>
        {!step.allowInteraction && <button type="button" tabIndex={-1} aria-label={'试用此位置：' + step.title} className="page-tour-practice" style={hole} onClick={next}/>}</>}
      <section ref={card} className="page-tour-card" role="dialog" tabIndex={-1} aria-labelledby={heading} aria-describedby={progress+' '+description} style={cardPosition(location, cardHeight)}>
        <header><span id={progress}>使用教程 · {position + 1} / {location.indices.length}</span><button type="button" className="page-tour-skip" onClick={finish}>跳过教程</button></header>
        <h2 id={heading}>{step.title}</h2><p id={description}>{step.body}</p>
        <footer><button type="button" className="page-tour-back" disabled={position === 0} onClick={back}><ArrowLeft aria-hidden="true" size={16}/>上一步</button>
          <button type="button" className="page-tour-next" onClick={next}>{position === location.indices.length - 1 ? '完成教程' : '下一步'}<ArrowRight aria-hidden="true" size={16}/></button></footer>
      </section>
    </div>, location.target.closest('dialog') ?? document.body)}
  </>
}
