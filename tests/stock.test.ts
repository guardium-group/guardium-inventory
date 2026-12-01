import { expect, test } from 'vitest'
import { stockDelta } from '../src/domain'

test('receipts, issues and returns affect distinct stock buckets', () => {
  expect(stockDelta('receive', 3)).toEqual([3, 0])
  expect(stockDelta('issue', 3)).toEqual([-3, 0])
  expect(stockDelta('return', 2)).toEqual([0, 2])
  expect(stockDelta('clear', 2)).toEqual([2, -2])
  expect(stockDelta('discard', 1)).toEqual([0, -1])
})

test('rejects fractional or nonpositive counts', () => {
  for (const value of [0, -1, 1.5, NaN]) expect(() => stockDelta('receive', value)).toThrow()
})
