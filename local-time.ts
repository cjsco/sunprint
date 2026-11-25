import tzLookup from '@photostructure/tz-lookup'
import {DateTime,IANAZone} from 'luxon'

export function siteTimeZone(lat:number,lon:number) {
  const zone=tzLookup(lat,lon)
  return IANAZone.isValidZone(zone)?zone:'UTC'
}

export function localTimeOptions(date:string,clock:string,zone:string) {
  return DateTime.fromISO(date+'T'+clock,{zone}).getPossibleOffsets()
    .sort((a,b)=>a.toMillis()-b.toMillis())
}
