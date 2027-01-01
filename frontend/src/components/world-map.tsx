import 'maplibre-gl/dist/maplibre-gl.css'
import { GeoJSONSource, LngLat, Map as MapLibre, NavigationControl, setWorkerUrl, type ExpressionSpecification, type PointLike } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import type { Feature } from 'geojson'
import { useEffect, useRef, useState } from 'react'
import { keepInView, outlines, sidewaysScroll, widestZoom, type Countries } from '@/lib/geo'
import { number } from '@/lib/format'
import { drawMark, GROUPS, groupOf, noCounts, readMark, total, type Counts } from '@/lib/marks'
import type { IntelEvent } from '@/lib/types'
import { cn } from '@/lib/utils'

setWorkerUrl(workerUrl)

/** Quiet on purpose, so that the marks stand out from the countries. */
export const RAMP = ['#151f31', '#1b3152', '#234873', '#2c6196', '#3b7db8']

export interface Selection { country: string; ids: string[] }
interface Props {
  events: IntelEvent[]
  points: Record<string, [number, number]>
  shading: Map<string, number>
  selected: string | null
  onSelect: (s: Selection) => void
  className?: string
}

interface Tip { x: number; y: number; title: string; counts: Counts | null; note?: string }

const EMPTY = { type: 'FeatureCollection' as const, features: [] }

export function steps(shading: Map<string, number>): number[] {
  const max = Math.max(0, ...shading.values())
  return [...new Set([1, max ** 0.33, max ** 0.66, max].map((v) => Math.max(1, Math.round(v))))]
}

