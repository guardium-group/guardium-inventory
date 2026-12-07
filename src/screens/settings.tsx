import {useState} from 'react'
import {useWorkspace} from '../app/workspace-data'
import {can} from '../app/nav'
import {NotificationSettings} from '../notifications'
import {PageHeader,SectionTabs} from '../components/ui/kit'
import {Accounts,IssueTerms} from '../workspace'

type Tab='notifications'|'accounts'|'terms'
export function Settings(){
 const {staff,api,rows,save}=useWorkspace()
 const tabs:{value:Tab;label:string;hint:string}[]=[{value:'notifications',label:'Notifications',hint:'This device'}]
 if(staff.superadmin)tabs.push({value:'accounts',label:'Staff accounts',hint:'Superadmin'})
 if(can(staff,'admin'))tabs.push({value:'terms',label:'Issue terms',hint:'Admin'})
 const [tab,setTab]=useState<Tab>('notifications')
 const props={staff,api,rows,save}
 return <>
  <PageHeader title="Settings" description="Your device preferences and, with permission, staff access and issue terms."/>
  {tabs.length>1&&<SectionTabs label="Settings sections" value={tab} onChange={setTab} tabs={tabs}/>}
  {tab==='notifications'&&<NotificationSettings api={api}/>}
  {tab==='accounts'&&staff.superadmin&&<Accounts {...props}/>}
  {tab==='terms'&&can(staff,'admin')&&<IssueTerms {...props}/>}
 </>
}
