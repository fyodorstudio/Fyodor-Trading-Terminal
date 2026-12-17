import { chartTimeframes, type ChartTimeframe } from '../../contracts/ChartTimeframe'

export const maLineWidths = [1, 2, 3, 4] as const

export type MaLine = { id: number; mode: 'simple' | 'exponential'; length: number; color: string;
  lineWidth: (typeof maLineWidths)[number]; timeframe?: ChartTimeframe }
export type MaPreferences = { enabled: boolean; lines: MaLine[] }

const colors = ['#4079e2', '#cf7831', '#00a68b', '#b865ca', '#d34f75', '#87972c', '#2894b3', '#aa8356']
const defaultLine: MaLine = { id: 0, mode: 'simple', length: 20, color: colors[0], lineWidth: 1 }
const defaults: MaPreferences = { enabled: false, lines: [defaultLine] }
const storageKey = 'fyodor.indicators.ma.v1'

function defaultColor(id: number) {
  return colors[id % colors.length]
}

export function createMaLine(lines: readonly Pick<MaLine, 'id'>[]): MaLine {
  const used = new Set(lines.map(line => line.id))
  let id = 0
  while (used.has(id)) id++
  return { ...defaultLine, id, color: defaultColor(id) }
}

export function normalizeMaLines(value: unknown): MaLine[] {
  if (!Array.isArray(value)) return []
  const lines: MaLine[] = []
  const used = new Set<number>()
  for (const line of value) {
    if (!Number.isSafeInteger(line?.id) || line.id < 0 || used.has(line.id)) continue
    if (line.mode !== 'simple' && line.mode !== 'exponential') continue
    if (!Number.isSafeInteger(line.length) || line.length < 1) continue
    used.add(line.id)
    const color = typeof line.color === 'string' && /^#[\da-f]{6}$/i.test(line.color) ? line.color : defaultColor(line.id)
    const lineWidth = maLineWidths.find(width => width === line.lineWidth) ?? defaultLine.lineWidth
    const timeframe = chartTimeframes.find(frame => frame === line.timeframe)
    lines.push({ id: line.id, mode: line.mode, length: line.length, color, lineWidth, ...(timeframe && { timeframe }) })
  }
  return lines
}

export function readMaPreferences(): MaPreferences {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null')
    if (!Array.isArray(saved?.lines)) return defaults
    const lines = normalizeMaLines(saved.lines)
    if (!lines.length && saved.lines.length) return defaults
    return { enabled: saved.enabled === true && lines.length > 0, lines }
  } catch { return defaults }
}

export function saveMaPreferences(preferences: MaPreferences) {
  try { window.localStorage.setItem(storageKey, JSON.stringify(preferences)) }
  catch { /* Settings remain usable when local storage is unavailable. */ }
}
