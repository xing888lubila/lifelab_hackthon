import { useId, type ReactNode } from 'react'
import { Check, Clock3, Compass, Flag, GitCompareArrows, Rocket, TriangleAlert } from 'lucide-react'
import type { Basis, Candidate } from '../pathTypes'
import { GalaxyRouteMap } from './GalaxyRouteMap'
import './route-planner.css'

const labels = {case:'案例证据',synthesis:'综合建议',hypothesis:'待验证假设'}
type PlannerProps = {
  candidates:Candidate[]; busy:boolean; choose:(id:string)=>void;
  evidence:(basis:Basis)=>void; companion:ReactNode;
  selected:string; setSelected:(id:string)=>void; compare:boolean; setCompare:(open:boolean)=>void;
}
function BriefPoints({items, fallback}: {items:string[];fallback:string}) {
  const points = items.flatMap(item => item.split(/[；;]/)).map(item => item.trim()).filter(Boolean)
  if (points.length < 2) return <>{points[0] || fallback}</>
  return <ul>{points.map((point,i) => <li key={i}>{point}</li>)}</ul>
}

export function RoutePlanner({candidates,busy,choose,evidence,companion,selected,setSelected,compare,setCompare}: PlannerProps) {
  const candidate = candidates.find(item => item.id === selected) ?? candidates[0]
  const comparisonId = useId()
  const briefId = useId()
  if (!candidate) return <p>航线正在准备中。</p>

  return <section className="route-planner galaxy-planner">
    <div className="galaxy-toolbar"><h1>目的地，由你决定。</h1><button data-tour="galaxy-compare" aria-expanded={compare} aria-controls={comparisonId} onClick={()=>setCompare(!compare)}><GitCompareArrows size={17}/>{compare?'收起对比':'对比航线'}</button></div>
    {compare && <div className="route-comparison galaxy-comparison" id={comparisonId} tabIndex={0} role="region" aria-label="航线对比"><table><caption>投入、适合条件与依据</caption><thead><tr><th scope="col">航线</th><th scope="col">投入</th><th scope="col">适合条件</th><th scope="col">规划依据</th></tr></thead><tbody>{candidates.map(item=><tr key={item.id}><th scope="row">{item.title}</th><td>{item.effort}</td><td><BriefPoints items={item.suitable_conditions} fallback="结合实际情况判断"/></td><td><button onClick={()=>evidence(item.basis)}>{labels[item.basis.kind]}</button></td></tr>)}</tbody></table></div>}
    <div className="galaxy-planner-columns">
      <GalaxyRouteMap candidates={candidates} candidate={candidate} select={setSelected} briefId={briefId} companion={companion}/>
      <article className="galaxy-brief" id={briefId} aria-labelledby={briefId+'-title'}>
        <header><button className="basis-chip" onClick={()=>evidence(candidate.basis)}>{labels[candidate.basis.kind]} ↗</button><h2 id={briefId+'-title'}>{candidate.title}</h2><p>{candidate.goal}</p></header>
        <dl className="galaxy-brief-details">
          <div className="brief-approach" data-tour="galaxy-approach"><dt><Compass/>怎么出发</dt><dd>{candidate.approach}</dd></div>
          <div><dt><Clock3/>预计投入</dt><dd>{candidate.effort}</dd></div>
          <div><dt><TriangleAlert/>需要面对</dt><dd><BriefPoints items={candidate.difficulties} fallback="先通过行动验证"/></dd></div>
          <div><dt><Flag/>适合条件</dt><dd><BriefPoints items={candidate.suitable_conditions} fallback="结合你的实际情况判断"/></dd></div>
        </dl>
        <section className="galaxy-first-step"><Check size={19}/><div><h3>第一步就做这件事</h3><p>{candidate.first_action}</p></div></section>
        <button type="button" data-tour="galaxy-depart" className="space-primary" disabled={busy} onClick={()=>choose(candidate.id)}><Rocket size={20}/>选择这条航线</button>
      </article>
    </div>
  </section>
}
