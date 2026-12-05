import {useEffect, useId, useLayoutEffect, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {Scaling, X} from 'lucide-react'
import {maxChatZoom, minChatZoom} from './useCompanionSize'

type View = {width:number; height:number; left:number; top:number}

export function CompanionZoomControl({percent, resize, view}: {percent:number; resize:(value:number)=>void; view:View}) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const range = useRef<HTMLInputElement>(null)
  const id = useId()
  const dismiss = () => {setAnchor(null); button.current?.focus({preventScroll:true})}

  useLayoutEffect(() => { if (anchor) range.current?.focus({preventScroll:true}) }, [anchor])
  useEffect(() => {
    if (!anchor) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menu.current?.contains(event.target) && !button.current?.contains(event.target)) setAnchor(null)
    }
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog:modal,[role="dialog"][aria-modal="true"]')) {
        event.preventDefault(); event.stopImmediatePropagation(); dismiss()
      }
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', keyboard, true)
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', keyboard, true) }
  }, [anchor])

  const width = Math.min(290, Math.max(1, view.width - 24))
  const left = anchor && Math.max(view.left + 12, Math.min(anchor.right - width, view.left + view.width - width - 12))
  const top = anchor && Math.max(view.top + 8, Math.min(anchor.bottom + 8, view.top + view.height - 143))
  return <>
    <button ref={button} className="buddy-zoom-button" type="button" aria-label="调整聊天窗口大小" title="调整聊天窗口大小"
      aria-expanded={!!anchor} aria-controls={id} onClick={() => setAnchor(anchor ? null : button.current!.getBoundingClientRect())}>
      <Scaling size={17} aria-hidden="true"/>
    </button>
    {anchor && createPortal(<div id={id} ref={menu} className="buddy-zoom-picker" role="group" aria-label="聊天窗口大小"
      style={{width, left:left!, top:top!, maxHeight:Math.max(1, view.height - 16)}}
      onBlur={event => {if (event.relatedTarget instanceof Node && !menu.current?.contains(event.relatedTarget) && event.relatedTarget !== button.current) setAnchor(null)}}>
      <div className="buddy-zoom-heading"><label htmlFor={id+'-scale'}>聊天窗口大小</label>
        <output htmlFor={id+'-scale'}>{percent}%</output>
        <button type="button" aria-label="收起大小调节" onClick={dismiss}><X size={16}/></button>
      </div>
      <input id={id+'-scale'} ref={range} aria-label="聊天缩放比例" type="range" min={minChatZoom} max={maxChatZoom} step={1}
        value={percent} aria-valuetext={percent+'%'} onChange={event => resize(Number(event.target.value))}/>
      <div className="buddy-zoom-footer"><span>{minChatZoom}% — {maxChatZoom}%</span>
        <button type="button" aria-label="恢复默认大小" onClick={() => resize(100)}>恢复默认</button>
      </div>
    </div>, document.body)}
  </>
}
