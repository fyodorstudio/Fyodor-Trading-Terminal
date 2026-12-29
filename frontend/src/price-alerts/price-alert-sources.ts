import { useMemo, useState } from 'react'
import { priceAlertMatchesSource, type PriceAlert } from './price-alert-store'
import type { PriceAlertMonitorStatus } from './usePriceAlertMonitor'

export type PriceAlertSource = { terminalId: string; brokerId: string; allowLegacy: boolean; connected: boolean }
export type AlertChartSource = Pick<PriceAlertSource, 'terminalId' | 'brokerId'>

export function priceAlertSource(alert: PriceAlert, sources: readonly PriceAlertSource[]) {
  return sources.find(source => source.connected
    && priceAlertMatchesSource(alert, source.brokerId, source.terminalId, source.allowLegacy))
}

export function usePriceAlertSubset(alerts: PriceAlert[], brokerId: string | null, terminalId: string | null | undefined,
  allowLegacy: boolean, symbol?: string) {
  const filtered = useMemo(() => alerts.filter(alert => (symbol === undefined || alert.symbol === symbol)
    && priceAlertMatchesSource(alert, brokerId, terminalId, allowLegacy)), [alerts, brokerId, terminalId, allowLegacy, symbol])
  const [previous, setPrevious] = useState(filtered)
  if (filtered === previous || (filtered.length === previous.length && filtered.every((alert, index) => alert === previous[index]))) return previous
  setPrevious(filtered)
  return filtered
}

export function createPriceAlertMonitorStore() {
  let snapshot = new Map<string, PriceAlertMonitorStatus>()
  const listeners = new Set<() => void>()
  return {
    read: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    publish(terminalId: string, status: PriceAlertMonitorStatus | undefined) {
      if (snapshot.get(terminalId) === status) return
      snapshot = new Map(snapshot)
      if (status) snapshot.set(terminalId, status)
      else snapshot.delete(terminalId)
      for (const listener of listeners) listener()
    },
  }
}

export type PriceAlertMonitorStore = ReturnType<typeof createPriceAlertMonitorStore>
