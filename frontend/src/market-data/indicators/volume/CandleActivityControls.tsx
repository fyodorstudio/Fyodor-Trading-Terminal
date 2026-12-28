import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import type { IChartApi, LogicalRange, MouseEventParams, Time } from 'lightweight-charts'
import { chartClockToUtc } from '../../../appearance/time-display/chart-clock'
import { useDisplayClock } from '../../../appearance/time-display/useDisplayClock'
import { useBridgeConnection } from '../../../system-connectivity/bridge-status/bridge-status-context'
import { bridgeRequest } from '../../../system-connectivity/bridge-status/bridge-client'
import { timeframeToSeconds } from '../../chart-drawings/position-drawing-geometry'
import { projectLogicalSlot, type DrawingTimeline } from '../../chart-drawings/drawing-coordinates'
import type { ChartTimeframe } from '../../contracts/ChartTimeframe'
import type { OhlcBar } from '../../contracts/OhlcBar'
import type { TickDeltaPlotOptions, TickDeltaPoint } from './tick-delta-pane'
import type { TickDeltaLabels, TickDeltaStyle, TickDeltaLine, TickDeltaLines, TickDeltaView } from './volume-preferences'
import { useTickDeltaHistory, type TickCounts } from './use-tick-delta-history'
import './candle-activity.css'

type CurrencyActivity = { rows: { currency: string; updates: number | null; missing: string[] }[] }
const count = new Intl.NumberFormat()
const tickDeltaLineLabels = [['up', 'Upticks'], ['down', 'Downticks'], ['total', 'Total Ticks'], ['delta', 'Delta']] as const
const totalTicks = ({ up, down, flat, unknown }: TickCounts) => up + down + flat + unknown

