import { useEffect, useMemo, useRef } from 'react'
import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { galaxyOfPlanet, missionPlanetImage } from '../galaxyArt'
import type { PlanetMarker } from './FlightPlanet'

type SceneProps = {index:number;markers?:PlanetMarker[];animate:boolean;ready:()=>void;fail:()=>void}

function OrbitalWorld({index,radius,position,animate,ready}: {
  index:number;radius:number;position:[number,number,number];animate:boolean;ready:()=>void;
}) {
  const texture = useLoader(THREE.TextureLoader, missionPlanetImage(index))
  const dust = useRef<THREE.Group>(null)
  const phase = useRef(0)
  const sprite = useRef<THREE.Sprite>(null)
  const particles = useMemo(()=>{
    const coordinates = new Float32Array(84 * 3)
    for(let i=0;i<84;i++) {
      const theta = i * 2.39996 + index
      const distance = 1.08 + ((i * 47 + index * 7) % 61) / 103
      coordinates[i*3] = Math.cos(theta) * distance
      coordinates[i*3+1] = Math.sin(theta) * distance * .49 + Math.sin(i*6.12)*.12
      coordinates[i*3+2] = Math.sin(theta)*.7
    }
    return coordinates
  },[index])
  useEffect(()=>{
    if (texture.colorSpace !== THREE.SRGBColorSpace) {
      texture.colorSpace = THREE.SRGBColorSpace
      texture.needsUpdate = true
    }
    ready()
  },[texture,ready])
  useFrame((_,delta)=>{
    if(!animate) return
    phase.current += Math.min(delta,.08)
    if(dust.current) dust.current.rotation.y += Math.min(delta,.08)*.075
    if(sprite.current) sprite.current.material.rotation = Math.sin(phase.current*.32)*.027
  })
  return <group position={position}>
    <sprite ref={sprite} scale={[radius*2.6,radius*2.6,1]}><spriteMaterial map={texture} transparent alphaTest={.015} toneMapped={false}/></sprite>
    <group ref={dust} scale={[radius,radius,radius]} rotation={[0,.1,-.29]}><points>
      <bufferGeometry><bufferAttribute attach="attributes-position" args={[particles,3]}/></bufferGeometry>
      <pointsMaterial size={.027} color={galaxyOfPlanet(index).glow} transparent opacity={.8} depthWrite={false} blending={THREE.AdditiveBlending}/>
    </points></group>
  </group>
}

function Contents({index,markers,animate,fail,ready}: SceneProps) {
  const {viewport,invalidate,gl} = useThree()
  useEffect(()=>{if(!animate)return;const timer=setInterval(invalidate,1000/30);return()=>clearInterval(timer)},[animate,invalidate])
  useEffect(()=>{const lost=(event:Event)=>{event.preventDefault();fail()};gl.domElement.addEventListener('webglcontextlost',lost);return()=>gl.domElement.removeEventListener('webglcontextlost',lost)},[gl,fail])
  const points = markers || [{x:44,y:47,index}]
  return <>{points.map((point,i)=>{
    const radius = markers ? viewport.width/(points.length>3?14:11) : Math.min(viewport.width*.18,viewport.height*.225)
    return <OrbitalWorld key={i} index={point.index} radius={radius} animate={animate} ready={ready}
      position={[(point.x/100-.5)*viewport.width,(.5-point.y/100)*viewport.height,0]}/>
  })}</>
}
export default function FlightPlanetScene(props:SceneProps) {
  return <Canvas orthographic camera={{position:[0,0,10],zoom:50,near:.1,far:40}} dpr={[1,1.5]} frameloop="demand"
    gl={{alpha:true,antialias:true,powerPreference:'low-power'}} onCreated={({gl})=>gl.setClearColor(0,0)}>
    <Contents {...props}/>
  </Canvas>
}
