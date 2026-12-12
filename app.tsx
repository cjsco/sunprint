import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {getPosition} from 'suncalc'
import {planBearingFromNorth,sunDirection} from './directions'
import {localTimeOptions,siteTimeZone} from './local-time'
import {DateTime,IANAZone} from 'luxon'
import {area,effectiveAwningLength,solve,type Point} from './geometry'
import {makeScene,colors} from './scene'
import {initial,loadProject,saveProject,type Location,type Plan,type Setting,type View} from './project'
import {eaveError,maxGroundMargin,openingError,outlineError,seedHouse,solveHouse,type House} from './house'
import {HouseEditor} from './house-editor'
import './style.css'

const rad=Math.PI/180
const groundFields=[
  ['left','Left of house (m)'],['right','Right of house (m)'],
  ['top','Toward plan top (m)'],['bottom','Toward plan bottom (m)'],
] as const
const percent=new Intl.NumberFormat(undefined,{style:'percent',maximumFractionDigits:1})

function formatCoverage(fraction:number) {
  if(fraction>0&&fraction<.0005)return '<'+percent.format(.001)
  if(fraction<1&&fraction>.9995)return '>'+percent.format(.999)
  return percent.format(fraction)
}

function NumberField({label,value,min,max,step=.1,onChange}) {
  const [draft,setDraft]=useState(String(value))
  useEffect(()=>setDraft(String(value)),[value])
  return <label>{label}<input type="number" min={min} max={max} step={step} value={draft}
    onChange={e=>{
      setDraft(e.currentTarget.value)
      if(e.currentTarget.validity.valid && e.currentTarget.value!=='')onChange(e.currentTarget.valueAsNumber)
    }}
    onBlur={()=>setDraft(String(value))}/></label>
}

