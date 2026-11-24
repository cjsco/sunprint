import type {Point,Vertex} from './geometry'

const radians=Math.PI/180

export function planDirection(azimuth:number,planBearing:number):Point {
  const relative=(azimuth-planBearing)*radians
  // The plan draws +Z down and +X right. Clockwise from +Z turns toward -X.
  return [-Math.sin(relative),Math.cos(relative)]
}

export function sunDirection(azimuth:number,altitude:number,planBearing:number):Vertex {
  const [x,z]=planDirection(azimuth,planBearing)
  const elevation=altitude*radians
  const horizontal=Math.cos(elevation)
  return [x*horizontal,Math.sin(elevation),z*horizontal]
}
