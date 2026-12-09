import {expect,test} from 'vitest'
import {authErrorMessage,checkNewPassword,normalizeEmail,normalizeOtp} from '../src/lib/auth-input'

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

