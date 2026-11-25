import {DateTime} from 'luxon'
import {siteTimeZone} from './local-time'
import {eaveError,maxGroundMargin,openingError,outlineError,type House} from './house'

export const initial={span:10,height:3.2,patio:5,interior:6,bearing:0,width:4,projection:3,extension:10,mount:2.75,tilt:10,awningX:0,glassX:0,glassWidth:3,glassHeight:2.2,sill:0}
export type Setting=keyof typeof initial
export type Plan={url:string,name:string,aspect:number,width:number,angle:number,x:number,z:number}
export type Location={lat:number,lon:number,name:string,zone:string,zoneOverride?:boolean}
export type View='plan'|'orbit'
type Project={settings:typeof initial,location:Location,date:string,minute:number,utcOffset?:number,view:View,house:House|null,plan:Plan|null}
const format='sunprint'
const legacyFormat='awning-shade-planner'
const limits:Record<Setting,[number,number]>={
  span:[1,30],height:[.5,15],patio:[.5,30],interior:[.5,30],bearing:[0,360],
  width:[.1,30],projection:[.1,15],extension:[0,100],mount:[.1,15],tilt:[0,60],
  awningX:[-75,75],glassX:[-15,15],glassWidth:[0,30],glassHeight:[0,15],sill:[0,15],
}
const within=(value:unknown,min:number,max:number):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max

function readDataUrl(blob:Blob):Promise<string> {
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(String(reader.result))
    reader.onerror=()=>reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

export async function saveProject(project:Project) {
  let floorplan=null
  if (project.plan) {
    const {url,aspect,...placement}=project.plan
    const response=await fetch(url)
    if(!response.ok)throw new Error('The floorplan image could not be read.')
    const blob=await response.blob()
    floorplan={...placement,image:await readDataUrl(blob)}
  }
  const {plan,...settings}=project
  let version=1
  if(project.house) {
    version=2
    if(project.house.eaves.length)version=3
    if(project.house.awningWall!==0)version=4
    if(project.house.ground)version=5
  }
  const body=JSON.stringify({format,version,...settings,floorplan},null,2)
  const url=URL.createObjectURL(new Blob([body],{type:'application/json'}))
  const link=document.createElement('a')
  link.href=url
  link.download='sunprint-project.json'
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}

export async function loadProject(file:File):Promise<Project> {
  let saved
  try { saved=JSON.parse(await file.text()) }
  catch { throw new Error('Choose a valid planner project JSON file.') }
  if(saved?.format!==format && saved?.format!==legacyFormat)throw new Error('This file is not an Sunprint project.')
  if(![1,2,3,4,5].includes(saved.version))throw new Error('This project was saved in an unsupported format version.')
  const {settings,location,date,minute,utcOffset,view,floorplan}=saved
  const keys=Object.keys(limits) as Setting[]
  if(!keys.every(key=>within(settings?.[key],...limits[key]))||
     !within(location?.lat,-90,90)||!within(location?.lon,-180,180)||
     typeof location?.zone!=='string'||typeof location?.name!=='string'||
     (location.zoneOverride!==undefined&&typeof location.zoneOverride!=='boolean')||
     typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||
     (utcOffset!==undefined&&!within(utcOffset,-840,840))||
     !Number.isInteger(minute)||!within(minute,0,1439)||(view!=='plan'&&view!=='orbit')) {
    throw new Error('The project contains missing or invalid settings.')
  }

  const zone=location.zoneOverride?location.zone:siteTimeZone(location.lat,location.lon)
  if(!DateTime.fromISO(date,{zone}).isValid)throw new Error('The project contains an invalid date or time zone.')

  let house:House|null=null
  if(saved.version>=3||(saved.version===2&&saved.house!==null)) {
    const {corners,openings}=saved.house??{}
    const eaves=saved.version>=3?saved.house?.eaves:[]
    const awningWall=saved.version>=4?saved.house?.awningWall:0
    if(!Array.isArray(corners)||corners.some(p=>!Array.isArray(p)||p.length!==2)||
       !Array.isArray(openings)||openings.length>40||openings.some(o=>!o||typeof o!=='object')||
       outlineError(corners)||openingError({corners,openings,eaves:[],awningWall},settings.height)) {
      throw new Error('The project contains an invalid house outline or glazing.')
    }
    if(!Array.isArray(eaves)||eaves.length>corners.length||eaves.some(eave=>!eave||typeof eave!=='object')||
       eaveError({corners,openings,eaves,awningWall},settings.height)) {
      throw new Error('The project contains an invalid eave.')
    }
    if(!Number.isInteger(awningWall)||awningWall<0||awningWall>=corners.length) {
      throw new Error('The project contains an invalid awning wall.')
    }
    const ground=saved.version>=5?saved.house?.ground:undefined
    if(saved.version>=5&&(typeof ground?.around!=='boolean'||
       ![ground.left,ground.right,ground.top,ground.bottom].every(margin=>within(margin,0,maxGroundMargin)))) {
      throw new Error('The project contains invalid outdoor ground settings.')
    }
    house={corners,openings,eaves,awningWall,ground}
  }
  let plan:Plan|null=null
  if(floorplan!==null) {
    const {name,x,z,width,angle,image}=floorplan??{}
    if(typeof name!=='string'||![x,z,width,angle].every(Number.isFinite)||width<=0||
       typeof image!=='string'||!/^data:(?:image\/[\w.+-]+|application\/octet-stream);base64,/i.test(image)) {
      throw new Error('The project contains an invalid floorplan.')
    }
    const blob=await (await fetch(image)).blob()
    const url=URL.createObjectURL(blob)
    try {
      const preview=new Image()
      preview.src=url
      await preview.decode()
      if(!preview.naturalWidth||!preview.naturalHeight)throw new Error()
      plan={url,name,x,z,width,angle,aspect:preview.naturalWidth/preview.naturalHeight}
    } catch {
      URL.revokeObjectURL(url)
      throw new Error('The embedded floorplan image could not be opened.')
    }
  }
  return {
    settings:Object.fromEntries(keys.map(key=>[key,settings[key]])) as typeof initial,
    location:{lat:location.lat,lon:location.lon,name:location.name,zone,zoneOverride:location.zoneOverride},
    date,minute,utcOffset,view,house,plan,
  }
}
