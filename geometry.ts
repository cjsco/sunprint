export type Point = [number, number]
export type Vertex = [number, number, number]
export type Polygon = Point[]
export const rect = (l: number, b: number, r: number, t: number): Polygon => [[l,b],[r,b],[r,t],[l,t]]
const cross = (a: Point, b: Point, p: Point) => (b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0])
export const area = (p: Polygon) => p.reduce((sum,a,i) => {
  const b = p[(i+1)%p.length]
  return sum + a[0]*b[1]-a[1]*b[0]
},0)/2
const valid = (p: Polygon) => p.length >= 3 && Math.abs(area(p)) > 1e-8
const ccw = (p: Polygon) => area(p) < 0 ? [...p].reverse() : p

function halfPlane(poly: Polygon,a: Point,b: Point,side: number): Polygon {
  const out: Polygon = []
  poly.forEach((p,i) => {
    const q=poly[(i+1)%poly.length], dp=side*cross(a,b,p), dq=side*cross(a,b,q)
    if (dp>=0) out.push(p)
    if ((dp>=0)!==(dq>=0)) {
      const t=dp/(dp-dq)
      out.push([p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])])
    }
  })
  return out
}

export function intersect(poly: Polygon, clip: Polygon): Polygon {
  if (!valid(clip)) return []
  const edges=ccw(clip).filter((p,i,all)=>{
    const next=all[(i+1)%all.length]
    return Math.hypot(p[0]-next[0],p[1]-next[1])>1e-9
  })
  const result=edges.reduce((p,a,i)=>halfPlane(p,a,edges[(i+1)%edges.length],1),poly)
  return valid(result) ? result : []
}

export function subtract(poly: Polygon, clip: Polygon): Polygon[] {
  if (!valid(poly)) return []
  if (!valid(clip)) return [poly]
  const edges=ccw(clip).filter((p,i,all)=>{
    const next=all[(i+1)%all.length]
    return Math.hypot(p[0]-next[0],p[1]-next[1])>1e-9
  }), pieces: Polygon[]=[]
  for (let i=0; i<edges.length && valid(poly); i++) {
    const a=edges[i], b=edges[(i+1)%edges.length]
    const outside=halfPlane(poly,a,b,-1)
    if (valid(outside)) pieces.push(outside)
    poly=halfPlane(poly,a,b,1)
  }
  return pieces
}

type AwningExtension={projection:number,extension:number,mount:number,tilt:number}
type AwningDimensions=AwningExtension&{width:number,awningX:number}

export function effectiveAwningLength(s:AwningExtension) {
  const requested=s.projection*s.extension/100
  const dropPerMetre=Math.sin(s.tilt*Math.PI/180)
  return dropPerMetre>0?Math.min(requested,s.mount/dropPerMetre):requested
}

export function awningGeometry(s:AwningDimensions) {
  const slope=s.tilt*Math.PI/180
  const left=s.awningX-s.width/2,right=s.awningX+s.width/2
  const length=effectiveAwningLength(s)

  function corners(extensionLength:number):Vertex[] {
    const z=extensionLength*Math.cos(slope)
    const frontHeight=Math.max(0,s.mount-extensionLength*Math.sin(slope))
    return [[left,s.mount,0],[right,s.mount,0],[right,frontHeight,z],[left,frontHeight,z]]
  }

  const fabric=length*Math.cos(slope)>1e-5?corners(length):[]
  const frame=corners(effectiveAwningLength({...s,extension:100}))
  return {fabric,frame}
}

export function solve(s, sun: Vertex, daylight: boolean) {
  const [sx,sy,sz]=sun
  const half=s.span/2
  const facade=rect(-half,0,half,s.height)
  const patio=rect(-half,0,half,s.patio)
  const interior=rect(-half,-s.interior,half,0)
  const glass=intersect(rect(s.glassX-s.glassWidth/2,s.sill,s.glassX+s.glassWidth/2,s.sill+s.glassHeight),facade)
  const wall=subtract(facade,glass)
  const {fabric:awning,frame}=awningGeometry(s)
  const ontoFloor=(nodes: Vertex[]):Polygon=>nodes.map(([x,y,z])=>[x-y*sx/sy,z-y*sz/sy])
  const wallVertices=(poly: Polygon):Vertex[]=>poly.map(([x,y])=>[x,y,0])
  const ontoWall=(nodes: Vertex[]):Polygon=>nodes.map(([x,y,z])=>[x-z*sx/sz,y-z*sy/sz])
  let litPatio: Polygon[] = [], litRoom: Polygon[] = [], facadeShade: Polygon[] = []
  let openingLit = false
  if (daylight && sy>1e-6) {
    litPatio=subtract(patio,ontoFloor(awning))
    if (sz<0) {
      for (const panel of wall) litPatio=litPatio.flatMap(piece=>subtract(piece,ontoFloor(wallVertices(panel))))
    }
    if (sz>1e-6) {
      const awningShade=ontoWall(awning)
      facadeShade=[...wall,glass].map(panel=>intersect(awningShade,panel)).filter(valid)
      const litOpening=subtract(glass,awningShade)
      openingLit=litOpening.length>0
      litRoom=litOpening.map(piece=>intersect(ontoFloor(wallVertices(piece)),interior)).filter(valid)
    }
  }
  return {patio,interior,facade,glass,wall,awning,frame,litPatio,litRoom,openingLit,facadeShade,frontLit:daylight && sz>0}
}
