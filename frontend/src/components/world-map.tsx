import 'maplibre-gl/dist/maplibre-gl.css'
import { GeoJSONSource, Map as MapLibre, NavigationControl, setWorkerUrl, type ExpressionSpecification } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import type { Feature } from 'geojson'
import { useEffect, useRef, useState } from 'react'
import { outlines, sidewaysScroll, type Countries } from '@/lib/geo'
import type { Category, IntelEvent } from '@/lib/types'
import { cn } from '@/lib/utils'

setWorkerUrl(workerUrl)

/** Colors match the event charts. Three groups can be told apart on a map by everyone, including color-blind readers. Reports stay grey. */
export const GROUPS = [
  { id: 'outage', label: 'Internet outages', color: '#e76624', categories: ['outage'] },
  { id: 'routing', label: 'BGP routing', color: '#00a888', categories: ['bgp_hijack', 'bgp_leak', 'bgp_origin_change'] },
  { id: 'anomaly', label: 'Traffic and statistical anomalies', color: '#338ced', categories: ['traffic_anomaly', 'statistical_anomaly'] },
  { id: 'other', label: 'Threat reports', color: '#98a5ba', categories: ['threat_report', 'advisory', 'exploited_vulnerability'] },
] as const
const groupOf = (c: Category) => GROUPS.find((g) => (g.categories as readonly string[]).includes(c))!
export const RAMP = ['#16233b', '#0e3d7e', '#1757ac', '#2370cd', '#519ced']

export interface Selection { country: string; ids: string[] }
interface Props {
  events: IntelEvent[]
  points: Record<string, [number, number]>
  shading: Map<string, number>
  selected: string | null
  onSelect: (s: Selection) => void
  className?: string
}

const EMPTY = { type: 'FeatureCollection' as const, features: [] }

export function steps(shading: Map<string, number>): number[] {
  const max = Math.max(0, ...shading.values())
  return [...new Set([1, max ** 0.33, max ** 0.66, max].map((v) => Math.max(1, Math.round(v))))]
}

export function WorldMap({ events, points, shading, selected, onSelect, className }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [map, setMap] = useState<MapLibre | null>(null)
  const [failed, setFailed] = useState('')
  const select = useRef(onSelect)
  select.current = onSelect

  useEffect(() => {
    let m: MapLibre
    try {
      m = new MapLibre({
        container: box.current!,
        center: [12, 22], zoom: 1.2, minZoom: 0, maxZoom: 6, attributionControl: false, renderWorldCopies: true,
        style: {
          version: 8,
          sources: {
            countries: { type: 'geojson', data: EMPTY, maxzoom: 8 },
            outlines: { type: 'geojson', data: EMPTY, maxzoom: 8 },
            events: { type: 'geojson', data: EMPTY, cluster: true, clusterRadius: 34, clusterMaxZoom: 12, maxzoom: 14 },
          },
          layers: [
            { id: 'sea', type: 'background', paint: { 'background-color': '#0a101c' } },
            { id: 'land', type: 'fill', source: 'countries', paint: { 'fill-color': RAMP[0]! } },
            { id: 'borders', type: 'line', source: 'outlines', paint: { 'line-color': '#2c3c5a', 'line-width': 0.6 } },
            { id: 'chosen', type: 'line', source: 'outlines', filter: ['==', 'code', ''], paint: { 'line-color': '#e6ebf3', 'line-width': 1.6 } },
            {
              id: 'clusters', type: 'circle', source: 'events', filter: ['has', 'point_count'],
              paint: { 'circle-color': '#e6ebf3', 'circle-stroke-color': '#0a101c', 'circle-stroke-width': 2, 'circle-radius': ['interpolate', ['linear'], ['sqrt', ['get', 'point_count']], 1, 11, 30, 26] },
            },
            {
              id: 'counts', type: 'symbol', source: 'events', filter: ['has', 'point_count'],
              layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['IBM Plex Sans', 'sans-serif'], 'text-size': 12, 'text-allow-overlap': true },
              paint: { 'text-color': '#0a101c' },
            },
            {
              id: 'single', type: 'circle', source: 'events', filter: ['!', ['has', 'point_count']],
              paint: { 'circle-color': ['get', 'color'], 'circle-radius': 7, 'circle-stroke-color': '#0a101c', 'circle-stroke-width': 2 },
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
        m.getSource<GeoJSONSource>('countries')!.setData(countries)
        m.getSource<GeoJSONSource>('outlines')!.setData(outlines(countries))
      }, () => {})
    })
    // A wheel turns into zoom. Scrolling sideways, or with Shift, moves around the world instead.
    const el = box.current!
    const onWheel = (e: WheelEvent) => {
      const by = sidewaysScroll(e)
      if (!by) return
      e.preventDefault()
      e.stopPropagation()
      m.panBy([by, 0], { duration: 0 })
    }
    el.addEventListener('wheel', onWheel, { capture: true, passive: false })
    m.on('click', (e) => {
      const marker = m.queryRenderedFeatures(e.point, { layers: ['clusters', 'single'] })[0]
      if (marker?.layer.id === 'single') {
        select.current({ country: String(marker.properties.country), ids: [String(marker.properties.id)] })
      } else if (marker) {
        const source = m.getSource<GeoJSONSource>('events')!
        void source.getClusterLeaves(Number(marker.properties.cluster_id), 500, 0).then((leaves) => {
          const countries = new Set(leaves.map((l) => String(l.properties?.country)))
          if (countries.size === 1) return select.current({ country: [...countries][0]!, ids: [...new Set(leaves.map((l) => String(l.properties?.id)))] })
          // Zoom at the click, because the same cluster can be visible on several copies of the world.
          m.easeTo({ around: e.lngLat, zoom: Math.min(6, m.getZoom() + 1.6) })
        })
      } else {
        const code = m.queryRenderedFeatures(e.point, { layers: ['land'] })[0]?.properties.code as string | undefined
        if (code) select.current({ country: code, ids: [] })
      }
    })
    for (const layer of ['clusters', 'single', 'land']) {
      m.on('mouseenter', layer, () => (m.getCanvas().style.cursor = 'pointer'))
      m.on('mouseleave', layer, () => (m.getCanvas().style.cursor = ''))
    }
    return () => {
      stop.abort()
      el.removeEventListener('wheel', onWheel, { capture: true })
      setMap(null)
      m.remove()
    }
  }, [])

  useEffect(() => {
    const features: Feature[] = events.flatMap((e) =>
      e.locations.flatMap((l) => {
        const at = points[l.country]
        // No known point for a country means no marker. A made-up position would be worse than none.
        return at ? [{ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: at }, properties: { id: e.id, country: l.country, color: groupOf(e.category).color } }] : []
      }),
    )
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
    <div className={cn('grid h-[58vh] min-h-80 w-full', className)}>
      <div ref={box} role="application" aria-label="World map of events by country. Drag or scroll sideways to go around the world" />
    </div>
  )
}
