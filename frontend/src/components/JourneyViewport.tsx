import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Check, Circle, Pause, Play, Star } from 'lucide-react'
import type { PathRun, Stage } from '../pathTypes'
import type { JourneyReward } from '../useJourneyRewards'
import { FlightPlanet } from './FlightPlanet'
import { artifactFor, OrbitArtifact } from './OrbitArtifact'
import './mission-satellites.css'

export function StageRail({stages,currentId,selectedId,done,select}: {stages:Stage[];currentId:string|null;selectedId:string;done:(stage:Stage)=>boolean;select:(stage:Stage)=>void}) {
  return <nav data-tour="mission-stages" className="flight-stage-rail" aria-label="探索阶段">{stages.map((stage,index)=><button key={stage.id} className={(selectedId===stage.id?' selected':'')+(done(stage)?' completed':'')} onClick={()=>select(stage)} aria-current={selectedId===stage.id?'step':undefined}><span className="stage-rail-node">{done(stage)?<Check size={16}/>:String(index+1).padStart(2,'0')}</span><span><strong>{stage.title}</strong><small>{done(stage)?'已抵达':stage.id===currentId?'正在探索':'待探索'}</small></span></button>)}</nav>
}

function satelliteStyle(index: number, count: number): CSSProperties {
  const turn = (.625 + index / count) % 1
  const angle = turn * Math.PI * 2
  return {
    '--orbit-phase': turn, '--rest-layer': turn < .5 ? 3 : 0,
    '--rest-cos': Math.cos(angle), '--rest-sin': Math.sin(angle),
  } as CSSProperties
}
export function JourneyViewport({stage,index,progress,selectedTaskId,selectTask,companion,rewards,consume,totalStars,collectedStars}: {stage:Stage;index:number;progress:PathRun['progress'];selectedTaskId:string;selectTask:(id:string)=>void;companion:ReactNode;rewards:JourneyReward[];consume:(id:string)=>void;totalStars:number;collectedStars:number}) {
  const host=useRef<HTMLDivElement>(null)
  const flying=useRef<HTMLSpanElement>(null)
  const [paused,setPaused]=useState(false)
  const [impact,setImpact]=useState('')
  const [announcement,setAnnouncement]=useState('')
  const reward=rewards[0]
  const satellites=useRef<HTMLDivElement>(null)
  const buddy=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if(!reward)return
    const scene=host.current
    const target=satellites.current?.querySelector<SVGSVGElement>(`[data-orbit-task="${CSS.escape(reward.taskId)}"] .artifact-art`)
    if(reward.stageId!==stage.id||!target||!buddy.current||!scene?.clientWidth||!scene.clientHeight||matchMedia('(prefers-reduced-motion: reduce)').matches||!flying.current||typeof flying.current.animate!=='function'){consume(reward.id);return}
    const rect=scene.getBoundingClientRect()
    const center=(element:Element)=>{
      const bounds=element.getBoundingClientRect()
      return [(bounds.left+bounds.width/2-rect.left-scene.clientLeft)/scene.clientWidth*100,
        (bounds.top+bounds.height/2-rect.top-scene.clientTop)/scene.clientHeight*100]
    }
    const start=center(buddy.current.querySelector('[data-companion-anchor]') ?? buddy.current),end=center(target)
    const frames=Array.from({length:61},(_,i)=>{
      const out=i<=30,u=out?i/30:(i-30)/30
      const t=out ? .48*u : .48+.52*u
      const a=out?start:end,b=out?end:start
      const x=(1-u)*a[0]+u*b[0],y=(1-u)*a[1]+u*b[1]-Math.sin(u*Math.PI)*(out?17:9)
      return {left:x+'%',top:y+'%',transform:`translate(-50%,-50%) rotate(${t*540}deg) scale(${.6+Math.sin(t*Math.PI)*.65})`,opacity:i===0||i===60?0:1,offset:t}
    })
    const animation=flying.current.animate(frames,{duration:2400,easing:'linear',fill:'both'})
    const reduced=matchMedia('(prefers-reduced-motion: reduce)')
    const finish=()=>{setImpact('');consume(reward.id)}
    const motionChanged=()=>{if(reduced.matches)finish()}
    reduced.addEventListener('change',motionChanged)
    const hit=setTimeout(()=>{setImpact(reward.taskId);setAnnouncement(`已完成「${reward.title}」，奶龙为你收集了一颗星星。`)},2400*.48)
    animation.onfinish=finish
    return()=>{reduced.removeEventListener('change',motionChanged);clearTimeout(hit);animation.cancel();setImpact('')}
  },[reward?.id,stage.id,consume])
  const pending=new Set(rewards.filter(item=>item.stageId===stage.id&&item.taskId!==impact).map(item=>item.taskId))
  return <div ref={host} className={'planet-orbit-scene flight-viewport'+(paused?' is-paused':'')}>
    <div className="flight-scene-heading"><div><span className="flight-eyebrow">正在观测</span><strong>{stage.title}</strong></div><button aria-pressed={paused} aria-label={paused?'恢复星球动画':'暂停星球动画'} onClick={()=>setPaused(!paused)}>{paused?<Play size={15}/>:<Pause size={15}/>}</button></div>
    <div className="flight-dust" aria-hidden="true"/>
    <FlightPlanet key={index} index={index} paused={paused}/>
    <svg className="flight-orbits" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><ellipse/><ellipse/></svg>
    <div ref={satellites} key={stage.id} className="mission-satellites" data-collecting={reward?.stageId===stage.id || undefined}>
    {stage.tasks.map((task,i)=>{
      const status=progress[stage.id+':'+task.id]?.status||'pending'
      const lit=status==='completed'&&!pending.has(task.id)
      return <button key={task.id} data-orbit-task={task.id} data-tour={i === 0 ? 'mission-object' : undefined} className={'flight-artifact'+(lit?' is-lit':'')+(selectedTaskId===task.id?' selected':'')+(impact===task.id?' is-igniting':'')} style={satelliteStyle(i,stage.tasks.length)}
        onPointerDown={event=>{if(event.pointerType!=='mouse')event.currentTarget.focus({preventScroll:true})}}
        onPointerCancel={event=>{if(event.pointerType!=='mouse')event.currentTarget.blur()}}
        onClick={event=>{event.currentTarget.focus({preventScroll:true});selectTask(task.id)}} aria-label={`行动 ${i+1}：${task.title}，${status==='completed'?'已完成':status==='skipped'?'已跳过':'待完成'}`} aria-pressed={selectedTaskId===task.id} title={task.title}><OrbitArtifact kind={artifactFor(task)}/><span className="flight-artifact-index">{lit?<Star size={12} fill="currentColor"/>:<Circle size={10}/>} {String(i+1).padStart(2,'0')}</span></button>
    })}
    </div>
    {!stage.tasks.length&&<p className="flight-unexplored">这颗星球等待你的抵达<br/><small>任务准备好后，这里会出现行动物件。</small></p>}
    <div className={'flight-buddy-zone'+(reward?.stageId===stage.id?' is-summoning':'')}><div className="buddy-star-orbits" aria-hidden="true">{Array.from({length:collectedStars},(_,i)=>{const ring=Math.floor(i/8),angle=(i%8)*45+(ring%2)*22.5;return <span className="buddy-collected-star" key={i} style={{'--star-angle':angle+'deg','--star-radius':(52+ring*15)+'px','--star-delay':(-i*1.3)+'s'} as React.CSSProperties}><Star size={ring>1?10:13} fill="currentColor"/></span>})}</div><div className="flight-mini-launcher" ref={buddy}>{companion}</div></div>
    <div className="flight-scene-footer"><span><Star size={15} fill="currentColor"/><strong>{totalStars}</strong> 颗行动之星</span><small>完成行动，为探索添一束光</small></div>
    <span className="flight-reward-star" ref={flying} aria-hidden="true"><Star size={32} fill="currentColor"/></span>
    <span className="sr-only" role="status">{announcement}</span>
  </div>
}
