import {describe,expect,test} from 'vitest'
import {isLocationCode,normaliseCode} from '../src/lib/scan/codes'
import {createRepeatFilter} from '../src/lib/scan/repeat'

describe('normaliseCode',()=>{
 test('retail reads become GTIN-13',()=>{
  expect(normaliseCode('036000291452','upc_a')).toBe('0036000291452')
  expect(normaliseCode('0036000291452','ean_13')).toBe('0036000291452')
  expect(normaliseCode('01234565','upc_e')).toBe('0012345000065')
  expect(normaliseCode('4006381333931','ean_13')).toBe('4006381333931')
 })
 test('a decoded retail code with a bad check digit is refused',()=>{
  expect(normaliseCode('036000291453','upc_a')).toBeNull()
  expect(normaliseCode('12345','ean_13')).toBeNull()
 })
 test('typed codes: bad check digit kept, valid 12 digits become GTIN-13',()=>{
  expect(normaliseCode('036000291453')).toBe('036000291453')
  expect(normaliseCode('036000291452')).toBe('0036000291452')
  expect(normaliseCode('036000291452','code_128')).toBe('0036000291452')
 })
 test('EAN-8 stays 8 digits',()=>{
  expect(normaliseCode('96385074','ean_8')).toBe('96385074')
  expect(normaliseCode('96385074')).toBe('96385074')
 })
 test('trims, drops control characters, uppercases',()=>{
  expect(normaliseCode('a-03 ')).toBe('A-03')
  expect(normaliseCode('A\u0000-03\n')).toBe('A-03')
  expect(normaliseCode('  ')).toBeNull()
 })
})
describe('isLocationCode',()=>{
 test('1-20 of A-Z, 0-9 and dash',()=>{
  expect(isLocationCode('A-03')).toBe(true)
  expect(isLocationCode('A_03')).toBe(false)
  expect(isLocationCode('')).toBe(false)
  expect(isLocationCode('A'.repeat(21))).toBe(false)
 })
})
describe('repeat filter',()=>{
 test('a code in view counts once',()=>{
  let t=0;const f=createRepeatFilter({now:()=>t});let n=0
  for(t=0;t<=2000;t+=100)if(f.accept('X'))n++
  expect(n).toBe(1)
 })
 test('counts again after 1100 ms unseen',()=>{
  let t=0;const f=createRepeatFilter({now:()=>t})
  expect(f.accept('X')).toBe(true);t=1100
  expect(f.accept('X')).toBe(true)
 })
 test('a different code counts at once',()=>{
  let t=0;const f=createRepeatFilter({now:()=>t})
  expect(f.accept('X')).toBe(true);t=100
  expect(f.accept('Y')).toBe(true)
  expect(f.accept('X')).toBe(false)
 })
})