function App(){
  const [s,setS]=useState(initial)
  const [location,setLocation]=useState<Location>({name:'Sydney, Australia',lat:-33.8688,lon:151.2093,zone:'Australia/Sydney'})
  const [date,setDate]=useState(DateTime.now().setZone('Australia/Sydney').toISODate())
  const [minute,setMinute]=useState(780)
  const [utcOffset,setUtcOffset]=useState<number>()
  const [zoneError,setZoneError]=useState('')
  const [query,setQuery]=useState('')
  const [results,setResults]=useState<Location[]>([])
  const [searching,setSearching]=useState(false)
  const [status,setStatus]=useState('')
  const [view,setView]=useState<View>('plan')
  const [house,setHouse]=useState<House|null>(null)
  const ground=house?.ground
  const [selectedWall,setSelectedWall]=useState(0)
  const [placingCorner,setPlacingCorner]=useState(false)
  const [houseMessage,setHouseMessage]=useState('')
  const [fileBusy,setFileBusy]=useState(false)
  const [fileMessage,setFileMessage]=useState('')
  const fileInput=useRef<HTMLInputElement>(null)
  const [img,setImage]=useState<Plan|null>(null)
  const [error,setError]=useState('')
  const [rendererError,setRendererError]=useState('')
  const [floorTool,setFloorTool]=useState<'scale'|'north'|null>(null)
  const [northMessage,setNorthMessage]=useState('')
  const calibrating=floorTool==='scale'
  const settingNorth=floorTool==='north'
  const [points,setPoints]=useState<Point[]>([])
  const [distance,setDistance]=useState(3)
  const [scale,setScale]=useState({width:0,value:1})
  const [dots,setDots]=useState<number[][]>([])
  const [wallEndpoints,setWallEndpoints]=useState<number[][]>([])
  const [revision,refresh]=useState(0)
  const host=useRef<HTMLDivElement>(null)
  const northIndicator=useRef<HTMLDivElement>(null)
  const scene=useRef<ReturnType<typeof makeScene>|null>(null)
  const uploadRequest=useRef(0)
  const hour=Math.floor(minute/60), mins=minute%60
  const clock=[hour,mins].map(v=>String(v).padStart(2,'0')).join(':')
  const possibleTimes=localTimeOptions(date,clock,location.zone)
  const instant=possibleTimes.find(time=>time.offset===utcOffset)??possibleTimes[0]
  const effectiveExtension=100*effectiveAwningLength(s)/s.projection
  const {azimuth,altitude}=getPosition(instant.toJSDate(),location.lat,location.lon)
  const sun=sunDirection(azimuth,altitude,s.bearing)
  const model=solve(s,sun,altitude>0)
  let interiorLight='Direct sun reaches the interior floor.'
  const houseModel=house?solveHouse(s,house,sun,altitude>0):null
  const light=houseModel??model
  const floorArea=Math.abs(area(houseModel?.corners??model.interior))
  const litArea=light.litRoom.reduce((total,patch)=>total+Math.abs(area(patch)),0)
  const coverage=floorArea>0?Math.min(1,litArea/floorArea):0
  if (!light.litRoom.length) {
    if (!(houseModel?.hasGlass??model.glass.length)) interiorLight='Add a window or sliding door opening to see sunlight indoors.'
    else if (altitude<=0) interiorLight='The sun is below the horizon.'
    else if (!light.frontLit) interiorLight=house?'The sun is behind the walls with glazing.':'The sun is behind the wall.'
    else if (!light.openingLit) interiorLight=house?'All sun-facing openings are shaded.':'The awning fully shades the opening.'
    else interiorLight='Sun passes through the opening, but misses the modeled interior floor.'
  }

  useLayoutEffect(()=>{
    try{scene.current=makeScene(host.current!,northIndicator.current!)}catch{setRendererError('WebGL is unavailable in this browser. Open the planner in a browser with hardware acceleration enabled.');return}
    const observer=new ResizeObserver(()=>refresh(n=>n+1))
    observer.observe(host.current!)
    return ()=>{observer.disconnect();scene.current?.dispose();scene.current=null}
  },[])

  useEffect(()=>{
    const url=img?.url??''
    scene.current?.load(url,()=>refresh(n=>n+1),()=>setError('The floorplan could not be loaded into the view.'))
    return ()=>{if(url)URL.revokeObjectURL(url)}
  },[img?.url])

  useLayoutEffect(()=>{
    const current=scene.current
    if(!current) return
    current.draw(s,model,view,img,houseModel,selectedWall,placingCorner||settingNorth)
    const mpp=current.scale()
    const target=mpp*100
    const magnitude=10**Math.floor(Math.log10(target))
    const value=([5,2,1].find(n=>n*magnitude<=target)??1)*magnitude
    setScale({width:value/mpp,value})
    setDots(points.map(current.screen))
    const facade=houseModel?.facades[selectedWall]
    setWallEndpoints(facade&&view==='plan'&&!floorTool?[current.screen(facade.a),current.screen(facade.b)]:[])
  },[s,minute,date,location,view,img,revision,points,house,selectedWall,placingCorner,floorTool])

  function field(key:Setting,label:string,min:number,max:number,step:number|"any"=.1) {
    return <NumberField label={label} min={min} max={max} step={step} value={s[key]} onChange={value=>{
      if(key==='height'&&house) {
        const problem=openingError(house,value)||eaveError(house,value)
        if(problem){setHouseMessage(problem);return}
      }
      setHouseMessage('')
      setS(old=>({...old,[key]:value}))
    }}/>
  }

  async function search(e) {
    e.preventDefault()
    if(query.trim().length<3||searching)return
    setSearching(true);setResults([]);setStatus('Searching…')
    try {
      const response=await fetch('/geocode?q='+encodeURIComponent(query.trim()),{signal:AbortSignal.timeout(12000)})
      if(!response.ok)throw Error()
      const {features}=await response.json()
      const matches=features.flatMap(({geometry,properties:p})=>{
        const [lon,lat]=geometry.coordinates
        const street=[p.housenumber,p.street].filter(Boolean).join(' ')
        const name=[...new Set([p.name,street,p.city||p.locality,p.state,p.postcode,p.country].filter(Boolean))].join(', ')
        return name?[{name,lat,lon,zone:siteTimeZone(lat,lon)}]:[]
      })
      setResults(matches);setStatus(matches.length?'Choose a matching location.':'No matches. Try including the suburb or postcode.')
    }catch{setStatus('Address search is unavailable. Try again or enter coordinates below.')}
    finally{setSearching(false)}
  }

  function chooseLocation(next:Location) {
    setLocation(next)
    setUtcOffset(undefined)
    setZoneError('')
  }

  function overrideTimeZone(event:React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const zone=String(new FormData(event.currentTarget).get('zone')??'').trim()
    if(!IANAZone.isValidZone(zone)){
      setZoneError('Enter a time zone such as Australia/Sydney.')
      return
    }
    chooseLocation({...location,zone,zoneOverride:true})
  }

  function manual(e) {
    e.preventDefault()
    const data=new FormData(e.currentTarget)
    const lat=Number(data.get('latitude')),lon=Number(data.get('longitude'))
    chooseLocation({name:'Custom coordinates',lat,lon,zone:siteTimeZone(lat,lon)})
    setResults([]);setStatus('')
  }

  function upload(file?:File) {
    if(!file)return
    const request=++uploadRequest.current
    setError('')
    const url=URL.createObjectURL(file),preview=new Image()
    preview.onload=()=>{
      if(request!==uploadRequest.current){URL.revokeObjectURL(url);return}
      setFloorTool(null);setPoints([]);setNorthMessage('')
      setImage({url,name:file.name,aspect:preview.naturalWidth/preview.naturalHeight,width:s.span,angle:0,x:0,z:0})
    }
    preview.onerror=()=>{URL.revokeObjectURL(url);if(request===uploadRequest.current)setError('Choose a supported image such as PNG, JPEG or WebP.')}
    preview.src=url
  }

  async function downloadProject() {
    setFileBusy(true)
    setFileMessage('')
    try {
      await saveProject({settings:s,location,date,minute,utcOffset:possibleTimes.length>1?instant.offset:undefined,view,house,plan:img})
      setFileMessage('Project downloaded.')
    } catch {
      setFileMessage('Could not save the project. Try again.')
    } finally {setFileBusy(false)}
  }

  async function openProject(file?:File) {
    if(!file)return
    setFileBusy(true)
    setFileMessage('')
    try {
      const project=await loadProject(file)
      ++uploadRequest.current
      setViewMode(project.view)
      setS(project.settings)
      setHouse(project.house)
      setSelectedWall(project.house?.awningWall??0)
      setHouseMessage('')
      setLocation(project.location)
      setUtcOffset(project.utcOffset)
      setZoneError('')
      setDate(project.date)
      setMinute(project.minute)
      setImage(project.plan)
      setNorthMessage('')
      setQuery('')
      setResults([])
      setStatus('')
      setFileMessage('Project loaded.')
    } catch (error) {
      setFileMessage(error instanceof Error ? error.message : 'Could not open the project.')
    } finally {setFileBusy(false)}
  }

  function pick(e:React.MouseEvent) {
    if (placingCorner&&house) {
      const point=scene.current?.pick(e.clientX,e.clientY)
      if(!point)return
      const updated:House={...house,corners:house.corners.map((p,i)=>i===selectedWall?point.map(v=>Math.round(v*100)/100) as Point:p)}
      const problem=outlineError(updated.corners)||openingError(updated,s.height)||eaveError(updated,s.height)
      setHouseMessage(problem)
      if(!problem){setHouse(updated);setPlacingCorner(false)}
      return
    }
    if(!floorTool || !img || points.length===2)return
    const p=scene.current?.pick(e.clientX,e.clientY)
    if(!p)return
    const angle=img.angle*rad, c=Math.cos(angle),d=Math.sin(angle),x=p[0]-img.x,z=p[1]-img.z
    if(Math.abs(x*c+z*d)>img.width/2 || Math.abs(-x*d+z*c)>img.width/img.aspect/2) {
      setError('Select a point on the floorplan image.')
      return
    }
    const minDistance=settingNorth?scene.current!.scale()*4:.03
    if(points.length && Math.hypot(p[0]-points[0][0],p[1]-points[0][1])<minDistance) {
      setError('Choose a second point farther from the first.')
      return
    }
    setError('')
    if(settingNorth&&points.length) {
      const bearing=planBearingFromNorth(points[0],p)
      setS(old=>({...old,bearing}))
      setFloorTool(null)
      setPoints([])
      setNorthMessage('North set from floorplan. Set it again if you rotate the image.')
    } else setPoints(old=>[...old,p])
  }

  function calibrate() {
    if(!img || points.length!==2)return
    const [a,b]=points
    const ratio=distance/Math.hypot(a[0]-b[0],a[1]-b[1])
    setImage({...img,width:img.width*ratio,x:a[0]+(img.x-a[0])*ratio,z:a[1]+(img.z-a[1])*ratio})
    setFloorTool(null);setPoints([]);setError('')
  }

  function setViewMode(mode:View){setView(mode);setPlacingCorner(false);setFloorTool(null);setPoints([]);setError('')}

  function toggleFloorTool(tool:'scale'|'north') {
    setViewMode('plan')
    setFloorTool(floorTool===tool?null:tool)
    setNorthMessage('')
  }

  return <main>
    <header><h1>Sunprint</h1><p>See where sunlight and shade fall in and around your home.</p></header>
    <div className="project-actions">
      <button disabled={fileBusy} onClick={downloadProject}>Save project</button>
      <button disabled={fileBusy} onClick={()=>fileInput.current?.click()}>Load project</button>
      <input ref={fileInput} type="file" aria-label="Project file" accept=".json,application/json" hidden onChange={e=>{openProject(e.currentTarget.files?.[0]);e.currentTarget.value=''}}/>
      <small role="status">{fileMessage}</small>
    </div>
    <div className="layout">
      <aside aria-label="Simulation settings" tabIndex={0}>
        <details open><summary>Location</summary>
          <div className="stack">
            <form className="lookup" onSubmit={search}><input aria-label="Street address" placeholder="Search street address" value={query} onChange={e=>setQuery(e.target.value)} maxLength={200}/><button disabled={searching||query.trim().length<3}>Search</button></form>
            <small role="status">{status}</small>
            {results.map((result,i)=><button className="result" key={i} onClick={()=>{chooseLocation(result);setResults([]);setStatus('')}}>{result.name}</button>)}
            <small>{location.name} · {location.zone.replaceAll('_',' ')}{location.zoneOverride?' (manual)':''}</small>
            {location.zone==='UTC'&&!location.zoneOverride&&<small className="error">Select your site’s time zone if UTC is incorrect.</small>}
            <details><summary>Time zone</summary>
              <form className="stack" onSubmit={overrideTimeZone}>
                <label>Time zone (IANA name)<input key={location.zone} name="zone" defaultValue={location.zone} required/></label>
                <button>Use this time zone</button>
                {location.zoneOverride&&<button type="button" onClick={()=>chooseLocation({...location,zone:siteTimeZone(location.lat,location.lon),zoneOverride:false})}>Use automatic time zone</button>}
                {zoneError&&<small className="error" role="alert">{zoneError}</small>}
              </form>
            </details>
            <small>Search by <a href="https://github.com/komoot/photon">Photon</a> · © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a></small>
            <details><summary>Enter coordinates</summary><form className="stack" onSubmit={manual}><div className="fields"><label>Latitude<input defaultValue={location.lat} key={location.lat} name="latitude" type="number" step="any" min="-90" max="90" required/></label><label>Longitude<input defaultValue={location.lon} key={location.lon} name="longitude" type="number" step="any" min="-180" max="180" required/></label></div><button>Use coordinates</button></form></details>
          </div>
        </details>
        <details open><summary>Date and time</summary>
          <div className="stack">
            <label>Date<input type="date" required value={date} onChange={e=>{if(e.currentTarget.valueAsDate){setDate(e.currentTarget.value);setUtcOffset(undefined)}}}/></label>
            <label>Local time · <strong>{instant.toFormat('HH:mm ZZZZ')}</strong><input type="range" min={0} max={1439} step={1} value={minute} onChange={e=>setMinute(e.currentTarget.valueAsNumber)}/></label>
            {possibleTimes.length>1&&<label>Repeated local time
              <select aria-label="Repeated local time" value={instant.offset} onChange={e=>setUtcOffset(Number(e.target.value))}>
                {possibleTimes.map((time,i)=><option key={time.offset} value={time.offset}>{i===0?'First':'Second'} {time.toFormat('HH:mm (ZZ)')}</option>)}
              </select>
            </label>}
            {instant.toFormat('HH:mm')!==clock&&<small>{clock} is skipped by daylight saving. Showing the equivalent time after the clock change.</small>}
          </div>
        </details>
        <details open><summary>Retractable awning</summary>
          <div className="stack">
          {house&&<label>Awning wall<select aria-label="Awning wall" value={house.awningWall} onChange={event=>{
            const awningWall=Number(event.target.value)
            setHouse({...house,awningWall})
            setSelectedWall(awningWall)
            setPlacingCorner(false)
          }}>
            {house.corners.map((_,i)=><option key={i} value={i}>Wall {i+1}</option>)}
          </select></label>}
          <label>Extension · <strong>{s.extension}%</strong><input type="range" min={0} max={100} value={s.extension} onChange={e=>setS({...s,extension:e.currentTarget.valueAsNumber})}/></label>
          <div className="fields">{field('width','Width (m)',.1,30)}{field('projection','Max fabric length (m)',.1,15)}{field('mount','Mount height (m)',.1,15)}{field('awningX','Offset from wall centre (m)',-75,75,'any')}{field('tilt','Downward tilt (°)',0,60,1)}</div>
          {effectiveExtension<s.extension-1e-6&&<small>Ground clearance limits extension to {+effectiveExtension.toFixed(1)}%.</small>}</div>
        </details>
        <details><summary>Wall, patio and interior</summary><div className="fields">
          {field('bearing',house?'Plan down direction (° true)':'Wall faces (° true)',0,360)}{!house?.ground?.around&&field('span',house?'Patio width (m)':'Wall width (m)',1,30)}{field('height','Wall height (m)',.5,15)}{!house?.ground?.around&&field('patio','Patio depth (m)',.5,30)}{!house&&field('interior','Interior depth (m)',.5,30)}
          </div><small>Bearings run clockwise from true north.</small></details>
        <details><summary>Outdoor ground</summary>
          <div className="stack">
            {house?<><label>Ground layout<select aria-label="Ground layout" value={ground?.around?'around':'patio'}
              onChange={event=>{
                const around=event.target.value==='around'
                const margins=ground??{left:s.patio,right:s.patio,top:s.patio,bottom:s.patio}
                setHouse({...house,ground:{...margins,around}})
              }}>
              <option value="patio">Front patio</option>
              <option value="around">Around the house</option>
            </select></label>
            {ground?.around&&<>
              <small>Distances extend from the house’s outermost walls in the 2D plan.</small>
              <div className="fields">{groundFields.map(([key,label])=><NumberField key={key} label={label}
                min={0} max={maxGroundMargin} value={ground[key]} onChange={value=>setHouse({...house,ground:{...ground,[key]:value}})}/>)}</div>
            </>}</>:<small>Create a house outline to configure ground on other sides of the house.</small>}
          </div>
        </details>
        <details><summary>Exterior walls, glazing and eaves</summary>
          {house?<HouseEditor house={house} height={s.height} wall={selectedWall} awningOffset={s.awningX}
            onWall={wall=>{setSelectedWall(wall);setPlacingCorner(false);setHouseMessage('')}}
            onChange={(updated,offset)=>{
              setHouse(updated);setHouseMessage('')
              if(offset!==undefined)setS(old=>({...old,awningX:offset}))
            }}
            placing={placingCorner} onPlace={()=>{setPlacingCorner(!placingCorner);setView('plan');setFloorTool(null);setPoints([]);setHouseMessage('')}}/>
            :<div className="stack"><small>Create a closed outline from the current wall and interior floor, then edit its corners and add glazing or eaves to any wall.</small>
            <button onClick={()=>{setHouse(seedHouse(s));setSelectedWall(0);setViewMode('plan')}}>Create house outline</button></div>}
          {houseMessage&&<small role="alert" className="error">{houseMessage}</small>}
        </details>
        {!house&&<details><summary>Window or sliding door</summary><div className="fields">
          {field('glassWidth','Opening width (m)',0,30)}{field('glassHeight','Opening height (m)',0,15)}{field('sill','Sill height (m)',0,15)}{field('glassX','Along wall (m)',-15,15)}
          </div></details>}
        <details><summary>Floorplan image</summary><div className="stack">
          <label>Choose an image<input type="file" accept="image/*" onChange={e=>{upload(e.currentTarget.files?.[0]);e.currentTarget.value=''}}/></label>
          <small>The image stays in this browser tab and can span both floors.</small>
          {img&&<><small>{img.name}</small><div className="fields">
            {[['x','Along wall (m)',-100,100],['z','Toward patio (m)',-100,100],['angle','Rotation (°)',-360,360],['width','Image width (m)',.05,500]].map(([key,label,min,max])=><NumberField key={key} label={label} min={min} max={max} step="any" value={Number(img[key].toFixed(3))} onChange={value=>setImage({...img,[key]:value})}/>)}
            </div><div className="lookup">
              <button onClick={()=>toggleFloorTool('scale')}>{calibrating?'Cancel scale calibration':'Calibrate scale'}</button>
              <button onClick={()=>toggleFloorTool('north')}>{settingNorth?'Cancel north setup':'Set north from image'}</button>
              <button onClick={()=>{++uploadRequest.current;setImage(null);setFloorTool(null);setPoints([]);setError('');setNorthMessage('')}}>Remove</button>
            </div>
            {settingNorth&&<small role="status">{points.length?'Click the tip of the solar north arrow.':'Click the base of the solar north arrow on your aligned floorplan.'}</small>}
            {northMessage&&<small role="status">{northMessage}</small>}
            {calibrating&&<><small role="status">{points.length===2?'Enter the real distance between the points.':'Select two points a known distance apart on the plan.'}</small><NumberField label="Real distance (m)" value={distance} min={.01} max={500} step="any" onChange={setDistance}/><button disabled={points.length!==2} onClick={calibrate}>Apply scale</button></>}
          </>}
          {error&&<small className="error" role="alert">{error}</small>}
        </div></details>
      </aside>
      <section className="stage" aria-label="Shadow views">
        <div className="toolbar">
          <button aria-pressed={view==='plan'} onClick={()=>setViewMode('plan')}>2D plan</button>
          <button aria-pressed={view==='orbit'} onClick={()=>setViewMode('orbit')}>3D view</button>
          {view==='orbit'&&<>
            <button onClick={()=>scene.current?.home(true)}>View from inside</button>
            <button onClick={()=>scene.current?.home()}>Reset camera</button>
          </>}
          <output aria-live="off">{altitude>0?'Sun '+azimuth.toFixed(0)+'° bearing · '+altitude.toFixed(0)+'° elevation':'Sun below horizon'}</output>
        </div>
        <div ref={host} className={'viewport'+(floorTool||placingCorner?' calibrating':'')} onClick={pick}>
          <div className="viewhint">{rendererError || (placingCorner?'Click the new corner position':settingNorth?(points.length?'Click the north arrow tip':'Click the north arrow base'):view==='plan'?(house?'Gold highlights the selected wall':'Patio below wall · interior above'):'Drag to orbit · scroll to zoom')}</div>
          <div ref={northIndicator} className="north-indicator" role="img" aria-label="True north" title="True north" hidden={!!rendererError}>
            <span aria-hidden="true">N</span><i aria-hidden="true"/>
          </div>
          {view==='plan'&&scale.width>0&&<div className="scale" style={{width:scale.width}}>{+scale.value.toPrecision(3)} m</div>}
          {wallEndpoints.map(([left,top],i)=>{
            const other=wallEndpoints[1-i]
            const close=Math.hypot(other[0]-left,other[1]-top)<110
            const below=close&&i===1
            return <div className={'wall-endpoint'+(below?' below':'')} key={i} style={{left,top}}>
              <span>{i===0?'Start':'End'}</span>
            </div>
          })}
          {floorTool&&dots.map(([left,top],i)=><span className="marker" key={i} style={{left,top}}/>)}
        </div>
        <div className="interior-summary">
          <p className="interior-light" role="status">{interiorLight}</p>
          <output className="interior-coverage" aria-live="off"><strong>{formatCoverage(coverage)}</strong> of interior floor in direct sun</output>
        </div>
        <div className="legend">
          {[[colors.sun,'Direct sun'],[colors.shade,'Shade'],[colors.room,'Indoor sun'],[colors.canopy,'Awning fabric'],[colors.frame,'Awning frame'],...(houseModel?.eaves.length?[[colors.eave,'Eave']]:[]),['#4de2ee','Clear glazing']].map(([color,label])=><span key={label}><i className="key" style={{background:color}}/>{label}</span>)}
          <small>Grid spacing 1 m</small>
        </div>
      </section>
    </div>
  </main>
}
createRoot(document.getElementById('root')!).render(<App/>)
