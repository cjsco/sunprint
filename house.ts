import {ShapeUtils,Vector2} from 'three'
import {area,awningGeometry,intersect,rect,solve,subtract,type Point,type Polygon,type Vertex} from './geometry'

export type Opening={wall:number,center:number,width:number,height:number,sill:number}
export type Eave={wall:number,height:number,projection:number,span:Point|null}
export type OutdoorGround={around:boolean,left:number,right:number,top:number,bottom:number}
export type House={corners:Point[],openings:Opening[],eaves:Eave[],awningWall:number,ground?:OutdoorGround}
export const maxGroundMargin=50
const epsilon=1e-6
const orientation=(a:Point,b:Point,c:Point)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])
const between=(a:number,b:number,c:number)=>c>=Math.min(a,b)-epsilon&&c<=Math.max(a,b)+epsilon

function crosses(a:Point,b:Point,c:Point,d:Point) {
  const turns=[orientation(a,b,c),orientation(a,b,d),orientation(c,d,a),orientation(c,d,b)]
  if(turns[0]*turns[1]<0&&turns[2]*turns[3]<0)return true
  return [[a,b,c],[a,b,d],[c,d,a],[c,d,b]].some(([p,q,r],i)=>
    Math.abs(turns[i])<epsilon&&between(p[0],q[0],r[0])&&between(p[1],q[1],r[1]))
}

export const wallLength=(corners:Point[],wall:number)=>{
  const a=corners[wall],b=corners[(wall+1)%corners.length]
  return Math.hypot(b[0]-a[0],b[1]-a[1])
}

export function outlineError(corners:Point[]) {
  if(corners.length<3||corners.length>24||corners.some(p=>!p.every(n=>Number.isFinite(n)&&Math.abs(n)<=50)))
    return 'Use 3 to 24 corners, within 50 m of the origin.'
  for(let i=0;i<corners.length;i++) {
    if(wallLength(corners,i)<.1)return 'Each wall must be at least 0.1 m long.'
    const a=corners[i],b=corners[(i+1)%corners.length],c=corners[(i+2)%corners.length]
    if(Math.abs(orientation(a,b,c))<epsilon&&(b[0]-a[0])*(c[0]-b[0])+(b[1]-a[1])*(c[1]-b[1])<0)
      return 'Adjacent walls cannot double back over each other.'
    for(let j=i+2;j<corners.length;j++) {
      if(i===0&&j===corners.length-1)continue
      if(crosses(a,b,corners[j],corners[(j+1)%corners.length]))return 'Walls cannot cross or touch a non-adjacent wall.'
    }
  }
  return Math.abs(area(corners))<.01?'The outline must enclose a floor area.':''
}

export function openingError(house:House,height:number) {
  for(const [i,o] of house.openings.entries()) {
    if(!Number.isInteger(o.wall)||o.wall<0||o.wall>=house.corners.length||
       ![o.center,o.sill,o.width,o.height].every(Number.isFinite)||o.width<.05||o.height<.05||
       o.sill<0||o.sill+o.height>height+epsilon||o.center-o.width/2 < -epsilon||
       o.center+o.width/2>wallLength(house.corners,o.wall)+epsilon)
      return 'Each opening must fit within its wall.'
    if(house.openings.slice(0,i).some(p=>p.wall===o.wall&&
      Math.abs(p.center-o.center)<(p.width+o.width)/2-epsilon&&
      Math.max(p.sill,o.sill)<Math.min(p.sill+p.height,o.sill+o.height)-epsilon))
      return 'Openings on the same wall cannot overlap.'
  }
  return ''
}

export function eaveError(house:House,wallHeight:number) {
  const used=new Set<number>()
  for(const eave of house.eaves) {
    const {wall,height,projection,span}=eave
    if(!Number.isInteger(wall)||wall<0||wall>=house.corners.length||used.has(wall))
      return 'Each wall can have one eave.'
    used.add(wall)
    if(!Number.isFinite(height)||height<.05||height>wallHeight+epsilon)
      return 'Eave height must be between 0.05 m and the wall height.'
    if(!Number.isFinite(projection)||projection<.05||projection>15)
      return 'Eave projection must be between 0.05 m and 15 m.'
    if(span!==null&&(!Array.isArray(span)||span.length!==2||!span.every(Number.isFinite)||
       span[0]<0||span[1]-span[0]<.05-epsilon||span[1]>wallLength(house.corners,wall)+epsilon))
      return 'The eave span must fit on the wall and be at least 0.05 m long.'
  }
  return ''
}

