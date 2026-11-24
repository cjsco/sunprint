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

export function planBearingFromNorth(base:Point,tip:Point):number {
  const degrees=Math.atan2(tip[0]-base[0],tip[1]-base[1])/radians
  return (Math.round(degrees*10)+3600)%3600/10
}
