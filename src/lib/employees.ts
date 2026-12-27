// Employee fields shared by the editor, the list and the details.
const zone='America/Edmonton'
/** Job positions, stored lower-case. */
export const positions=[['mobile','Mobile'],['static','Static'],['dispatcher','Dispatcher']] as const
/** "Static" for 'static'; empty for a missing or unknown value. */
export const positionLabel=(v:unknown):string=>positions.find(([value])=>value===v)?.[1]??''
/** A YYYY-MM-DD date with its year, such as "Dec 1, 2026". */
export const formatDay=(date:string)=>new Date(date+'T12:00:00Z').toLocaleDateString('en-CA',{timeZone:zone,day:'numeric',month:'short',year:'numeric'})