function useCandleReading<T>(request: string | null, refreshUntil?: number | null) {
  const { terminalId } = useBridgeConnection()
  const [retry, setRetry] = useState(0)
  const key = request ? `${terminalId}:${request}:${retry}` : null
  const [reading, setReading] = useState<{ key: string; data?: T; error?: string } | null>(null)
  useEffect(() => {
    if (!key || !request) return
    const controller = new AbortController()
    let timer: number | undefined
    const read = async () => {
      const started = Date.now()
      try {
        const data = await bridgeRequest<T>(request, controller.signal, 'GET', { terminalId })
        if (!controller.signal.aborted) setReading({ key, data })
      } catch (error) {
        if (!controller.signal.aborted) setReading({ key, error: error instanceof Error ? error.message : 'MT5 data unavailable' })
      } finally {
        if (!controller.signal.aborted && (refreshUntil === null || (refreshUntil !== undefined && started < refreshUntil))) {
          const delay = refreshUntil === null ? 20_000 : Math.max(0, Math.min(20_000, refreshUntil - Date.now() + 1000))
          timer = window.setTimeout(read, delay)
        }
      }
    }
    void read()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [key, request, refreshUntil, terminalId])
  return { current: reading?.key === key ? reading : null, retry: () => setRetry(value => value + 1) }
}

export type CandleActivityProps = TickDeltaStyle & {
  bars: OhlcBar[]
  symbol: string; timeframe: ChartTimeframe; synthetic: boolean; canRank: boolean; connected: boolean; generation: number
  tickDeltaView: TickDeltaView; onTickDeltaViewChange: (view: TickDeltaView) => void
  tickDeltaLines: TickDeltaLines; onToggleTickDeltaLine: (line: TickDeltaLine) => void
  tickDeltaAxis: TickDeltaLine; onTickDeltaAxisChange: (line: TickDeltaLine) => void
}

export function CandleActivityControls({ chart, bars, timeline = bars, symbol, timeframe, synthetic, canRank,
  connected, upColor, downColor, totalTicksColor, tickDeltaColor, redCandleDivergenceColor, greenCandleDivergenceColor,
  tickDeltaDotsVisible, totalTicksDotsVisible,
  tickDeltaView, onTickDeltaViewChange, tickDeltaLines, onToggleTickDeltaLine,
  tickDeltaAxis, onTickDeltaAxisChange, legend, labelDisplay, onPlot }: CandleActivityProps & {
  chart: IChartApi; timeline?: DrawingTimeline; legend: HTMLDivElement | null; labelDisplay?: TickDeltaLabels['display']
  onPlot: (rows: ReadonlyMap<number, TickDeltaPoint>, options: TickDeltaPlotOptions, candles: readonly OhlcBar[]) => void
}) {
  const clock = useDisplayClock()
  const [showRanking, setShowRanking] = useState(false)
  const [hover, setHover] = useState<number | null>(null)
  const [viewport, setViewport] = useState<{ from: number; to: number } | null>(null)
  const paneOpen = legend !== null
  const ranking = paneOpen && canRank && showRanking
  const readViewportTicks = (paneOpen && !ranking) || labelDisplay === 'always'
  const readHoverTicks = labelDisplay === 'hover'
  const paneView = ranking ? 'currency' : tickDeltaView
  const axis = tickDeltaLines[tickDeltaAxis] ? tickDeltaAxis : tickDeltaLineLabels.find(([line]) => tickDeltaLines[line])?.[0]
  const selectTickView = (view: TickDeltaView) => {
    onTickDeltaViewChange(view)
    setShowRanking(false)
  }
  useEffect(() => {
    const scale = chart.timeScale()
    const readViewport = (range: LogicalRange | null) => {
      if (!range) return
      const { from, to } = range
      setViewport(current => current?.from === from && current.to === to ? current : { from, to })
    }
    const follow = (event: MouseEventParams<Time>) => setHover(event.point && typeof event.time === 'number'
      && (paneOpen || event.paneIndex == null || event.paneIndex === 0) ? event.time : null)
    readViewport(scale.getVisibleLogicalRange())
    scale.subscribeVisibleLogicalRangeChange(readViewport)
    chart.subscribeCrosshairMove(follow)
    return () => { scale.unsubscribeVisibleLogicalRangeChange(readViewport); chart.unsubscribeCrosshairMove(follow) }
  }, [chart, paneOpen])

  const last = bars.at(-1)?.time
  const hoverIndex = hover === null ? -1 : bars.findIndex(bar => bar.time === hover)
  const hoveredCandle = hoverIndex >= 0 ? bars[hoverIndex].time : undefined
  const start = hoveredCandle ?? last
  const tickTarget = readViewportTicks ? start : readHoverTicks ? hoveredCandle : undefined
  const step = timeframeToSeconds(timeframe)
  const end = last === undefined ? undefined : chartClockToUtc((last + step) * 1000, clock.scope)
  const path = `symbol=${encodeURIComponent(symbol)}&timeframe=${timeframe}`
  const wanted = useMemo(() => {
    const first = viewport && projectLogicalSlot(viewport.from, timeline, bars, step)
    const lastVisible = viewport && projectLogicalSlot(viewport.to, timeline, bars, step)
    const from = Math.max(0, Math.min(first === null ? bars.length - 32 : Math.floor(first), bars.length - 1) - 8)
    const to = Math.max(from, Math.min(bars.length - 1, (lastVisible === null ? bars.length - 1 : Math.ceil(lastVisible)) + 3))
    const times = readViewportTicks ? bars.slice(from, to).map(bar => Number(bar.time)) : []
    if (tickTarget !== undefined && tickTarget !== last && !times.includes(tickTarget)) times.push(tickTarget)
    return times.sort((a, b) => a - b)
  }, [bars, timeline, step, viewport, readViewportTicks, tickTarget, last])
  const { history, save } = useTickDeltaHistory(connected && (readViewportTicks || readHoverTicks) ? path : null, wanted, tickTarget ?? null, step)
  const live = useCandleReading<TickCounts>(connected && last !== undefined && (readViewportTicks || tickTarget === last)
    ? `/candle-ticks?${path}&start=${last}` : null, end)
  const fallback = useCandleReading<TickCounts>(connected && tickTarget !== undefined && tickTarget !== last && history.get(tickTarget) === null
    ? `/candle-ticks?${path}&start=${tickTarget}` : null)
  const rank = useCandleReading<CurrencyActivity>(connected && ranking && start !== undefined
    ? `/currency-activity?timeframe=${timeframe}&start=${start}` : null, start === last ? end : undefined)
  const recovered = fallback.current?.data
  useEffect(() => { if (tickTarget !== undefined && recovered) save(tickTarget, recovered) }, [tickTarget, recovered, save])
  const liveTicks = live.current?.data
  const first = bars[0]?.time
  const visiblePoints = useMemo(() => {
    const points = new Map<number, TickDeltaPoint>()
    if (first === undefined || last === undefined) return points
    for (const [time, counts] of history) {
      if (counts && time >= first && time < last) points.set(time, { up: counts.up, down: counts.down, total: totalTicks(counts) })
    }
    if (liveTicks) points.set(last, { up: liveTicks.up, down: liveTicks.down, total: totalTicks(liveTicks) })
    return points
  }, [history, first, last, liveTicks])
  const plot = useMemo<TickDeltaPlotOptions>(() => ({
    upColor, downColor, totalTicksColor, tickDeltaColor, redCandleDivergenceColor, greenCandleDivergenceColor,
    tickDeltaDotsVisible, totalTicksDotsVisible, view: paneView, lines: tickDeltaLines, axis,
  }), [upColor, downColor, totalTicksColor, tickDeltaColor, redCandleDivergenceColor, greenCandleDivergenceColor,
    tickDeltaDotsVisible, totalTicksDotsVisible, paneView, tickDeltaLines, axis])
  const markerCandles = paneView === 'line' && tickDeltaLines.delta && tickDeltaDotsVisible ? bars : undefined
  useLayoutEffect(() => onPlot(visiblePoints, plot, markerCandles ?? []), [onPlot, visiblePoints, plot, markerCandles, legend])

  if (!legend) return null
  const current = ranking ? rank : start === last ? live : fallback
  const ticks = !ranking && start !== undefined ? start === last ? liveTicks : history.get(start) ?? recovered : undefined
  const ranks = ranking ? rank.current?.data?.rows : undefined
  const delta = ticks && ticks.up - ticks.down
  const activitySource = synthetic ? 'Synthetic basket Bid moves' : 'Bid/ask midpoint moves'
  const barsView = paneView === 'bars'
  const lineView = paneView === 'line'
  const showUp = barsView || (lineView && tickDeltaLines.up)
  const showDown = barsView || (lineView && tickDeltaLines.down)
  const showTotal = lineView && tickDeltaLines.total
  const showDelta = barsView || (lineView && tickDeltaLines.delta)
  return createPortal(<section className="candle-activity-pane" aria-label="Candle volume">
    <div className="candle-activity-toolbar">
      <div className="volume-controls" role="group" aria-label="Volume view">
        <button type="button" aria-pressed={barsView} onClick={() => selectTickView('bars')}>Uptick / Downtick Bars</button>
        <button type="button" aria-pressed={lineView} onClick={() => selectTickView('line')}>Delta Line</button>
        {canRank && <button type="button" aria-pressed={ranking} onClick={() => setShowRanking(true)}>Currency Activity</button>}
      </div>
      {lineView && <div className="volume-controls tick-delta-line-controls" role="group" aria-label="Tick Delta axis and visibility">
        {tickDeltaLineLabels.map(([line, label]) => <div className="tick-delta-line-control" key={line}>
          <input type="checkbox" aria-label={`Show ${label.toLowerCase()} line`} checked={tickDeltaLines[line]}
            onChange={() => onToggleTickDeltaLine(line)} />
          <button type="button" aria-label={`Resize ${label.toLowerCase()} axis`} title="Select this line, then drag the right y-axis"
            aria-pressed={axis === line} disabled={!tickDeltaLines[line]} onClick={() => onTickDeltaAxisChange(line)}>{label}</button>
        </div>)}
      </div>}
      <span className="candle-activity-time" title={ranking ? 'Selected candle' : activitySource}>
        {start === undefined ? 'No candles available' : clock.chart(start * 1000)}
      </span>
    </div>
    {!connected ? <p role="status">Waiting for MT5.</p> : start !== undefined && !ticks && !ranks && !current.current
      ? <p role="status">Reading candle data…</p> : null}
    {current.current?.error && <div className="volume-controls"><span role="status">{current.current.error}</span><button type="button" onClick={current.retry}>Retry</button></div>}
    {ticks && delta !== undefined && (showUp || showDown || showTotal || showDelta) && <dl className="candle-tick-counts" aria-label="Tick Delta">
      {showUp && <div><dt>Upticks</dt><dd style={{ color: upColor }}>{count.format(ticks.up)}</dd></div>}
      {showDown && <div><dt>Downticks</dt><dd style={{ color: downColor }}>{count.format(ticks.down)}</dd></div>}
      {showTotal && <div><dt>Total Ticks</dt><dd style={{ color: totalTicksColor }}>{count.format(totalTicks(ticks))}</dd></div>}
      {barsView && <div><dt>Unchanged</dt><dd>{count.format(ticks.flat)}</dd></div>}
      {showDelta && <div><dt>Tick Delta</dt><dd style={lineView ? { color: tickDeltaColor } : undefined}>{delta > 0 ? '+' : ''}{count.format(delta)}</dd></div>}
      {barsView && ticks.unknown > 0 && <div><dt>Unclassified</dt><dd>{count.format(ticks.unknown)}</dd></div>}
    </dl>}
    {ranks && <div className="candle-currency-ranking">
      <table><caption title="Each pair’s updates count toward both currencies">Broker ticks across seven pairs</caption>
        <thead><tr>{ranks.map(row => <th key={row.currency} scope="col">{row.currency}</th>)}</tr></thead>
        <tbody><tr>{ranks.map(row => <td key={row.currency}>{row.updates === null
          ? <span title={`Missing ${row.missing.join(', ')}`}>Unavailable</span> : count.format(row.updates)}</td>)}</tr></tbody>
      </table>
    </div>}
  </section>, legend)
}
