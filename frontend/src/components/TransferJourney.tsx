import {useEffect,useId,useRef,useState} from 'react'
import {createPortal, preload} from 'react-dom'
import {Check,Navigation,Orbit,Sparkles} from 'lucide-react'
import type {JourneyTransfer} from '../journeyTransfer'
import {galaxies, routeGalaxyIndex, galaxyPlanetIndex, missionPlanetImage} from '../galaxyArt'
import {GalaxyArt} from './GalaxyArt'
import type {Candidate} from '../pathTypes'
import './transfer-journey.css'

function TransferPod(){
  const id=useId().replace(/[^a-zA-Z0-9]/g,'')
  return <svg viewBox="0 0 240 300" className="transfer-pod" aria-hidden="true"><defs>
    <linearGradient id={id+'metal'} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#f1f7fb"/><stop offset=".3" stopColor="#a6c6d4"/><stop offset=".56" stopColor="#e2edf2"/><stop offset="1" stopColor="#3e607a"/></linearGradient>
    <linearGradient id={id+'glass'} x1="0" y1="0" x2="1" y2="1"><stop stopColor="#8adff5" stopOpacity=".32"/><stop offset=".45" stopColor="#305e86" stopOpacity=".08"/><stop offset="1" stopColor="#a1d4ed" stopOpacity=".32"/></linearGradient>
    <linearGradient id={id+'jet'} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#e5ffff"/><stop offset=".3" stopColor="#80f4f3" stopOpacity=".85"/><stop offset="1" stopColor="#66aaff" stopOpacity="0"/></linearGradient>
    <clipPath id={id+'window'}><path d="M120 42C80 42 62 82 62 134V196Q120 226 178 196V134C178 82 160 42 120 42Z"/></clipPath>
  </defs>
    <g className="transfer-pod-thrust"><path d="M72 228Q64 264 81 298Q99 267 91 228Z" fill={'url(#'+id+'jet)'}/><path d="M149 228Q140 270 159 298Q177 265 168 228Z" fill={'url(#'+id+'jet)'}/></g>
    <path d="M56 149L31 184 33 226 59 210M184 149L209 184 207 226 181 210" fill={'url(#'+id+'metal)'} stroke="#9fbecb"/>
    <path d="M120 25C65 25 44 79 44 134V205C44 253 196 253 196 205V134C196 79 175 25 120 25Z" fill={'url(#'+id+'metal)'} stroke="#deeff8" strokeWidth="1.5"/>
    <path d="M120 36C73 36 54 82 54 134V200Q120 240 186 200V134C186 82 167 36 120 36Z" fill="#10263d" stroke="#528ba3" strokeWidth="2"/>
    <g clipPath={'url(#'+id+'window)'}><image className="transfer-pod-passenger" href="/mascot/nailoong-astronaut.png" x="53" y="52" width="134" height="156" preserveAspectRatio="xMidYMid meet"/><path d="M120 42C80 42 62 82 62 134V196Q120 226 178 196V134C178 82 160 42 120 42Z" fill={'url(#'+id+'glass)'}/><path d="M76 83Q84 60 104 55M70 103L68 128" stroke="#e4ffff" strokeOpacity=".7" strokeWidth="3" strokeLinecap="round" fill="none"/></g>
    <g className="transfer-pod-door door-left"><path d="M53 130V200Q78 216 119 219V139" fill="#8be9f5" fillOpacity=".055" stroke="#b2efff" strokeOpacity=".24"/></g><g className="transfer-pod-door door-right"><path d="M187 130V200Q162 216 121 219V139" fill="#8be9f5" fillOpacity=".055" stroke="#b2efff" strokeOpacity=".24"/></g>
    <path d="M51 203Q120 242 189 203L185 220Q120 254 55 220Z" fill={'url(#'+id+'metal)'} stroke="#91b6c7"/>
    <path d="M58 216Q120 246 182 216" fill="none" stroke="#83f7ed" strokeWidth="3" className="transfer-pod-energy"/>
    <rect x="101" y="226" width="38" height="12" rx="6" fill="#264960" stroke="#8dc5d0"/><circle cx="113" cy="232" r="2" fill="#92ffdc"/><circle cx="121" cy="232" r="2" fill="#92ffdc"/><circle cx="129" cy="232" r="2" fill="#92ffdc"/>
    <path d="M102 30Q120 21 138 30" fill="none" stroke="#aeffff" strokeWidth="3"/>
  </svg>
}

