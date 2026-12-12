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

export const carve=(pieces:Polygon[],block:Polygon)=>pieces.flatMap(p=>intersect(p,block).length?subtract(p,block):[p])

export function shadowPatches(areas:Polygon[],occluders:Polygon[]):Polygon[] {
  const shaded:Polygon[]=[]
  let remaining=areas
  for(const occluder of occluders) {
    remaining=remaining.flatMap(panel=>{
      const overlap=intersect(panel,occluder)
      if(!overlap.length)return [panel]
      shaded.push(overlap)
      return subtract(panel,occluder)
    })
    if(!remaining.length)break
  }
  return shaded
}

export function clipVertices(points:Vertex[],distance:(vertex:Vertex)=>number):Vertex[] {
  const out:Vertex[]=[]
  points.forEach((a,i)=>{
    const b=points[(i+1)%points.length],da=distance(a),db=distance(b)
    if(da>=0)out.push(a)
    if((da>=0)!==(db>=0)) {
      const t=da/(da-db)
      out.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t])
    }
  })
  return out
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

function beamFaces(from:Vertex,to:Vertex,thickness:number):Vertex[][] {
  const delta=to.map((value,i)=>value-from[i])
  const length=Math.hypot(...delta)
  if(length<1e-5)return []

  const [x,y,z]=delta.map(value=>value/length)
  const horizontal=Math.hypot(x,z)
  const [vx,vz]=horizontal>1e-8?[z/horizontal,-x/horizontal]:[1,0]
  const across:Vertex=[vx,0,vz]
  const normal:Vertex=[-vz*y,vz*x-vx*z,vx*y]
  const offsets=rect(-thickness/2,-thickness/2,thickness/2,thickness/2)
  const ring=(end:Vertex)=>offsets.map(([a,b])=>end.map((value,i)=>value+a*across[i]+b*normal[i]) as Vertex)
  const start=ring(from),finish=ring(to)
  return [start,finish,...start.map((point,i)=>{
    const next=(i+1)%start.length
    return [point,start[next],finish[next],finish[i]]
  })]
}

export function awningFrameFaces([wallLeft,wallRight,frontRight,frontLeft]:Vertex[]):Vertex[][] {
  const faces=[
    ...beamFaces(wallLeft,frontLeft,.06),
    ...beamFaces(wallRight,frontRight,.06),
    ...beamFaces(frontLeft,frontRight,.06),
    ...beamFaces([frontLeft[0],0,frontLeft[2]],frontLeft,.08),
    ...beamFaces([frontRight[0],0,frontRight[2]],frontRight,.08),
  ]
  return faces.map(face=>clipVertices(face,vertex=>vertex[1])).filter(face=>face.length>=3)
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
  const frameFaces=awningFrameFaces(frame)
  const awningOccluders=awning.length?[awning,...frameFaces]:frameFaces
  const ontoFloor=(nodes: Vertex[]):Polygon=>nodes.map(([x,y,z])=>[x-y*sx/sy,z-y*sz/sy])
  const wallVertices=(poly: Polygon):Vertex[]=>poly.map(([x,y])=>[x,y,0])
  const ontoWall=(nodes: Vertex[]):Polygon=>nodes.map(([x,y,z])=>[x-z*sx/sz,y-z*sy/sz])
  let litPatio: Polygon[] = [], litRoom: Polygon[] = [], facadeShade: Polygon[] = []
  let openingLit = false
  if (daylight && sy>1e-6) {
    litPatio=awningOccluders.map(ontoFloor).reduce(carve,[patio])
    if (sz<0) {
      for (const panel of wall) litPatio=carve(litPatio,ontoFloor(wallVertices(panel)))
    }
    if (sz>1e-6) {
      const occluders=awningOccluders.map(p=>ontoWall(clipVertices(p,vertex=>vertex[2]-1e-6)))
      const openings=glass.length?[glass]:[]
      facadeShade=shadowPatches([...wall,...openings],occluders)
      const litOpening=occluders.reduce(carve,openings)
      openingLit=litOpening.length>0
      litRoom=litOpening.map(piece=>intersect(ontoFloor(wallVertices(piece)),interior)).filter(valid)
    }
  }
  return {patio,interior,facade,glass,wall,awning,frame,frameFaces,litPatio,litRoom,openingLit,facadeShade,frontLit:daylight && sz>0}
}
