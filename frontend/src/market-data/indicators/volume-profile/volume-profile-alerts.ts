import type { ProfileRow, ProfileWindow } from './volume-profile'
import type { ChartTimeframe } from '../../contracts/ChartTimeframe'

export const profileNodes = ['POC', 'HVN', 'LVN'] as const
export type ProfileNode = typeof profileNodes[number]
export type ProfileAlertTrigger = 'new-level' | 'touch' | 'both'
export type ProfileAlertEvent = { type: 'new-level' | 'touch'; low: number; high: number }
export type ProfileAlert = {
  id: string
  broker: string
  symbol: string
  node: ProfileNode
  lookbackMinutes: number
  fixed?: ProfileWindow
  trigger: ProfileAlertTrigger
  repeat: boolean
  armed: boolean
  sent: ProfileAlertEvent[]
  last?: { message: string; time: number }
}

export const profileAlertStorageKey = 'fyodor.volume-profile-alerts.v1'
export const monitorStorageKey = 'fyodor.volume-profile-monitors.v1'
export const monitorTimeframes: ChartTimeframe[] = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1']
export type ProfileMonitor = {
  broker: string; symbol: string; timeframe: ChartTimeframe; lookbackMinutes: number; nodes: ProfileNode[]; pocChanges: boolean
}
export type ProfileMonitorReading = {
  price?: string; priceLabel: string; node?: ProfileNode; position: string; poc?: string; previousPoc?: string; confirmedPoc?: string
  previousPocAge?: number
}

export function bandPrice(row: Pick<ProfileRow, 'low' | 'high'>, precision: number) {
  return ((row.low + row.high) / 2).toFixed(precision)
}

export function readProfileMonitors(): ProfileMonitor[] {
  try {
    const raw = window.localStorage.getItem(monitorStorageKey)
    if (raw !== null) {
      const rows = JSON.parse(raw) as ProfileMonitor[]
      return Array.isArray(rows) ? rows.filter(row => row && typeof row.symbol === 'string' && typeof row.broker === 'string'
        && monitorTimeframes.includes(row.timeframe) && Number.isSafeInteger(row.lookbackMinutes) && row.lookbackMinutes > 0
        && Array.isArray(row.nodes) && row.nodes.every(node => profileNodes.includes(node)) && typeof row.pocChanges === 'boolean') : []
    }
    const monitors = new Map<string, ProfileMonitor>()
    for (const rule of readProfileAlerts().reverse()) {
      if (rule.fixed || !rule.armed) continue
      const key = `${rule.broker}:${rule.symbol}`
      const monitor = monitors.get(key) ?? { broker: rule.broker, symbol: rule.symbol, timeframe: 'H1',
        lookbackMinutes: rule.lookbackMinutes, nodes: [], pocChanges: false }
      if (monitor.lookbackMinutes !== rule.lookbackMinutes) continue
      if (rule.trigger !== 'new-level' && !monitor.nodes.includes(rule.node)) monitor.nodes.push(rule.node)
      if (rule.node === 'POC' && rule.trigger !== 'touch') monitor.pocChanges = true
      monitors.set(key, monitor)
    }
    return [...monitors.values()]
  } catch { return [] }
}

export function profileBandAt(rows: readonly ProfileRow[], price: number | undefined) {
  return price === undefined ? undefined : rows.find(row => price >= row.low && price < row.high)
}

export function crossesProfileBand(row: ProfileRow, before: number, after: number) {
  return (before < row.low && after >= row.low) || (before >= row.high && after < row.high)
}

export function readProfileAlerts(): ProfileAlert[] {
  try {
    const values: unknown = JSON.parse(window.localStorage.getItem(profileAlertStorageKey) ?? '[]')
    if (!Array.isArray(values)) return []
    return values.filter(alert => alert && typeof alert.id === 'string' && typeof alert.symbol === 'string' &&
      typeof alert.broker === 'string' && profileNodes.includes(alert.node) && Number.isSafeInteger(alert.lookbackMinutes) &&
      alert.lookbackMinutes > 0 && ['new-level', 'touch', 'both'].includes(alert.trigger) &&
      typeof alert.armed === 'boolean' && typeof alert.repeat === 'boolean' && Array.isArray(alert.sent))
  } catch { return [] }
}
