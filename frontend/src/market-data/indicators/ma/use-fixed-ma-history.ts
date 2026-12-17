import { useEffect, useMemo, useState } from 'react'
import type { IChartApi } from 'lightweight-charts'
import { brokerClockProfile, utcToChartClock } from '../../../appearance/time-display/chart-clock'
import { useBridgeConnection } from '../../../system-connectivity/bridge-status/bridge-status-context'
import { timeframeToSeconds } from '../../chart-drawings/position-drawing-geometry'
import type { ChartTimeframe } from '../../contracts/ChartTimeframe'
import type { OhlcBar } from '../../contracts/OhlcBar'
import type { MaPreferences } from './ma-preferences'
import { useMaHistory, type MaHistoryRequest } from './use-ma-history'

type Viewport = { scope: string; from: number; through: number }
const bufferBars = 32

export function useFixedMaHistory(chart: IChartApi | null, symbol: string | undefined, timeframe: ChartTimeframe | undefined,
  bars: readonly OhlcBar[], preferences: MaPreferences | undefined, replayEnd?: number | null) {
  const { connected, terminalId, generation, brokerId, brokerOffsetSeconds } = useBridgeConnection()
  const scope = `${terminalId}:${generation}:${brokerId}:${symbol}:${timeframe}`
  const chartStep = timeframeToSeconds(timeframe)
  const buffer = chartStep * bufferBars
  const frames = useMemo(() => {
    const warmups = new Map<ChartTimeframe, number>()
    for (const line of preferences?.enabled ? preferences.lines : []) {
      if (!line.timeframe) continue
      const warmup = line.mode === 'simple' ? line.length : Math.max(line.length, Math.min(5000, line.length * 4))
      warmups.set(line.timeframe, Math.max(warmups.get(line.timeframe) ?? 0, warmup))
    }
    return warmups
  }, [preferences])
  const enabled = frames.size > 0
  const live = enabled && connected && replayEnd == null
  const shortestFrame = Math.min(...Array.from(frames.keys(), timeframeToSeconds))
  const [liveCutoff, setLiveCutoff] = useState(0)
  const [viewport, setViewport] = useState<Viewport>()

  useEffect(() => {
    if (!live) return
    function refresh() {
      const now = utcToChartClock(Date.now(), { brokerId: brokerClockProfile(brokerId) ? brokerId : null, brokerOffsetSeconds })
      if (now !== null) setLiveCutoff(Math.floor(now / 1000 / shortestFrame) * shortestFrame)
    }
    refresh()
    const timer = window.setInterval(refresh, 1000)
    return () => window.clearInterval(timer)
  }, [live, shortestFrame, brokerId, brokerOffsetSeconds, terminalId, generation])

  useEffect(() => {
    if (!enabled || !chart) return
    const scale = chart.timeScale()
    let queued = 0
    const update = () => {
      queued = 0
      const range = scale.getVisibleRange()
      if (typeof range?.from !== 'number' || typeof range.to !== 'number') return
      const from = Math.floor(range.from / buffer) * buffer - buffer
      const through = Math.ceil((range.to + chartStep) / buffer) * buffer + buffer
      setViewport(current => current?.scope === scope && current.from === from && current.through === through
        ? current : { scope, from, through })
    }
    const queue = () => { if (!queued) queued = window.requestAnimationFrame(update) }
    queue()
    scale.subscribeVisibleTimeRangeChange(queue)
    return () => {
      if (queued) window.cancelAnimationFrame(queued)
      scale.unsubscribeVisibleTimeRangeChange(queue)
    }
  }, [chart, enabled, scope, chartStep, buffer])

  const first = bars[0]?.time ?? 0, end = (bars.at(-1)?.time ?? 0) + chartStep
  const view = viewport?.scope === scope && viewport.from < end && viewport.through > first ? viewport : undefined
  const start = view?.from ?? Math.floor(end / buffer) * buffer - 4 * buffer
  const through = Math.min(end, view?.through ?? end)
  const cutoff = replayEnd ?? liveCutoff
  const demands: MaHistoryRequest[] = []
  if (connected && enabled && viewport?.scope === scope && bars.length && cutoff > 0) {
    for (const [frame, warmup] of frames) {
      const step = timeframeToSeconds(frame)
      const boundary = Math.floor(Math.min(through, cutoff) / step) * step
      if (boundary > 0) demands.push({ timeframe: frame, from: Math.min(Math.max(start, first), boundary), through: boundary, warmup })
    }
  }
  // Rebase disjoint views instead of downloading intervening source candles.
  const history = useMaHistory(scope, symbol ?? '', generation, demands, { terminalId, rebaseDisjoint: true })
  const waitingForWindow = demands.some(request => (history.rows[request.timeframe]?.through ?? 0) <= request.from)
  return { rows: history.rows, status: waitingForWindow ? history.status : undefined,
    cutoff, from: Math.max(start, first), through, chartStep }
}
