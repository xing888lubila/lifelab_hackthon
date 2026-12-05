import { useRef } from 'react'
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react'
import { Check, Navigation, Waypoints } from 'lucide-react'
import { galaxies, routeGalaxyIndex } from '../galaxyArt'
import type { Candidate } from '../pathTypes'
import { GalaxyArt } from './GalaxyArt'

type Point = readonly [x: number, y: number]
type Layout = 'wide' | 'compact'
const departure: Point = [50, 87]

// Each mark anchors the middle of its constellation. Paths and buttons share these coordinates.
const charts: Record<Layout, readonly (readonly Point[])[]> = {
  wide: [
    [], [[50, 33]], [[27, 36], [73, 28]],
    [[18, 53], [50, 15], [82, 54]],
    [[18, 56], [31.5, 15], [68.5, 16], [82, 56]],
  ],
  compact: [
    [], [[50, 29]], [[26, 23], [74, 47]],
    [[24, 50], [56, 13], [77, 57]],
    [[23, 51], [24, 13], [75, 20], [77, 58]],
  ],
}

function courseTo([x, y]: Point) {
  const [ox, oy] = departure
  const dx = x - ox
  if (dx === 0) return `M ${ox} ${oy} C 49 63, 60 ${y + 29}, 68 ${y + 16} S 63 ${y}, ${x} ${y}`
  if (y > 40) return `M ${ox} ${oy} C ${ox + dx * .1} ${oy - 8}, ${ox + dx * .32} ${y + 2}, ${x} ${y}`
  // The inner courses share the central opening until they can enter a cluster from its side.
  const corridor = ox + Math.sign(dx) * 2
  return `M ${ox} ${oy} C ${ox + dx * .28} ${oy - 13}, ${corridor} ${y + 27}, ${corridor} ${y + 14} S ${x - dx * .3} ${y}, ${x} ${y}`
}

type Props = {
  candidates: Candidate[]
  candidate: Candidate
  select: (id: string) => void
  briefId: string
  companion: ReactNode
}

export function GalaxyRouteMap({ candidates, candidate, select, briefId, companion }: Props) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([])
  const marks = candidates.map((item, i) => {
    const index = routeGalaxyIndex(candidates, item.id)
    return { item, index, galaxy: galaxies[index], wide: charts.wide[candidates.length][i], compact: charts.compact[candidates.length][i] }
  })
  const activeIndex = candidates.indexOf(candidate)
  const active = marks[activeIndex]

  function navigate(event: KeyboardEvent<HTMLButtonElement>, i: number) {
    const last = marks.length - 1
    const destinations: Record<string, number> = {
      ArrowLeft: i ? i - 1 : last, ArrowUp: i ? i - 1 : last,
      ArrowRight: i === last ? 0 : i + 1, ArrowDown: i === last ? 0 : i + 1, Home: 0, End: last,
    }
    if (!(event.key in destinations)) return
    event.preventDefault()
    buttons.current[destinations[event.key]]?.focus()
  }

  return <div className="galaxy-atlas">
    <div className="galaxy-atlas-heading"><span><Waypoints size={18}/>航线星图</span><small>{marks.length} 个候选星系</small></div>
    <div className="galaxy-destinations" data-count={marks.length} role="group" aria-label="选择星系查看航线建议">
      {(['wide', 'compact'] as const).map(layout =>
        <svg key={layout} className="galaxy-chart-lines" data-layout={layout} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
          {marks.map(({ item, galaxy, [layout]: point }) =>
            <g key={item.id} data-route={item.id} data-selected={item.id === candidate.id} style={{ '--galaxy-glow': galaxy.glow } as CSSProperties}>
              <path className="galaxy-course" d={courseTo(point)} vectorEffect="non-scaling-stroke"/>
              {item.id === candidate.id && <path className="galaxy-course-signal" d={courseTo(point)} pathLength="100" vectorEffect="non-scaling-stroke"/>}
            </g>
          )}
        </svg>
      )}
      {marks.map(({ item, index, galaxy, wide, compact }, i) =>
        <button key={item.id} ref={el => { buttons.current[i] = el }} type="button" className="galaxy-destination" data-route={item.id}
          data-tour={i === Math.min(1, marks.length - 1) ? 'galaxy-preview' : undefined}
          aria-pressed={candidate.id === item.id} aria-controls={briefId} title={item.title}
          style={{ '--wide-x': wide[0]+'%', '--wide-y': wide[1]+'%', '--compact-x': compact[0]+'%', '--compact-y': compact[1]+'%', '--galaxy-glow': galaxy.glow } as CSSProperties}
          onClick={() => select(item.id)} onFocus={() => select(item.id)} onKeyDown={event => navigate(event, i)}>
          <GalaxyArt index={index} stageCount={item.stage_count}/>
          <span className="galaxy-label">{candidate.id === item.id && <Check size={14}/>} {galaxy.name}</span>
          <strong>{item.title}</strong>
        </button>
      )}
      <div className="galaxy-departure" data-galaxy={active.galaxy.id}
        style={{ left: departure[0]+'%', top: departure[1]+'%', '--galaxy-glow': active.galaxy.glow, '--heading': (active.wide[0]-50-45)+'deg' } as CSSProperties}>
        <span><Navigation size={16} fill="currentColor"/></span><strong>你的出发点</strong>
      </div>
    </div>
    <div className="galaxy-atlas-footer">{companion}</div>
  </div>
}