export function WorldMap({ events, points, shading, selected, onSelect, className }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<MapLibre | null>(null)
  const [tip, setTip] = useState<Tip | null>(null)
  const [failed, setFailed] = useState('')
  const select = useRef(onSelect)
  select.current = onSelect

  const perCountry = useRef(new Map<string, { name: string; counts: Counts }>())

  useEffect(() => {
    let m: MapLibre
    const el = box.current!
    let widest = widestZoom(el.clientWidth, el.clientHeight)
    try {
      m = new MapLibre({
        container: el,
        center: [12, 22], zoom: widest, minZoom: widest, maxZoom: 6, attributionControl: false, renderWorldCopies: true,
        transformConstrain: (at, zoom) => {
          const z = Math.min(6, Math.max(widestZoom(el.clientWidth, el.clientHeight), zoom))
          return { center: new LngLat(at.lng, keepInView(at.lat, z, el.clientHeight)), zoom: z }
        },
        style: {
          version: 8,
          sources: {
            countries: { type: 'geojson', data: EMPTY, maxzoom: 8 },
            outlines: { type: 'geojson', data: EMPTY, maxzoom: 8 },
            events: { type: 'geojson', data: EMPTY, cluster: true, clusterRadius: 38, clusterMaxZoom: 12, maxzoom: 14, clusterProperties: Object.fromEntries(GROUPS.map((g) => [g.id, ['+', ['get', g.id]]])) },
          },
          layers: [
            { id: 'sea', type: 'background', paint: { 'background-color': '#080d17' } },
            { id: 'coast', type: 'line', source: 'outlines', paint: { 'line-color': '#2b5d94', 'line-width': 7, 'line-blur': 7, 'line-opacity': 0.55 } },
            { id: 'land', type: 'fill', source: 'countries', paint: { 'fill-color': RAMP[0]! } },
            { id: 'borders', type: 'line', source: 'outlines', paint: { 'line-color': '#080d17', 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.6, 5, 1.2] } },
            { id: 'hover', type: 'fill', source: 'countries', filter: ['==', 'code', ''], paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.1, 'fill-antialias': false } },
            { id: 'chosen', type: 'line', source: 'outlines', filter: ['==', 'code', ''], paint: { 'line-color': '#e6ebf3', 'line-width': 1.6 } },
            {
              id: 'marks', type: 'symbol', source: 'events',
              layout: {
                'icon-image': ['concat', 'mark', ...GROUPS.flatMap((g) => ['|', ['to-string', ['get', g.id]]])] as unknown as ExpressionSpecification,
                'icon-allow-overlap': true, 'icon-ignore-placement': true,
                'symbol-sort-key': ['+', ...GROUPS.map((g) => ['get', g.id])] as unknown as ExpressionSpecification,
              },
            },
          ],
        },
      })
    } catch {
      setFailed('This browser cannot draw the map because WebGL is off.')
      return
    }
    m.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    m.dragRotate.disable()
    m.touchZoomRotate.disableRotation()
    m.setMissingStyleImageResolver(async (name) => {
      const counts = readMark(name)
      if (!counts) return
      await document.fonts.load('600 12px "IBM Plex Sans"').catch(() => {})
      if (!m.hasImage(name)) m.addImage(name, drawMark(counts, 2), { pixelRatio: 2 })
    })
    // Entering or leaving full screen keeps the whole world in view if it was before.
    m.on('resize', () => {
      const whole = m.getZoom() - widest < 0.05
      widest = widestZoom(el.clientWidth, el.clientHeight)
      m.setMinZoom(widest)
      if (whole) m.jumpTo({ zoom: widest })
    })
    const stop = new AbortController()
    const world = fetch('/geo/countries.geojson', { signal: stop.signal }).then((r) => {
      if (!r.ok) throw new Error('no map data')
      return r.json() as Promise<Countries>
    })
    world.catch(() => !stop.signal.aborted && setFailed('The map data could not be loaded. Reload the page to try again.'))
    m.on('load', () => {
      setMap(m)
      void world.then((countries) => {
        if (stop.signal.aborted) return
        // A flat map makes Antarctica look larger than every country, and the view ends north of it.
        countries.features = countries.features.filter((f) => f.properties.code !== 'AQ')
        m.getSource<GeoJSONSource>('countries')!.setData(countries)
        m.getSource<GeoJSONSource>('outlines')!.setData(outlines(countries))
      }, () => {})
    })
    // A wheel turns into zoom. Scrolling sideways, or with Shift, moves around the world instead.
    const onWheel = (e: WheelEvent) => {
      const by = sidewaysScroll(e)
      if (!by) return
      e.preventDefault()
      e.stopPropagation()
      m.panBy([by, 0], { duration: 0 })
    }
    el.addEventListener('wheel', onWheel, { capture: true, passive: false })
    const countryAt = (point: PointLike) => m.queryRenderedFeatures(point, { layers: ['land'] })[0]?.properties as { code?: string; name: string } | undefined
    const leave = () => {
      setTip(null)
      m.setFilter('hover', ['==', 'code', ''])
      m.getCanvas().style.cursor = ''
    }
    m.on('click', (e) => {
      leave()
      const mark = m.queryRenderedFeatures(e.point, { layers: ['marks'] })[0]?.properties
      // Zoom at the click, because the same mark can be visible on several copies of the world.
      if (mark?.cluster) m.easeTo({ around: e.lngLat, zoom: Math.min(6, m.getZoom() + 1.6) })
      else {
        const code = mark?.country ?? countryAt(e.point)?.code
        if (code) select.current({ country: String(code), ids: [] })
      }
    })
    m.on('mousemove', (e) => {
      if (!m.getLayer('marks')) return
      const mark = m.queryRenderedFeatures(e.point, { layers: ['marks'] })[0]?.properties
      const land = mark ? undefined : countryAt(e.point)
      if (!mark && !land) return leave()
      const code = String(mark?.country ?? land?.code ?? '')
      m.setFilter('hover', ['==', 'code', code])
      m.getCanvas().style.cursor = mark || code ? 'pointer' : ''
      const counts = mark ? (Object.fromEntries(GROUPS.map((g) => [g.id, Number(mark[g.id])])) as Counts) : (perCountry.current.get(code)?.counts ?? null)
      setTip({
        x: e.point.x, y: e.point.y, counts,
        title: mark?.cluster ? `${number(Number(mark.point_count))} countries` : String(mark?.name ?? perCountry.current.get(code)?.name ?? land?.name),
        note: mark?.cluster ? 'Click to zoom in' : undefined,
      })
    })
    m.on('mouseout', leave)
    m.on('movestart', leave)
    return () => {
      stop.abort()
      el.removeEventListener('wheel', onWheel, { capture: true })
      setMap(null)
      m.remove()
    }
  }, [])

  useEffect(() => {
    const found = new Map<string, { name: string; counts: Counts }>()
    for (const e of events)
      for (const [code, name] of new Map(e.locations.map((l) => [l.country, l.name]))) {
        if (!found.has(code)) found.set(code, { name, counts: noCounts() })
        found.get(code)!.counts[groupOf(e.category).id]++
      }
    perCountry.current = found
    const features: Feature[] = [...found].flatMap(([code, { name, counts }]) => {
      const at = points[code]
      // No known point for a country means no mark. A made-up position would be worse than none.
      return at ? [{ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: at }, properties: { country: code, name, ...counts } }] : []
    })
    map?.getSource<GeoJSONSource>('events')?.setData({ type: 'FeatureCollection', features })
  }, [map, events, points])

  useEffect(() => {
    if (!map) return
    const stops = steps(shading)
    const rows = [...shading].filter(([, n]) => n > 0).flatMap(([code, n]) => [code, RAMP[Math.max(1, RAMP.length - stops.length + stops.findLastIndex((s) => n >= s))]])
    map.setPaintProperty('land', 'fill-color', rows.length ? (['match', ['get', 'code'], ...rows, RAMP[0]] as unknown as ExpressionSpecification) : RAMP[0]!)
  }, [map, shading])

  useEffect(() => {
    map?.setFilter('chosen', ['==', 'code', selected ?? ''])
  }, [map, selected])

  if (failed) return <p className="p-8 text-center text-muted">{failed} The tables on this page show the same data.</p>
  return (
    // MapLibre adds its own class names to the inner element, so the changing ones stay outside it.
    <div className={cn('relative grid h-[58vh] min-h-80 w-full', className)}>
      <div ref={box} role="application" aria-label="World map of events by country. Drag or scroll sideways to go around the world" />
      {tip && (
        <div className="pointer-events-none absolute z-10 w-max max-w-76 rounded-md border bg-raised/95 px-3 py-2 text-[13px] shadow-lg" style={{ left: tip.x, top: tip.y, transform: `translate(${tip.x > (box.current?.clientWidth ?? 0) / 2 ? 'calc(-100% - 14px)' : '14px'}, ${tip.y > (box.current?.clientHeight ?? 0) / 2 ? 'calc(-100% - 8px)' : '8px'})` }}>
          <p className="font-medium">{tip.title}</p>
          {tip.counts && total(tip.counts) > 0 && GROUPS.filter((g) => tip.counts![g.id] > 0).map((g) => (
            <p key={g.id} className="flex items-center gap-2 text-muted"><span className="size-2 rounded-full" style={{ background: g.color }} />{g.label}<span className="ml-auto pl-3 tabular-nums text-foreground">{number(tip.counts![g.id])}</span></p>
          ))}
          {tip.note && <p className="mt-1 text-muted">{tip.note}</p>}
        </div>
      )}
    </div>
  )
}