export function seedHouse(s):House {
  const half=s.span/2
  const legacy=solve(s,[0,0,0],false).glass
  const openings:Opening[]=[]
  if(legacy.length) {
    const xs=legacy.map(p=>p[0]),ys=legacy.map(p=>p[1])
    const left=Math.min(...xs),right=Math.max(...xs),sill=Math.min(...ys),height=Math.max(...ys)-sill
    if(right-left>=.05&&height>=.05)openings.push({wall:0,center:(left+right)/2+half,width:right-left,sill,height})
  }
  return {corners:[[-half,0],[half,0],[half,-s.interior],[-half,-s.interior]],openings,eaves:[],awningWall:0}
}

const carve=(pieces:Polygon[],block:Polygon)=>pieces.flatMap(p=>intersect(p,block).length?subtract(p,block):[p])
const clipFront=(points:Vertex[],distance:(v:Vertex)=>number):Vertex[]=>{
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

type WallFrame={
  length:number,ux:number,uz:number,toWorld:(point:Point,offset?:number)=>Vertex
}

function eaveSurfaces(walls:WallFrame[],specs:Eave[],clockwise:boolean):Vertex[][] {
  const byWall=new Map(specs.map(eave=>[eave.wall,eave]))
  const surfaces=specs.map(({wall,height,projection,span})=>{
    const frame=walls[wall]
    const [start,end]=span??[0,frame.length]
    return [frame.toWorld([start,height]),frame.toWorld([end,height]),
      frame.toWorld([end,height],projection),frame.toWorld([start,height],projection)]
  })
  for(const next of specs) {
    const previous=byWall.get((next.wall+walls.length-1)%walls.length)
    if(!previous||Math.abs(previous.height-next.height)>epsilon)continue
    const a=walls[previous.wall],b=walls[next.wall]
    if((previous.span&&previous.span[1]<a.length-epsilon)||(next.span&&next.span[0]>epsilon))continue
    const turn=a.ux*b.uz-a.uz*b.ux
    // Concave corners are already covered where the two eave rectangles overlap.
    if((clockwise?-turn:turn)<=epsilon)continue
    const corner=b.toWorld([0,next.height])
    const from=a.toWorld([a.length,previous.height],previous.projection)
    const to=b.toWorld([0,next.height],next.projection)
    const dx=to[0]-from[0],dz=to[2]-from[2]
    const pastEnd=(dx*b.uz-dz*b.ux)/turn
    const pastStart=(dx*a.uz-dz*a.ux)/turn
    const limit=3*Math.max(previous.projection,next.projection)
    if(pastEnd<0||pastStart>0||Math.max(pastEnd,-pastStart)>limit) {
      surfaces.push([corner,from,to])
    } else {
      const miter:Vertex=[from[0]+pastEnd*a.ux,next.height,from[2]+pastEnd*a.uz]
      surfaces.push([corner,from,miter,to])
    }
  }
  return surfaces
}

export function solveHouse(s,house:House,sun:Vertex,daylight:boolean) {
  const {corners,openings}=house
  const [sx,sy,sz]=sun
  const clockwise=area(corners)<0
  const rooms=ShapeUtils.triangulateShape(corners.map(([x,z])=>new Vector2(x,z)),[])
    .map(indices=>indices.map(i=>corners[i]))
  const ground=house.ground
  let outdoorBoundary=rect(-s.span/2,0,s.span/2,s.patio)
  if(ground?.around) {
    const xs=corners.map(([x])=>x),zs=corners.map(([,z])=>z)
    outdoorBoundary=rect(Math.min(...xs)-ground.left,Math.min(...zs)-ground.top,
      Math.max(...xs)+ground.right,Math.max(...zs)+ground.bottom)
  }
  const patios=rooms.reduce(carve,[outdoorBoundary])
  const walls=corners.map((a,i)=>{
    const b=corners[(i+1)%corners.length],length=wallLength(corners,i)
    const ux=(b[0]-a[0])/length,uz=(b[1]-a[1])/length
    const nx=clockwise?-uz:uz,nz=clockwise?ux:-ux
    const toWorld=([x,y]:Point,offset=0):Vertex=>[a[0]+ux*x+nx*offset,y,a[1]+uz*x+nz*offset]
    const panels=rect(0,0,length,s.height)
    const glass=openings.filter(o=>o.wall===i).map(o=>rect(o.center-o.width/2,o.sill,o.center+o.width/2,o.sill+o.height))
    return {a,b,length,ux,uz,nx,nz,toWorld,glass,solid:glass.reduce(carve,[panels])}
  })
  const mountWall=walls[house.awningWall]
  // Mount the awning relative to the selected wall’s midpoint.
  const geometry=awningGeometry(s)
  const toMountedWall=([x,y,z]:Vertex)=>mountWall.toWorld([x+mountWall.length/2,y],z)
  const awning=geometry.fabric.map(toMountedWall)
  const frame=geometry.frame.map(toMountedWall)
  const eaves=eaveSurfaces(walls,house.eaves,clockwise)
  const opaque=walls.flatMap(w=>w.solid.map(p=>p.map(v=>w.toWorld(v))))
  opaque.push(...rooms.map(p=>p.map(([x,z]):Vertex=>[x,s.height,z])))
  opaque.push(...eaves)
  if(awning.length)opaque.push(awning)
  const active=daylight&&sy>epsilon
  const floorProjection=(p:Vertex[]):Polygon=>p.map(([x,y,z])=>[x-y*sx/sy,z-y*sz/sy])
  const blockers=active?opaque.map(floorProjection):[]
  const litPatio=active?blockers.reduce(carve,patios):[]
  let openingLit=false,frontLit=false
  const candidates:Polygon[]=[]
  const facades=walls.map(w=>{
    const sunNormal=sx*w.nx+sz*w.nz
    const facesSun=active&&sunNormal>epsilon
    frontLit ||= facesSun&&w.glass.length>0
    function project(p:Vertex[]):Polygon {
      return clipFront(p,v=>(v[0]-w.a[0])*w.nx+(v[2]-w.a[1])*w.nz-epsilon).map(([x,y,z])=>{
        const t=((x-w.a[0])*w.nx+(z-w.a[1])*w.nz)/sunNormal
        return [(x-w.a[0]-t*sx)*w.ux+(z-w.a[1]-t*sz)*w.uz,y-t*sy]
      })
    }
    const shadows=facesSun?opaque.map(project).filter(p=>p.length>=3):[]
    const shades=[...w.solid,...w.glass].flatMap(panel=>{
      if(!facesSun)return []
      let uncovered=[panel]
      const result:Polygon[]=[]
      for(const shadow of shadows) {
        const hits=uncovered.map(p=>intersect(p,shadow)).filter(p=>p.length)
        if(hits.length) {result.push(...hits);uncovered=carve(uncovered,shadow)}
      }
      return result
    })
    if(facesSun) {
      const litGlass=shadows.reduce(carve,w.glass)
      openingLit ||= litGlass.length>0
      for(const opening of litGlass) {
        const footprint=floorProjection(opening.map(p=>w.toWorld(p)))
        for(const room of rooms) {
          const patch=intersect(footprint,room)
          if(patch.length)candidates.push(patch)
        }
      }
    }
    return {...w,facesSun,shades}
  })
  const litRoom:Polygon[]=[]
  for(const patch of blockers.reduce(carve,candidates)) {
    litRoom.push(...litRoom.reduce(carve,[patch]))
  }
  return {rooms,patios,outdoorBoundary,awning,frame,eaves,litPatio,litRoom,openingLit,frontLit,facades,corners,
    hasGlass:openings.length>0}
}
