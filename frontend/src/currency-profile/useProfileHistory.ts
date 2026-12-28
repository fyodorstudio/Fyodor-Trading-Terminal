import { useEffect, useRef, useState } from 'react'
import { utcToChartClock, type ChartClockScope } from '../appearance/time-display/chart-clock'
import type { MajorCurrency } from '../economic-calendar/forex/currencies'
import { useBridgeConnection } from '../system-connectivity/bridge-status/bridge-status-context'
import { bridgeRequest } from '../system-connectivity/bridge-status/bridge-client'
import { profileCandleStrip, profileClosedCount, profilePeriodStart, type ProfileClose, type ProfileStrip, type ProfileTimeframe } from './profile-candles'

export type ProfileSnapshot = { strip: ProfileStrip; observedAt: number }
type ProfileHistoryRow = { snapshot?: ProfileSnapshot; unavailable?: boolean }
type ProfileHistory = Partial<Record<MajorCurrency, ProfileHistoryRow>>
type ProfileCandlePage = {
  symbol: string
  timeframe: string
  bars: ProfileClose[]
  observed_at: number
  source_generation: number
}

export function useProfileHistory(timeframe: ProfileTimeframe, scope: ChartClockScope, generation: number, enabled: boolean,
  currencies: readonly MajorCurrency[]) {
  const { terminalId } = useBridgeConnection()
  const [rows, setRows] = useState<ProfileHistory>({})
  const loadedPeriods = useRef(new Map<MajorCurrency, number>())

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    const { signal } = controller
    let timer: number | undefined
    const interval = timeframe === 'W1' ? 'D1' : timeframe
    // Nine weekly closes cover eight changes, plus the current week.
    const count = timeframe === 'W1' ? 64 : profileClosedCount + 2

    async function poll() {
      // Leave room for the chart and alerts between currency reads.
      for (const currency of currencies) {
        if (signal.aborted) return
        const now = utcToChartClock(Date.now(), scope)
        if (now === null) continue
        const period = profilePeriodStart(timeframe, now / 1000)
        if (loadedPeriods.current.get(currency) === period) continue
        const symbol = `${currency}X`
        try {
          const response = await bridgeRequest<ProfileCandlePage>(
            `/profile/candles?symbol=${symbol}&timeframe=${interval}&count=${count}`, signal, 'GET', { terminalId })
          if (signal.aborted) return
          const brokerNow = utcToChartClock(response.observed_at, scope)
          if (response.symbol !== symbol || response.timeframe !== interval || response.source_generation !== generation
            || brokerNow === null || !response.bars.length) {
            throw new Error('Currency history source changed')
          }
          // A read straddling the boundary may still contain a partial close.
          if (profilePeriodStart(timeframe, brokerNow / 1000) !== period) continue
          const strip = profileCandleStrip(response.bars, timeframe, brokerNow / 1000)
          loadedPeriods.current.set(currency, period)
          setRows(current => ({ ...current, [currency]: { snapshot: { strip, observedAt: response.observed_at } } }))
        } catch {
          if (signal.aborted) return
          setRows(current => ({ ...current, [currency]: { snapshot: current[currency]?.snapshot, unavailable: true } }))
        }
      }
      timer = window.setTimeout(poll, 15_000)
    }

    void poll()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [enabled, generation, scope, timeframe, currencies, terminalId])

  return rows
}
