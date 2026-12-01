function open():Promise<IDBDatabase>{return new Promise((resolve,reject)=>{
 const req=indexedDB.open('guardium-checks',1)
 req.onupgradeneeded=()=>req.result.createObjectStore('local')
 req.onsuccess=()=>resolve(req.result)
 req.onerror=()=>reject(req.error)
})}
export async function local<T>(key:string,value?:T):Promise<T|undefined>{
 const db=await open()
 try{return await new Promise<T|undefined>((resolve,reject)=>{
  const tx=db.transaction('local',value===undefined?'readonly':'readwrite')
  const store=tx.objectStore('local')
  const request=value===undefined?store.get(key):store.put(value,key)
  tx.oncomplete=()=>resolve(value===undefined?request.result:value)
  tx.onabort=tx.onerror=()=>reject(tx.error)
 })}finally{db.close()}
}
export async function remove(key:string){
 const db=await open()
 try{await new Promise<void>((resolve,reject)=>{
  const tx=db.transaction('local','readwrite')
  tx.objectStore('local').delete(key)
  tx.oncomplete=()=>resolve()
  tx.onerror=tx.onabort=()=>reject(tx.error)
 })}finally{db.close()}
}