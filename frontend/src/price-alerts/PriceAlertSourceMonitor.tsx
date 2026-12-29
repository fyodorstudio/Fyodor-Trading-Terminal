import { memo, useEffect, useMemo } from 'react'
import type { SymbolQuote } from '../market-data/contracts/SymbolQuote'
import { usePriceAlertSubset, type PriceAlertMonitorStore, type PriceAlertSource } from './price-alert-sources'
import type { PriceAlert } from './price-alert-store'
import type { PriceAlertsController } from './usePriceAlerts'
import { usePriceAlertMonitor } from './usePriceAlertMonitor'
import type { TrendAlertChart } from './useTrendAlertCandles'

export const PriceAlertSourceMonitor = memo(function PriceAlertSourceMonitor({
  terminalId, brokerId, allowLegacy, quotes, live, generation, chart, alerts, monitoring, statuses,
}: Omit<PriceAlertSource, 'connected'> & {
  quotes: SymbolQuote[]; live: boolean; generation: number; chart?: TrendAlertChart; alerts: PriceAlert[]
  monitoring: PriceAlertsController['monitoring']; statuses: PriceAlertMonitorStore
}) {
  const scoped = usePriceAlertSubset(alerts, brokerId, terminalId, allowLegacy)
  const symbols = useMemo(() => new Set(scoped.filter(alert => alert.status === 'armed').map(alert => alert.symbol)), [scoped])
  const watchedQuotes = useMemo(() => quotes.filter(quote => symbols.has(quote.symbol)), [quotes, symbols])
  const trendChart = chart && scoped.some(alert => alert.symbol === chart.symbol && alert.trendScale?.timeframe === chart.timeframe) ? chart : undefined
  const status = usePriceAlertMonitor(monitoring, scoped, { terminalId, brokerId, allowLegacy, quotes: watchedQuotes, live, generation, chart: trendChart })
  useEffect(() => { statuses.publish(terminalId, status) }, [statuses, terminalId, status])
  useEffect(() => () => { statuses.publish(terminalId, undefined) }, [statuses, terminalId])
  return null
})
