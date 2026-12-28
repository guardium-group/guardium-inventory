import type {Staff} from '../api'
import type {IconName} from '../components/icons'

export const can=(staff:Staff,...permissions:string[])=>staff.superadmin||permissions.some(p=>staff.permissions.includes(p))
/** Same rule the server applies to GET /api/staff/stock. */
export const canSeeStock=(staff:Staff)=>can(staff,'inventory','issue','purchasing','sites')
/** Same rule the server applies to GET /api/staff/movements. */
export const canSeeMovements=(staff:Staff)=>can(staff,'inventory','issue')

export type Section={id:string;label:string;icon:IconName;group:'Work'|'Stock'|'Field'|'Admin';visible:(s:Staff)=>boolean;menu?:boolean}
// Built from the signed-in staff permissions only (never from loaded data), so offline reloads keep the nav.
export const sections:Section[]=[
 {id:'overview',label:'Overview',icon:'grid',group:'Work',visible:()=>true},
 {id:'requests',label:'Requests',icon:'inbox',group:'Work',visible:s=>can(s,'approve','issue')},
 {id:'people',label:'Employees',icon:'users',group:'Work',visible:s=>can(s,'people','issue','approve')},
 {id:'catalogue',label:'Catalogue',icon:'package',group:'Stock',visible:canSeeStock},
 {id:'scan',label:'Scan',icon:'scan',group:'Stock',visible:canSeeStock,menu:false},
 {id:'movements',label:'Movements',icon:'swap',group:'Stock',visible:s=>can(s,'inventory','issue','purchasing')},
 {id:'purchasing',label:'Purchasing',icon:'truck',group:'Stock',visible:s=>can(s,'purchasing')},
 {id:'sites',label:'Sites',icon:'pin',group:'Field',visible:s=>can(s,'sites','check')},
 {id:'reports',label:'Reports',icon:'file',group:'Admin',visible:s=>can(s,'import','export','retention')},
 {id:'activity',label:'Activity',icon:'clock',group:'Admin',visible:s=>can(s,'admin')},
 {id:'settings',label:'Settings',icon:'cog',group:'Admin',visible:()=>true},
]
export const visibleSections=(staff:Staff)=>sections.filter(s=>s.visible(staff))
export function roleLabel(staff:Staff){
 if(staff.superadmin)return 'Superadmin'
 const p=staff.permissions
 if(p.includes('admin'))return 'Administrator'
 if(p.includes('inventory')||p.includes('issue'))return 'Inventory staff'
 if(p.includes('approve'))return 'Manager'
 if(p.includes('check'))return 'Field supervisor'
 return 'Staff'
}
/** Where "Open record" goes for an activity entry's record kind, or null when there is nowhere the staff member may open it. */
export function openTarget(kind:string|null,id:string,staff:Staff):{section:string;params:Record<string,string>}|null{
 const target:Record<string,{section:string;params:Record<string,string>}>={item:{section:'catalogue',params:{id}},location:{section:'scan',params:{code:id}},asset:{section:'scan',params:{code:id}},request:{section:'requests',params:{id}},order:{section:'purchasing',params:{}},employee:{section:'people',params:{id}}}
 const t=kind?target[kind]:undefined
 if(kind==='asset'&&!can(staff,'inventory'))return null
 return t&&sections.find(s=>s.id===t.section)!.visible(staff)?t:null
}
