import React,{useState} from 'react'
import {openingError,outlineError,wallLength,type House,type Opening} from './house'
import type {Point} from './geometry'

type Props={house:House,height:number,wall:number,onWall:(n:number)=>void,onChange:(house:House)=>void,onPlace:()=>void,placing:boolean}
export function HouseEditor({house,height,wall,onWall,onChange,onPlace,placing}:Props) {
  const [error,setError]=useState('')
  const [editing,setEditing]=useState<number|null>(null)
  const {corners,openings}=house
  const corner=corners[wall], next=(wall+1)%corners.length
  const length=wallLength(corners,wall)
  const selected=editing===null?null:openings[editing]
  const wallOpenings=openings.map((opening,i)=>({opening,i})).filter(({opening})=>opening.wall===wall)
  const apply=(updated:House)=>{
    const problem=outlineError(updated.corners)||openingError(updated,height)
    setError(problem)
    if(problem)return false
    onChange(updated)
    return true
  }
  function move(e:React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data=new FormData(e.currentTarget)
    apply({...house,corners:corners.map((p,i)=>i===wall?[Number(data.get('x')),Number(data.get('z'))]:p)})
  }
  function split() {
    if(wallOpenings.length){setError('Move or remove the openings on this wall before splitting it.');return}
    const middle:Point=[(corner[0]+corners[next][0])/2,(corner[1]+corners[next][1])/2]
    if(apply({corners:[...corners.slice(0,wall+1),middle,...corners.slice(wall+1)],
      openings:openings.map(o=>o.wall>wall?{...o,wall:o.wall+1}:o)})) {
      setEditing(null)
      onWall(wall+1)
    }
  }
  function removeCorner() {
    const previous=(wall+corners.length-1)%corners.length
    if(openings.some(o=>o.wall===wall||o.wall===previous)){
      setError('Remove the openings on the two adjoining walls before removing this corner.')
      return
    }
    if(apply({corners:corners.filter((_,i)=>i!==wall),openings:openings.map(o=>o.wall>wall?{...o,wall:o.wall-1}:o)})){
      setEditing(null)
      onWall(Math.min(wall,corners.length-2))
    }
  }
  function saveOpening(e:React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data=new FormData(e.currentTarget)
    const value=(key:string)=>Number(data.get(key))
    const opening:Opening={wall,center:value('center'),width:value('width'),height:value('height'),sill:value('sill')}
    const updated=editing===null?[...openings,opening]:openings.map((o,i)=>i===editing?opening:o)
    if(apply({...house,openings:updated}))setEditing(null)
  }

  return <div className="stack house-editor">
    <label>Wall<select value={wall} onChange={e=>{onWall(Number(e.target.value));setEditing(null);setError('')}}>
      {corners.map((_,i)=><option key={i} value={i}>Wall {i+1}{i===0?' (awning)':''}</option>)}
    </select></label>
    <small>{+length.toFixed(2)} m long. Opening centres are measured along the wall from the Start marker.</small>
    <form className="stack" key={corner.join(',')} onSubmit={move}>
      <div className="fields">
        <label>Start corner X (m)<input name="x" type="number" step="any" min="-50" max="50" required defaultValue={corner[0]}/></label>
        <label>Start corner Z (m)<input name="z" type="number" step="any" min="-50" max="50" required defaultValue={corner[1]}/></label>
      </div>
      <button>Move corner</button>
    </form>
    <div className="lookup">
      <button aria-pressed={placing} onClick={onPlace}>{placing?'Cancel placement':'Place start corner in plan'}</button>
      <button disabled={corners.length>=24} onClick={split}>Split wall</button>
      <button disabled={corners.length<=3||wall===0} onClick={removeCorner}>Remove corner</button>
    </div>
    <div className="stack">
      {wallOpenings.map(({opening,i},number)=><div className="lookup" key={i}>
        <button aria-pressed={editing===i} onClick={()=>{setEditing(i);setError('')}}>Opening {number+1} · {+opening.width.toFixed(2)} m</button>
        <button aria-label={'Remove opening '+(number+1)} onClick={()=>{apply({...house,openings:openings.filter((_,j)=>i!==j)});setEditing(null)}}>Remove</button>
      </div>)}
      <form className="stack" key={[wall,editing,openings.length].join(':')} onSubmit={saveOpening}>
        <div className="fields">
          <label>Centre from Start (m)<input name="center" type="number" step="any" min="0" required defaultValue={selected?.center??+(length/2).toFixed(2)}/></label>
          <label>Opening width (m)<input name="width" type="number" step="any" min=".05" required defaultValue={selected?.width??Math.min(1,+length.toFixed(2))}/></label>
          <label>Opening height (m)<input name="height" type="number" step="any" min=".05" required defaultValue={selected?.height??Math.min(1.2,height)}/></label>
          <label>Sill height (m)<input name="sill" type="number" step="any" min="0" required defaultValue={selected?.sill??Math.max(0,Math.min(.9,height-1.2))}/></label>
        </div>
        <button disabled={editing===null&&openings.length>=40}>{editing===null?'Add opening':'Update opening'}</button>
        {editing!==null&&<button type="button" onClick={()=>{setEditing(null);setError('')}}>Cancel edit</button>}
      </form>
    </div>
    {error&&<small role="alert" className="error">{error}</small>}
  </div>
}
