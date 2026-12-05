import { galaxies, galaxyPlanetIndex, missionPlanetImage } from '../galaxyArt'
import './galaxy-art.css'

type GalaxyId = typeof galaxies[number]['id']
type Position = readonly [x: number, y: number, width: number, layer: number]

// Coordinates are the centers of worlds on a 320 × 200 transparent star chart.
// Stage order is stable so a four- or five-stage voyage retains its own worlds.
const positions: Record<GalaxyId, readonly Position[]> = {
  halo: [[60, 132, 72, 4], [204, 99, 65, 3], [122, 54, 51, 2], [268, 55, 53, 1], [138, 141, 53, 5], [61, 66, 39, 1]],
  shard: [[115, 76, 74, 4], [216, 139, 71, 5], [46, 125, 52, 2], [253, 62, 54, 2], [176, 52, 45, 1], [120, 147, 56, 3]],
  corona: [[80, 91, 69, 4], [233, 53, 55, 2], [141, 146, 70, 5], [253, 131, 62, 3], [148, 48, 46, 1], [55, 151, 48, 2]],
  drift: [[67, 67, 68, 4], [237, 136, 68, 5], [137, 148, 55, 3], [253, 63, 60, 3], [151, 53, 49, 2], [56, 141, 45, 1]],
  garden: [[60, 118, 66, 3], [136, 70, 68, 3], [252, 80, 73, 4], [169, 149, 66, 5], [64, 50, 43, 1], [254, 149, 47, 2]],
}

type GalaxyArtProps = { index: number; stageCount?: number; landingStage?: number }

export function GalaxyArt({ index, stageCount = 6, landingStage }: GalaxyArtProps) {
  const familyIndex = galaxies[index] ? index : galaxies.length - 1
  const galaxy = galaxies[familyIndex]
  const visibleWorlds = positions[galaxy.id].slice(0, Math.max(0, stageCount))
  const landing = landingStage !== undefined && visibleWorlds[landingStage] !== undefined
  return <span className={'galaxy-art galaxy-' + galaxy.id} data-galaxy={galaxy.id} data-landing-active={landing || undefined} aria-hidden="true">
    <span className="galaxy-nebula" style={{ backgroundImage: `url(/galaxies/nebulae/${galaxy.id}.webp)` }} />
    {visibleWorlds.map(([x, y, width, layer], stage) => {
      const planet = galaxyPlanetIndex(familyIndex, stage)
      const target = landing && stage === landingStage
      return <img key={planet} data-planet={planet} data-stage={stage + 1} data-landing={target || undefined}
        className="galaxy-member" src={missionPlanetImage(planet)} alt="" width={512} height={512} draggable={false}
        style={{ left: target ? '50%' : `${x / 320 * 100}%`, top: target ? '50%' : `${y / 200 * 100}%`,
          width: target ? '57%' : `${width / 320 * 100}%`, zIndex: target ? 7 : layer }} />
    })}
  </span>
}
