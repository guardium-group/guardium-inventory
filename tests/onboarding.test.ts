import {expect,test} from 'vitest'
import {firstSignInState,temporaryCredentials,newPassword,staffSessionAllowed} from '../src/onboarding'
import {signedInWithPassword} from '../src/password-state'
test('temporary credentials are unique and expire before staff access',()=>{
 const now=Date.parse('2026-12-01T12:00:00Z')
 const a=temporaryCredentials(now),b=temporaryCredentials(now)
 expect(a.password).not.toBe(b.password)
 expect(a.password.length).toBeGreaterThanOrEqual(24)
 expect(firstSignInState(a.metadata,now)).toBe('password')
 expect(firstSignInState(a.metadata,now+86400000)).toBe('expired')
 expect(firstSignInState({},now)).toBe('ready')
 expect(staffSessionAllowed(a.metadata)).toBe(false)
 expect(staffSessionAllowed({})).toBe(true)// email and password only: no authenticator step
})
test('only a session started by typing a password counts as signed in',()=>{
 expect(signedInWithPassword([{method:'password',timestamp:1}])).toBe(true)
 expect(signedInWithPassword(['password'])).toBe(true)
 expect(signedInWithPassword([{method:'otp',timestamp:1}])).toBe(false)// reset link
 expect(signedInWithPassword(['recovery'])).toBe(false)
 expect(signedInWithPassword([])).toBe(false)
 expect(signedInWithPassword(undefined)).toBe(false)
})
test('the replacement must differ and fit the password byte limit',()=>{
 expect(newPassword.safeParse({current:'G9!temporary-credential',password:'G9!temporary-credential'}).success).toBe(false)
 expect(newPassword.safeParse({current:'G9!temporary-credential',password:'é'.repeat(40)}).success).toBe(false)
 expect(newPassword.safeParse({current:'G9!temporary-credential',password:'Chosen-long-password-1'}).success).toBe(true)
})
