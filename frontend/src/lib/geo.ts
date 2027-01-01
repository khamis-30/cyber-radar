import type { Feature, FeatureCollection, MultiLineString, MultiPolygon, Polygon, Position } from 'geojson'

export type Countries = FeatureCollection<Polygon | MultiPolygon, { code: string | null; name: string }>

const atDateLine = (p: Position) => Math.abs(p[0]!) > 179.99

/**
 * Country outlines without the edges along the 180 degree line. Shapes are cut there for the flat
 * map, and drawing the cut would put a line through Russia and Fiji where the world repeats.
 */
export function outlines(countries: Countries): FeatureCollection<MultiLineString, { code: string | null }> {
  return {
    type: 'FeatureCollection',
    features: countries.features.map((f): Feature<MultiLineString, { code: string | null }> => {
      const polygons = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates
      const lines: Position[][] = []
      for (const ring of polygons.flat()) {
        let line: Position[] = []
        ring.forEach((p, i) => {
          const before = ring[i - 1]
          if (before && atDateLine(before) && atDateLine(p)) {
            if (line.length > 1) lines.push(line)
            line = []
          }
          line.push(p)
        })
        if (line.length > 1) lines.push(line)
      }
      return { type: 'Feature', properties: { code: f.properties.code }, geometry: { type: 'MultiLineString', coordinates: lines } }
    }),
  }
}

/** Pixels a wheel or trackpad event asks the map to move sideways. Zero means it is not a sideways scroll. */
export function sidewaysScroll(e: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'shiftKey' | 'ctrlKey'>): number {
  if (e.ctrlKey) return 0 // pinching on a trackpad
  const unit = e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? 400 : 1
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return e.deltaX * unit
  return e.shiftKey ? e.deltaY * unit : 0
}
