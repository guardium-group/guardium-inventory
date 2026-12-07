import {expect,test} from 'vitest'
import {authErrorMessage,checkNewPassword,normalizeEmail,normalizeOtp} from '../src/lib/auth-input'
import {hashSignInCode,maskEmail,newSignInCode,sameDigest} from '../src/sign-in-code'

test('emails are trimmed, lower-cased and bounded',()=>{
 expect(normalizeEmail('  Parth@GuardiumGroup.com ')).toEqual({email:'parth@guardiumgroup.com'})
 expect(normalizeEmail('')).toEqual({error:'Enter your work email.'})
 expect(normalizeEmail('not-an-email')).toEqual({error:'Enter a valid work email.'})
 expect(normalizeEmail('a b@example.com')).toEqual({error:'Enter a valid work email.'})
 expect(normalizeEmail('a'.repeat(250)+'@example.com')).toEqual({error:'Enter a valid work email.'})
})

test('new passwords need 12 characters, at most 72 bytes, and a matching confirmation',()=>{
 expect(checkNewPassword('short-pass1','short-pass1')).toBe('Use at least 12 characters.')
 expect(checkNewPassword('é'.repeat(40),'é'.repeat(40))).toBe('That password is too long. Use a shorter one.')// 40 characters, 80 bytes
 expect(checkNewPassword('Chosen-long-password-1','Chosen-long-password-2')).toBe('The new passwords do not match.')
 expect(checkNewPassword('  spaces kept as typed  ','  spaces kept as typed  ')).toBeNull()
})

test('sign-in codes keep digits only',()=>{
 expect(normalizeOtp('123 456')).toBe('123456')
 expect(normalizeOtp('123-4567')).toBe('123456')
 expect(normalizeOtp('abc')).toBe('')
})

test('auth errors become fixed wording that does not reveal whether an account exists',()=>{
 expect(authErrorMessage({code:'invalid_credentials',message:'Invalid login credentials'})).toBe('Email or password is incorrect.')
 expect(authErrorMessage({status:429,message:'Request rate limit reached'})).toBe('Too many attempts. Wait a few minutes and try again.')
 expect(authErrorMessage(new TypeError('Failed to fetch'))).toBe('Can’t reach the server. Check your connection and try again.')
 expect(authErrorMessage({code:'same_password'})).toBe('Choose a password that’s different from your current one.')
 expect(authErrorMessage({message:'<img src=x onerror=alert(1)> user not found'})).toBe('Something went wrong. Try again, or contact your administrator.')
})

test('sign-in codes are uniform 6-digit strings, hashed per session and compared fully',async()=>{
 const values=[0xffffffff,4294000000,42]// the first two fall in the biased tail and are redrawn
 expect(newSignInCode(()=>values.shift()!)).toBe('000042')
 for(let i=0;i<50;i++)expect(newSignInCode()).toMatch(/^\d{6}$/)
 const a=await hashSignInCode('123456','salt','session-a')
 expect(a).toMatch(/^[0-9a-f]{64}$/)
 expect(await hashSignInCode('123456','salt','session-b')).not.toBe(a)
 expect(sameDigest(a,await hashSignInCode('123456','salt','session-a'))).toBe(true)
 expect(sameDigest(a,a.slice(0,-1)+(a.endsWith('0')?'1':'0'))).toBe(false)
 expect(maskEmail('parth@guardiumgroup.com')).toBe('p••••@guardiumgroup.com')
})
