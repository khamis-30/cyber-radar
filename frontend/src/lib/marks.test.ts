import { expect, test } from 'vitest'
import { readMark, shares, total } from './marks'

test('a mark name carries the counts of each group', () => {
  const counts = readMark('mark|3|0|12|1')!
  expect(counts).toEqual({ outage: 3, routing: 0, anomaly: 12, other: 1 })
  expect(total(counts)).toBe(16)
  expect(readMark('something')).toBeNull()
})

test('a rare event type stays visible in the ring', () => {
  const ring = shares({ outage: 1, routing: 0, anomaly: 400, other: 0 })
  expect(ring).toHaveLength(2)
  expect(ring[0]!.turn).toBeGreaterThan(0.05)
  expect(ring.reduce((s, p) => s + p.turn, 0)).toBeCloseTo(1)
})
