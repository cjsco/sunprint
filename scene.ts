import * as T from 'three'
import {OrbitControls} from 'three/addons/controls/OrbitControls.js'
import {intersect, subtract, type Polygon, type Point, type Vertex} from './geometry'

export const colors={shade:'#243344',sun:'#ffd486',room:'#ffbc5e',canopy:'#af5044'}
const floor = (p: Point[],h=0):Vertex[]=>p.map(([x,z])=>[x,h,z])
const wall = (p: Point[],z=0):Vertex[]=>p.map(([x,y])=>[x,y,z])

export function makeScene(host: HTMLElement) {
  const scene=new T.Scene(), stage=new T.Group()
  scene.background=new T.Color('#263439')
  scene.add(stage)
  const renderer=new T.WebGLRenderer({antialias:true})
  renderer.setPixelRatio(Math.min(devicePixelRatio,2))
  renderer.domElement.setAttribute('aria-label','Awning, floorplan and sunlight visualization')
  host.prepend(renderer.domElement)
  const perspective=new T.PerspectiveCamera(43,1,.05,250)
  const plan=new T.OrthographicCamera(-1,1,1,-1,.1,250)
  plan.up.set(0,0,-1)
  const controls=new OrbitControls(perspective,renderer.domElement)
  controls.maxPolarAngle=Math.PI/2-.035
  controls.maxDistance=100
  controls.minDistance=2
  let camera:T.Camera=plan, worldSpan=1, width=1,height=1, dims={span:10,patio:5,interior:6}
  let texture:T.Texture|null=null, textureUrl='', homeSet=false
  const render=()=>renderer.render(scene,camera)
  controls.addEventListener('change',render)

  function resize() {
    width=Math.max(host.clientWidth,1)
    height=Math.max(host.clientHeight,1)
    const aspect=width/height
    worldSpan=Math.max(dims.span+1.6,(dims.patio+dims.interior+1.6)*aspect)
    const vertical=worldSpan/aspect
    plan.left=-worldSpan/2; plan.right=worldSpan/2; plan.top=vertical/2; plan.bottom=-vertical/2
    const center=(dims.patio-dims.interior)/2
    plan.position.set(0,60,center)
    plan.lookAt(0,0,center)
    plan.updateProjectionMatrix()
    plan.updateMatrixWorld()
    perspective.aspect=aspect
    perspective.updateProjectionMatrix()
    renderer.setSize(width,height,false)
    render()
  }

  function home(inside=false) {
    const size=Math.max(dims.span,dims.patio+dims.interior,6)
    controls.target.set(0,.65,(dims.patio-dims.interior)/2)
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

  function draw(s,model,view,img) {
    dims=s
    camera=view==='plan'?plan:perspective
    controls.enabled=view==='orbit'
    clear()
    const {patio,interior,awning,litPatio,litRoom,wall:panels,glass,facadeShade,frontLit}=model
    surface(floor(patio),'#a9a596')
    surface(floor(interior),'#a29b89')
    if (img && texture) {
      const angle=img.angle*Math.PI/180, c=Math.cos(angle),d=Math.sin(angle)
      const w=img.width,h=w/img.aspect
      const toWorld=([u,v]:Point):Point=>[img.x+u*c-v*d,img.z+u*d+v*c]
      const bounds=([[-w/2,-h/2],[w/2,-h/2],[w/2,h/2],[-w/2,h/2]] as Point[]).map(toWorld)
      for (const ground of [patio,interior]) {
        const clipped=intersect(bounds,ground)
        const uv=clipped.map(([x,z]):Point=>[.5+((x-img.x)*c+(z-img.z)*d)/w,.5-(-(x-img.x)*d+(z-img.z)*c)/h])
        surface(floor(clipped,.004),'#ffffff',1,texture,uv,1)
      }
    }
    for (const [ground,lit] of [[patio,litPatio],[interior,litRoom]]) {
      const shaded=lit.reduce((pieces,patch)=>pieces.flatMap(p=>subtract(p,patch)),[ground])
      shaded.forEach(p=>surface(floor(p,.008),colors.shade,.55,null,null,2))
      for (const patch of lit) {
        const indoor=ground===interior
        surface(floor(patch,.008),indoor?colors.room:colors.sun,indoor ? .59 : .43,null,null,2)
        if (indoor) line(floor([...patch,patch[0]],.016),'#fff0af',.95,4)
      }
    }
    const half=s.span/2
    for(let x=Math.ceil(-half);x<=half;x++) line([[x,.011,-s.interior],[x,.011,s.patio]],'#f4fbf7',.17,3)
    for(let z=Math.ceil(-s.interior);z<=s.patio;z++) line([[-half,.011,z],[half,.011,z]],'#f4fbf7',.17,3)
    for (const ground of [patio,interior]) line(floor([...ground,ground[0]],.014),'#d5dbce',.8,4)
    if(view==='orbit') {
      panels.forEach(p=>surface(wall(p),frontLit?'#ccbaa5':'#79858a'))
      facadeShade.forEach(p=>surface(wall(p,.005),colors.shade,.62,null,null,2))
      if(glass.length) {
        surface(wall(glass,.001),'#8bd4dc',.22,null,null,3)
        line(wall([...glass,glass[0]],.008),'#c7e7e5')
      }
      surface(awning,colors.canopy)
      if(awning.length)line([...awning,awning[0]],'#6c2727')
      line([[s.awningX-s.width/2,s.mount,.01],[s.awningX+s.width/2,s.mount,.01]],'#562d29')
    } else {
      panels.forEach(p=>{
        if(!p.some(point=>point[1]===0))return
        const xs=p.map(point=>point[0])
        line([[Math.min(...xs),.025,0],[Math.max(...xs),.025,0]],'#e2ebe5')
      })
      if(glass.length) line([[glass[0][0],.027,0],[Math.max(...glass.map(p=>p[0])),.027,0]],'#4de2ee')
      if(awning.length)line([...awning,awning[0]].map(([x,,z]):Vertex=>[x,.03,z]),'#fb8876')
    }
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