export function TransferJourney({transfer,ready,candidates,finish}: {
  transfer: JourneyTransfer; ready: boolean; candidates: Candidate[]; finish: (id: string) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [reduced,setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [boardingDone,setBoardingDone] = useState(false)
  const route = transfer.kind === 'route'
  const phase = ready && (reduced || boardingDone) ? 'arrival'
    : reduced || boardingDone ? 'cruise' : 'boarding'
  useEffect(() => {
    const element = dialog.current!
    const previous = document.activeElement as HTMLElement | null
    element.showModal()
    const media = matchMedia('(prefers-reduced-motion: reduce)')
    const change = () => setReduced(media.matches)
    media.addEventListener('change', change)
    const cruiseTimer = setTimeout(() => setBoardingDone(true), 800)
    return () => {
      clearTimeout(cruiseTimer)
      media.removeEventListener('change', change)
      element.close()
      if (previous?.isConnected) previous.focus({preventScroll: true})
    }
  }, [])
  useEffect(() => {
    if (phase !== 'arrival') return
    const timer = setTimeout(() => finish(transfer.id), reduced ? 220 : 600)
    return () => clearTimeout(timer)
  }, [phase, finish, transfer.id, reduced])
  const fromGalaxy = routeGalaxyIndex(candidates, transfer.fromCandidateId)
  const toGalaxy = routeGalaxyIndex(candidates, transfer.toCandidateId)
  const originPlanet = galaxyPlanetIndex(fromGalaxy, Math.max(0, transfer.fromIndex))
  const targetPlanet = galaxyPlanetIndex(toGalaxy, Math.max(0, transfer.toIndex))
  const destinationImage = missionPlanetImage(targetPlanet)
  preload(destinationImage, {as:'image'})
  const labels = {boarding:'奶龙正在登舱', cruise:route ? '正在规划所选航线，准备好后自动进入任务。' : '正在准备下一站的任务，准备好后自动抵达。', arrival:'已抵达，正在进入任务。'}
  return createPortal(<dialog ref={dialog} data-flight-ready={ready} className={'transfer-journey phase-'+phase+(route?' is-route-flight':'')+(reduced?' reduced-motion':'')} aria-label={route?'奶龙正在飞往所选星系':'奶龙正在前往下一颗星球'} onCancel={event=>{event.preventDefault();finish(transfer.id)}}>
    <div className="transfer-journey-inner" style={{'--transfer-color':galaxies[toGalaxy].glow} as React.CSSProperties}>
      <header><span className="transfer-journey-tag"><Navigation size={14}/>{route?'飞往所选星系':'前往下一颗星球'}</span><h2 title={transfer.toTitle}>{transfer.toTitle}</h2><p role="status">{labels[phase]}</p></header>
      <div className="transfer-space" aria-hidden="true">
        <div className="transfer-warp">{Array.from({length:24},(_,i)=><i key={i} style={{'--ray-angle':i*15+'deg','--ray-delay':-(i%7)*.15+'s','--ray-distance':120+(i%5)*30+'px'} as React.CSSProperties}/>)}</div>
        <div className="transfer-world world-from">{transfer.fromIndex < 0 ? <Orbit className="departure-station"/> : <img data-planet={originPlanet} src={missionPlanetImage(originPlanet)} alt=""/>}<span className="transfer-world-label">{transfer.fromTitle}</span></div>
        <div className="transfer-world world-to" data-galaxy={toGalaxy}>
          {route ? <GalaxyArt index={toGalaxy} stageCount={transfer.stageCount} landingStage={phase === 'arrival' ? transfer.toIndex : undefined}/> : <img data-planet={targetPlanet} src={destinationImage} alt=""/>}
          <span className="transfer-world-label">{route && phase !== 'arrival' ? galaxies[toGalaxy].name : transfer.destinationStage}</span>
        </div>
        <svg className="transfer-flight-path" viewBox="0 0 1000 400" preserveAspectRatio="none"><path d="M160 280Q370 310 500 185T850 140"/><path className="transfer-path-light" d="M160 280Q370 310 500 185T850 140"/></svg>
        <div className="transfer-traveler"><div className="transfer-craft"><TransferPod/></div></div>
        <img className="transfer-boarding-mascot" src="/mascot/nailoong-astronaut.png" alt=""/>
        <div className="transfer-arrival-ring"/>
      </div>
      <footer><span>{phase==='arrival'?<Check size={16}/>:<Sparkles size={16}/>} {phase==='arrival'?transfer.destinationStage:route?galaxies[toGalaxy].name:transfer.toTitle}</span><button autoFocus onClick={()=>finish(transfer.id)}>{ready?'跳过动画':'收起动画，后台等待'}</button></footer>
    </div>
  </dialog>,document.body)
}
