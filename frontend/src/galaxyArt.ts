/** A path has up to four suggested routes and one visual family for custom routes.
 * A stage's address stays the same in the atlas, in flight and on its task page. */
export const galaxies = [
  { id: 'halo', name: '潮环星系', glow: '#74e8dc' },
  { id: 'shard', name: '晶簇星系', glow: '#d6b3ff' },
  { id: 'corona', name: '熔冠星系', glow: '#ffbd79' },
  { id: 'drift', name: '双曜星系', glow: '#ffd398' },
  { id: 'garden', name: '浮屿星系', glow: '#c1eba0' },
] as const

const stagesPerGalaxy = 6
export function routeGalaxyIndex(candidates: readonly {id: string}[], candidateId?: string | null) {
  const index = candidates.findIndex(candidate => candidate.id === candidateId)
  return index >= 0 && index < 4 ? index : 4
}
export function galaxyPlanetIndex(galaxyIndex: number, stageIndex: number) {
  return Math.max(0, Math.min(galaxies.length - 1, galaxyIndex)) * stagesPerGalaxy
    + Math.max(0, Math.min(stagesPerGalaxy - 1, stageIndex))
}
export function galaxyOfPlanet(index: number) { return galaxies[Math.floor(index / stagesPerGalaxy)] ?? galaxies[0] }

export function missionPlanetImage(index: number) {
  const galaxy = galaxyOfPlanet(index)
  const stage = index % stagesPerGalaxy
  return `/galaxies/worlds-v2/${galaxy.id}-${stage + 1}.webp`
}
