export function csvCell(value:unknown){
 const text=typeof value==='string'?value:value==null?'':JSON.stringify(value)
 return '"'+(/^[\s]*[=+\-@]|^[\t\r\n]/.test(text)?"'":"")+text.replaceAll('"','""')+'"'
}
export function toCsv(rows:{id:string;kind:string;created_at:string;data:unknown}[]){
 return ['id,kind,recorded_at,data',...rows.map(r=>[r.id,r.kind,r.created_at,r.data].map(csvCell).join(','))].join('\r\n')
}