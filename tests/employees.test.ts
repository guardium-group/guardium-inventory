import {describe,expect,test} from 'vitest'
import {formatDay,positionLabel,positions} from '../src/lib/employees'

describe('employee fields',()=>{
 test('three job positions, stored lower-case',()=>{
  expect(positions.map(([value])=>value)).toEqual(['mobile','static','dispatcher'])
  expect(positionLabel('static')).toBe('Static')
  expect(positionLabel('dispatcher')).toBe('Dispatcher')
  expect(positionLabel(undefined)).toBe('')
  expect(positionLabel('manager')).toBe('')
 })
 test('a start date shows its year',()=>{
  // Some ICU versions write "Dec. 1, 2026" for en-CA.
  expect(formatDay('2026-12-01')).toMatch(/^Dec\.? 1, 2026$/)
 })
})
