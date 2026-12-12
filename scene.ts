import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {planDirection} from './directions'
import type {solveHouse} from './house'
import {intersect, subtract, type Polygon, type Point, type Vertex} from './geometry'

export const colors={shade:'#243344',sun:'#ffd486',room:'#ffbc5e',canopy:'#af5044',frame:'#698c9c',eave:'#98b6c6'}
const floor = (p: Point[],h=0):Vertex[]=>p.map(([x,z])=>[x,h,z])
const wall = (p: Point[],z=0):Vertex[]=>p.map(([x,y])=>[x,y,z])

export function makeScene(host: HTMLElement, northIndicator: HTMLElement) {
  const scene=new T.Scene(), stage=new T.Group()
  scene.background=new T.Color('#263439')
  scene.add(stage)
  const renderer=new T.WebGLRenderer({antialias:true})
  renderer.setPixelRatio(Math.min(devicePixelRatio,2))
  renderer.domElement.setAttribute('aria-label','Floorplan and sunlight visualization')
  host.prepend(renderer.domElement)
  const perspective=new T.PerspectiveCamera(43,1,.05,250)
  const plan=new T.OrthographicCamera(-1,1,1,-1,.1,250)
  plan.up.set(0,0,-1)
  const controls=new OrbitControls(perspective,renderer.domElement)
  controls.maxPolarAngle=Math.PI/2-.035
  controls.maxDistance=100
  controls.minDistance=2
  let camera:T.Camera=plan, worldSpan=1, width=1,height=1
  let bounds={left:-5,right:5,back:-6,front:5}
  let texture:T.Texture|null=null, textureUrl='', homeSet=false
  let north=planDirection(0,0)
  const render=()=>{
    renderer.render(scene,camera)
    // Project true north onto the active camera's screen axes.
    const axes=camera.matrixWorld.elements
    const [northX,northZ]=north
    const right=axes[0]*northX+axes[2]*northZ
    const up=axes[4]*northX+axes[6]*northZ
    northIndicator.style.setProperty('--north-angle',Math.atan2(right,up)+'rad')
  }
  controls.addEventListener('change',render)

  function resize() {
    width=Math.max(host.clientWidth,1)
    height=Math.max(host.clientHeight,1)
    const aspect=width/height
    worldSpan=Math.max(bounds.right-bounds.left+1.6,(bounds.front-bounds.back+1.6)*aspect)
    const vertical=worldSpan/aspect
    plan.left=-worldSpan/2; plan.right=worldSpan/2; plan.top=vertical/2; plan.bottom=-vertical/2
    const x=(bounds.left+bounds.right)/2,z=(bounds.front+bounds.back)/2
    plan.position.set(x,60,z)
    plan.lookAt(x,0,z)
    plan.updateProjectionMatrix()
    plan.updateMatrixWorld()
    perspective.aspect=aspect
    perspective.updateProjectionMatrix()
    renderer.setSize(width,height,false)
    render()
  }

  function home(inside=false) {
    const size=Math.max(bounds.right-bounds.left,bounds.front-bounds.back,6)
    controls.maxDistance=Math.max(100,size*3)
    perspective.far=Math.max(250,size*5)
    perspective.updateProjectionMatrix()
    controls.target.set((bounds.left+bounds.right)/2,.65,(bounds.front+bounds.back)/2)
    perspective.position.copy(controls.target).add(new T.Vector3(size*.74,size*.78,size*(inside ? -.94 : .94)))
    controls.update()
    render()
  }

  function clear() {
    for (const object of [...stage.children]) {
      stage.remove(object)
      object.geometry.dispose()
      object.material.dispose()
    }
  }

  function surface(points:Vertex[],color:string,opacity=1,map:T.Texture|null=null,uv:Point[]|null=null,order=0) {
    if (points.length<3) return
    const geo=new T.BufferGeometry()
    geo.setAttribute('position',new T.Float32BufferAttribute(points.flat(),3))
    if (uv) geo.setAttribute('uv',new T.Float32BufferAttribute(uv.flat(),2))
    geo.setIndex(points.slice(2).flatMap((_,i)=>[0,i+1,i+2]))
    const mesh=new T.Mesh(geo,new T.MeshBasicMaterial({color,opacity,map,side:T.DoubleSide,transparent:opacity<1 || !!map,depthWrite:opacity===1 && !map}))
    mesh.renderOrder=order
    stage.add(mesh)
  }

  function line(points:Vertex[],color:string,opacity=1,order=0) {
    if(points.length<2)return
    const object=new T.Line(new T.BufferGeometry().setFromPoints(points.map(p=>new T.Vector3(...p))),new T.LineBasicMaterial({color,opacity,transparent:opacity<1,depthWrite:opacity===1}))
    object.renderOrder=order
    stage.add(object)
  }

  function beam(from:Vertex,to:Vertex,thickness:number) {
    const start=new T.Vector3(...from),end=new T.Vector3(...to)
    const direction=end.clone().sub(start)
    const length=direction.length()
    if(length<1e-5)return
    const mesh=new T.Mesh(new T.BoxGeometry(thickness,length,thickness),new T.MeshBasicMaterial({color:colors.frame}))
    mesh.position.copy(start).lerp(end,.5)
    mesh.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),direction.divideScalar(length))
    stage.add(mesh)
  }

  function drawAwning(fabric:Vertex[],frame:Vertex[],orbit:boolean) {
    if(orbit)surface(fabric,colors.canopy)
    if(fabric.length) {
      const border=[...fabric,fabric[0]]
      line(orbit?border:border.map(([x,,z]):Vertex=>[x,.03,z]),orbit?'#6c2727':'#fb8876')
    }
    const [wallLeft,wallRight,frontRight,frontLeft]=frame
    beam(wallLeft,frontLeft,.06)
    beam(wallRight,frontRight,.06)
    beam(frontLeft,frontRight,.06)
    for(const corner of [frontLeft,frontRight]) {
      const [x,,z]=corner
      beam([x,0,z],corner,.08)
    }
  }

  function draw(s,model,view,img,houseModel:ReturnType<typeof solveHouse>|null=null,selectedWall=-1,showFullPlan=false) {
    camera=view==='plan'?plan:perspective
    north=planDirection(0,s.bearing)
    controls.enabled=view==='orbit'
    clear()
    const {patio,interior,litPatio,litRoom,wall:panels,glass,facadeShade,frontLit}=model
    const {awning,frame}=houseModel??model
    const patios=houseModel?.patios??[patio], rooms=houseModel?.rooms??[interior]
    const combined=[...patios,...rooms]
    const overhangs=[...(houseModel?.eaves.flat()??[]),...frame]
    const extents=[...combined.flat(),...overhangs.map(([x,,z]):Point=>[x,z])]
    const xs=extents.map(p=>p[0]),zs=extents.map(p=>p[1])
    bounds={left:Math.min(...xs),right:Math.max(...xs),back:Math.min(...zs),front:Math.max(...zs)}
    patios.forEach(p=>surface(floor(p),'#a9a596'))
    rooms.forEach(p=>surface(floor(p),'#a29b89'))
    if (img && texture) {
      const angle=img.angle*Math.PI/180, c=Math.cos(angle),d=Math.sin(angle)
      const w=img.width,h=w/img.aspect
      const toWorld=([u,v]:Point):Point=>[img.x+u*c-v*d,img.z+u*d+v*c]
      const bounds=([[-w/2,-h/2],[w/2,-h/2],[w/2,h/2],[-w/2,h/2]] as Point[]).map(toWorld)
      if (showFullPlan) surface(floor(bounds,-.003),'#ffffff',.65,texture,[[0,1],[1,1],[1,0],[0,0]])
      for (const ground of combined) {
        const clipped=intersect(bounds,ground)
        const uv=clipped.map(([x,z]):Point=>[.5+((x-img.x)*c+(z-img.z)*d)/w,.5-(-(x-img.x)*d+(z-img.z)*c)/h])
        surface(floor(clipped,.004),'#ffffff',1,texture,uv,1)
      }
    }
    for (const indoor of [false,true]) {
      const ground=indoor?rooms:patios
      const lit=indoor?(houseModel?.litRoom??litRoom):(houseModel?.litPatio??litPatio)
      const shaded=lit.reduce((pieces,patch)=>pieces.flatMap(p=>intersect(p,patch).length?subtract(p,patch):[p]),ground)
      shaded.forEach(p=>surface(floor(p,.008),colors.shade,.55,null,null,2))
      for (const patch of lit) {
        surface(floor(patch,.008),indoor?colors.room:colors.sun,indoor ? .59 : .43,null,null,2)
        if (indoor&&!houseModel) line(floor([...patch,patch[0]],.016),'#fff0af',.95,4)
      }
    }
    for(let x=Math.ceil(bounds.left);x<=bounds.right;x++) line([[x,.011,bounds.back],[x,.011,bounds.front]],'#f4fbf7',.17,3)
    for(let z=Math.ceil(bounds.back);z<=bounds.front;z++) line([[bounds.left,.011,z],[bounds.right,.011,z]],'#f4fbf7',.17,3)
    for (const ground of [houseModel?.outdoorBoundary??patio,houseModel?.corners??interior]) line(floor([...ground,ground[0]],.014),'#d5dbce',.8,4)
    if(showFullPlan&&img) {
      const rad=img.angle*Math.PI/180,c=Math.abs(Math.cos(rad)),d=Math.abs(Math.sin(rad))
      const dx=(c*img.width+d*img.width/img.aspect)/2,dz=(d*img.width+c*img.width/img.aspect)/2
      bounds={left:Math.min(bounds.left,img.x-dx),right:Math.max(bounds.right,img.x+dx),
        back:Math.min(bounds.back,img.z-dz),front:Math.max(bounds.front,img.z+dz)}
    }
    if(houseModel) {
      houseModel.facades.forEach((facade,i)=>{
        const {a,b,length,solid,glass,shades,facesSun,toWorld}=facade
        const selected=i===selectedWall
        if(view==='orbit') {
          solid.forEach(p=>surface(p.map(v=>toWorld(v)),facesSun?'#ccbaa5':'#79858a'))
          shades.forEach(p=>surface(p.map(v=>toWorld(v,.005)),colors.shade,.62,null,null,2))
          if(selected) {
            const border: Point[]=[[0,0],[length,0],[length,s.height],[0,s.height],[0,0]]
            line(border.map(p=>toWorld(p,.014)),'#ffd263')
            line([toWorld([0,0],.018),toWorld([0,s.height],.018)],'#ffffff')
          }
          glass.forEach(p=>{
            surface(p.map(v=>toWorld(v,.001)),'#8bd4dc',.24,null,null,3)
            line([...p,p[0]].map(v=>toWorld(v,.008)),'#c7e7e5')
          })
        } else {
          if(selected) {
            const highlight:Vertex[]=[toWorld([0,.022],-.075),toWorld([length,.022],-.075),toWorld([length,.022],.075),toWorld([0,.022],.075)]
            surface(highlight,'#ffd263')
          } else line(floor([a,b],.025),'#e2ebe5')
          glass.forEach(p=>line([toWorld([p[0][0],.029]),toWorld([p[1][0],.029])],'#4de2ee'))
        }
      })
      for(const eave of houseModel.eaves) {
        if(view==='orbit')surface(eave,colors.eave)
        line([...eave,eave[0]].map(([x,y,z]):Vertex=>[x,view==='orbit'?y:.019,z]),'#badbe8')
      }
    } else if(view==='orbit') {
      panels.forEach(p=>surface(wall(p),frontLit?'#ccbaa5':'#79858a'))
      facadeShade.forEach(p=>surface(wall(p,.005),colors.shade,.62,null,null,2))
      if(glass.length) {
        surface(wall(glass,.001),'#8bd4dc',.22,null,null,3)
        line(wall([...glass,glass[0]],.008),'#c7e7e5')
      }
      line([[s.awningX-s.width/2,s.mount,.01],[s.awningX+s.width/2,s.mount,.01]],'#562d29')
    } else {
      panels.forEach(p=>{
        if(!p.some(point=>point[1]===0))return
        const xs=p.map(point=>point[0])
        line([[Math.min(...xs),.025,0],[Math.max(...xs),.025,0]],'#e2ebe5')
      })
      if(glass.length) line([[glass[0][0],.027,0],[Math.max(...glass.map(p=>p[0])),.027,0]],'#4de2ee')
    }
    drawAwning(awning,frame,view==='orbit')
    if(!homeSet && view==='orbit') {homeSet=true;home()}
    resize()
  }

  const observer=new ResizeObserver(resize)
  observer.observe(host)
  const picker=new T.Raycaster()
  const groundPlane=new T.Plane(new T.Vector3(0,1,0),0)
  return {
    draw,home,
    load(url:string,onReady:()=>void,onError:()=>void) {
      textureUrl=url
      texture?.dispose()
      texture=null
      if(!url) return
      new T.TextureLoader().load(url,next=>{
        if(url!==textureUrl){next.dispose();return}
        next.colorSpace=T.SRGBColorSpace
        next.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy())
        texture=next
        onReady()
      },undefined,()=>{if(url===textureUrl)onError()})
    },
    scale:()=>worldSpan/width,
    screen([x,z]:Point) {
      const p=new T.Vector3(x,0,z).project(plan)
      return [(p.x+1)*width/2,(1-p.y)*height/2]
    },
    pick(x:number,y:number):Point|null {
      const box=renderer.domElement.getBoundingClientRect()
      if (!width || !height) return null
      picker.setFromCamera(new T.Vector2((x-box.left)*2/width-1,1-(y-box.top)*2/height),plan)
      const result=picker.ray.intersectPlane(groundPlane,new T.Vector3())
      return result?[result.x,result.z]:null
    },
    dispose() {observer.disconnect();controls.dispose();clear();textureUrl='';texture?.dispose();renderer.dispose();renderer.domElement.remove()},
  }
}
