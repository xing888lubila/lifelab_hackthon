import {useLayoutEffect, useRef, useState} from 'react'
import type {CSSProperties, RefObject} from 'react'

export const minChatZoom = 75
export const maxChatZoom = 200

function limitZoom(value: number) {
  return Math.min(maxChatZoom, Math.max(minChatZoom, Math.round(value)))
}

function savedZoom(key: string) {
  try {
    const stored = localStorage.getItem(key)
    const parsed = Number(stored)
    return stored && Number.isFinite(parsed) && parsed > 0 ? limitZoom(parsed) : 100
  } catch { return 100 }
}

function viewport() {
  const visual = window.visualViewport
  return {width:visual?.width ?? document.documentElement.clientWidth, height:visual?.height ?? window.innerHeight,
    left:visual?.offsetLeft ?? 0, top:visual?.offsetTop ?? 0}
}

function panelFrame(view: ReturnType<typeof viewport>, journey: boolean, scale: number) {
  const {width, height} = view
  const mobile = width <= 600
  const tablet = width <= 900
  const gutter = mobile ? 10 : 15
  const maxWidth = Math.max(1, width - gutter * 2)
  const maxHeight = Math.max(1, height - gutter * 2)
  let baseWidth = tablet ? Math.min(620, maxWidth) : 640
  let baseHeight = tablet ? height - 92 : Math.min(800, height - 48)
  let right = tablet ? gutter : 190
  let bottom = tablet ? 78 : 24
  if (journey) {
    baseWidth = tablet ? maxWidth : Math.max(480, Math.min(640, width * .38))
    baseHeight = maxHeight
    right = gutter
  } else if (mobile) {
    baseWidth = maxWidth
    baseHeight = Math.min(maxHeight, Math.max(height * .82, height - 86))
  }
  // The upper end always fills the usable screen, including ultrawide monitors.
  const dimension = (base: number, limit: number) => {
    const normal = Math.min(base, limit)
    return scale <= 1 ? normal * scale : normal + (limit - normal) * (scale - 1)
  }
  const panelWidth = dimension(baseWidth, maxWidth)
  const panelHeight = Math.min(maxHeight, Math.max(180, dimension(baseHeight, maxHeight)))
  right = Math.min(right, width - panelWidth - gutter)
  bottom = Math.min(bottom, height - panelHeight - gutter)
  return {width:panelWidth, height:panelHeight, left:view.left + width - right - panelWidth,
    top:view.top + (journey || mobile ? gutter : height - bottom - panelHeight)}
}

type ScrollAnchor = {atBottom: boolean; element?: HTMLElement; offset: number}

export function useCompanionSize(userId: string, open: boolean, journey: boolean,
  log: RefObject<HTMLDivElement | null>, follow: RefObject<boolean>) {
  const key = 'lifelab:companion-zoom:' + encodeURIComponent(userId)
  const [percent, setPercent] = useState(() => savedZoom(key))
  const [view, setView] = useState(viewport)
  const pendingScroll = useRef<ScrollAnchor | null>(null)
  const scale = percent / 100
  const frame = panelFrame(view, journey, scale)

  useLayoutEffect(() => {
    if (!open) return
    const update = () => setView(viewport())
    const visual = window.visualViewport
    update()
    window.addEventListener('resize', update)
    visual?.addEventListener('resize', update)
    visual?.addEventListener('scroll', update)
    return () => {
      window.removeEventListener('resize', update)
      visual?.removeEventListener('resize', update)
      visual?.removeEventListener('scroll', update)
    }
  }, [open])

  useLayoutEffect(() => {
    if (!open || !journey) return
    const root = document.documentElement.style
    root.setProperty('--companion-reserved-width', frame.width + 'px')
    return () => { root.removeProperty('--companion-reserved-width') }
  }, [open, journey, frame.width])

  const resize = (value: number) => {
    const next = limitZoom(value)
    if (!Number.isFinite(value) || next === percent) return
    const list = log.current
    if (list) {
      const top = list.getBoundingClientRect().top
      const element = Array.from(list.querySelectorAll<HTMLElement>('.buddy-turn'))
        .find(turn => turn.getBoundingClientRect().bottom > top)
      const rect = element?.getBoundingClientRect()
      pendingScroll.current = {atBottom:follow.current, element, offset:rect?.height ? (top - rect.top) / rect.height : list.scrollTop}
    }
    setPercent(next)
    try { localStorage.setItem(key, String(next)) } catch { /* The current session still keeps the size. */ }
  }

  useLayoutEffect(() => {
    const anchor = pendingScroll.current
    const list = log.current
    if (!anchor || !list) return
    pendingScroll.current = null
    if (anchor.atBottom) list.scrollTop = list.scrollHeight
    else if (anchor.element?.isConnected) {
      const rect = anchor.element.getBoundingClientRect()
      list.scrollTop += (rect.top - list.getBoundingClientRect().top + rect.height * anchor.offset) / scale
    } else list.scrollTop = anchor.offset
  }, [scale, log])

  return {percent, resize, view, style:{...frame, '--buddy-content-scale':scale} as CSSProperties}
}
