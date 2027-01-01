import type { Category } from './types'

/** Colors match the event charts. Three groups can be told apart on a map by everyone, including color-blind readers. Reports stay grey. */
export const GROUPS = [
  { id: 'outage', label: 'Internet outages', color: '#e76624', categories: ['outage'] },
  { id: 'routing', label: 'BGP routing', color: '#00a888', categories: ['bgp_hijack', 'bgp_leak', 'bgp_origin_change'] },
  { id: 'anomaly', label: 'Traffic and statistical anomalies', color: '#338ced', categories: ['traffic_anomaly', 'statistical_anomaly'] },
  { id: 'other', label: 'Threat reports', color: '#98a5ba', categories: ['threat_report', 'advisory', 'exploited_vulnerability'] },
] as const
export type Counts = Record<(typeof GROUPS)[number]['id'], number>
export const groupOf = (c: Category) => GROUPS.find((g) => (g.categories as readonly string[]).includes(c))!
export const noCounts = (): Counts => ({ outage: 0, routing: 0, anomaly: 0, other: 0 })
export const total = (c: Counts) => GROUPS.reduce((sum, g) => sum + c[g.id], 0)

/** Image name of a mark, such as "mark|3|0|12|0". */
export const readMark = (name: string): Counts | null => {
  const [kind, ...n] = name.split('|')
  return kind === 'mark' ? (Object.fromEntries(GROUPS.map((g, i) => [g.id, Number(n[i])])) as Counts) : null
}

/** Shares of the ring in turns. Every group that is present stays visible, even next to a much larger one. */
export function shares(counts: Counts): { color: string; turn: number }[] {
  const all = total(counts)
  const present = GROUPS.filter((g) => counts[g.id] > 0).map((g) => ({ color: g.color, turn: Math.max(0.06, counts[g.id] / all) }))
  const sum = present.reduce((s, p) => s + p.turn, 0)
  return present.map((p) => ({ ...p, turn: p.turn / sum }))
}

/** One event is a dot. Several are their number inside a ring that shows the mix of event types. */
export function drawMark(counts: Counts, scale: number): ImageData {
  const n = total(counts)
  const radius = n === 1 ? 6 : Math.min(19, 10 + 1.5 * Math.log2(n) ** 0.8)
  const size = Math.ceil((radius + 3) * 2 * scale)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const c = canvas.getContext('2d')!
  c.translate(size / 2, size / 2)
  c.scale(scale, scale)
  const disc = (r: number, color: string) => {
    c.fillStyle = color
    c.beginPath()
    c.arc(0, 0, r, 0, 2 * Math.PI)
    c.fill()
  }
  const parts = shares(counts)
  disc(radius + 1.5, '#080d17')
  if (n === 1) {
    disc(radius, parts[0]!.color)
  } else {
    const gap = parts.length > 1 ? 1.5 / radius : 0
    let from = -Math.PI / 2
    c.lineWidth = 3
    for (const p of parts) {
      const to = from + p.turn * 2 * Math.PI
      c.strokeStyle = p.color
      c.beginPath()
      c.arc(0, 0, radius - 1.5, from + gap / 2, to - gap / 2)
      c.stroke()
      from = to
    }
    const text = n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`
    c.fillStyle = '#f2f5fa'
    c.font = `600 ${text.length > 2 ? 11 : 11.5}px "IBM Plex Sans", sans-serif`
    c.textAlign = 'center'
    c.textBaseline = 'alphabetic'
    const m = c.measureText(text)
    c.fillText(text, 0, (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2)
  }
  return c.getImageData(0, 0, size, size)
}
