// Emailed sign-in codes: generation, hashing and comparison. Pure functions, used by the Worker and unit tests.
export const codeLifetimeMs=10*60*1000
export const codeMaxAttempts=5
export const codeResendSeconds=60
export const codeSendsPerHour=5

/** A uniformly random 6-digit code (rejection sampling, so no modulo bias). */
export function newSignInCode(random:()=>number=()=>crypto.getRandomValues(new Uint32Array(1))[0]){
 const limit=Math.floor(0x100000000/1000000)*1000000
 for(;;){
  const value=random()
  if(value<limit)return String(value%1000000).padStart(6,'0')
 }
}

export function newSalt(){
 const bytes=crypto.getRandomValues(new Uint8Array(16))
 return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')
}

/** SHA-256 over salt, session and code, so a stored hash only matches this session's code. */
export async function hashSignInCode(code:string,salt:string,sessionId:string){
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(salt+':'+sessionId+':'+code))
 return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
}

/** Compares two equal-format strings without exiting early on the first difference. */
export function sameDigest(a:string,b:string){
 if(a.length!==b.length)return false
 let diff=0
 for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i)
 return diff===0
}

/** "parth@guardiumgroup.com" → "p••••@guardiumgroup.com" */
export function maskEmail(email:string){
 const at=email.lastIndexOf('@')
 if(at<1)return '••••'
 return email[0]+'••••'+email.slice(at)
}
