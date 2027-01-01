import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { keepInView, outlines, sidewaysScroll, widestZoom, type Countries } from './geo'

test('outlines leave out the cut at the date line and nothing else', () => {
  const world = JSON.parse(readFileSync('public/geo/countries.geojson', 'utf8')) as Countries
  const lines = outlines(world)
  expect(lines.features).toHaveLength(world.features.length)
  let edges = 0
  for (const f of lines.features)
    for (const line of f.geometry.coordinates)
      for (let i = 1; i < line.length; i++) {
        edges++
        expect(Math.abs(line[i]![0]!) > 179.99 && Math.abs(line[i - 1]![0]!) > 179.99).toBe(false)
      }
  let all = 0
  let cut = 0
  for (const f of world.features) {
    const rings = (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates).flat()
    for (const r of rings)
      for (let i = 1; i < r.length; i++) {
        all++
        if (Math.abs(r[i]![0]!) > 179.99 && Math.abs(r[i - 1]![0]!) > 179.99) cut++
      }
  }
  expect(cut).toBeGreaterThan(0)
  expect(edges).toBe(all - cut)
})

test('sideways scrolling is told apart from zooming', () => {
  const wheel = (deltaX: number, deltaY: number, more = {}) => sidewaysScroll({ deltaX, deltaY, deltaMode: 0, shiftKey: false, ctrlKey: false, ...more })
  expect(wheel(0, 100)).toBe(0)
  expect(wheel(5, 100)).toBe(0)
  expect(wheel(-80, 10)).toBe(-80)
  expect(wheel(0, 100, { shiftKey: true })).toBe(100)
  expect(wheel(3, 0, { deltaMode: 1 })).toBe(60)
  expect(wheel(50, 0, { ctrlKey: true })).toBe(0)
})

test('the widest view fills the map without showing the world twice or the poles', () => {
  for (const [w, h] of [[1918, 1007], [783, 522], [390, 600], [3440, 1300]] as const) {
    const zoom = widestZoom(w, h)
    expect(512 * 2 ** zoom).toBeGreaterThanOrEqual(w - 0.001)
    expect(keepInView(-85, zoom, h)).toBeGreaterThan(-57)
    expect(keepInView(85, zoom, h)).toBeLessThan(80)
  }
  expect(keepInView(20, 5, 600)).toBe(20)
})
