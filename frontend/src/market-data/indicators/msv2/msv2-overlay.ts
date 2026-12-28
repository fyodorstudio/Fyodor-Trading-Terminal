import type { IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, Time } from 'lightweight-charts'
import type { ColorTheme } from '../../../appearance/color-theme/color-theme-preference'
import type { ChartDrawingPoint } from '../../chart-drawings/chart-drawing-record'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { changedRecentBarStart } from '../../mt5-feed/market-snapshots'
import { calculateMsv2, calculateMsv2Guides } from './msv2-calculation'

type ScanRange = { from: number; to?: number }
type VisibleRange = { from: number; to: number }
export type Msv2Lines = Partial<Record<'upper' | 'middle' | 'lower', [ChartDrawingPoint, ChartDrawingPoint]>>

function firstAtOrAfter(bars: OhlcBar[], time: number, limit: number) {
  let low = 0, high = limit
  while (low < high) {
    const middle = (low + high) >>> 1
    if (bars[middle].time < time) low = middle + 1
    else high = middle
  }
  return low
}

function scanRange(bars: OhlcBar[], visible: VisibleRange | null): ScanRange | undefined {
  if (!visible || !bars.length) return
  const last = bars[bars.length - 1].time
  if (visible.from > last || visible.to < bars[0].time) return
  // A viewport at the right edge follows newly closed candles.
  return { from: visible.from, to: visible.to < last ? visible.to : undefined }
}

export function createMsv2Overlay(chart: IChartApi, series: ISeriesApi<'Candlestick', Time>, onLines?: (lines: Msv2Lines | undefined) => void) {
  const scale = chart.timeScale()
  let previous: OhlcBar[] = []
  let scanned: OhlcBar[] = []
  let range: ScanRange | undefined
  let pendingViewport: VisibleRange | undefined
  let setup: ReturnType<typeof calculateMsv2>
  let lines: Msv2Lines | undefined
  let scope: string | undefined
  let theme: ColorTheme | undefined
  let precision: number | undefined
  let replaying = false
  let visible = false
  let requestUpdate: (() => void) | undefined

  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      if (!visible || !lines?.middle) return
      const x1 = scale.timeToCoordinate(lines.middle[0].time)
      const x2 = scale.timeToCoordinate(lines.middle[1].time)
      if (x1 === null || x2 === null) return
      target.useMediaCoordinateSpace(({ context, mediaSize }) => {
        if (x2 < 0 || x1 > mediaSize.width) return
        context.save()
        context.strokeStyle = theme === 'light' ? '#5368e8' : '#7182ff'
        for (const kind of ['upper', 'lower', 'middle'] as const) {
          const line = lines?.[kind]
          if (!line) continue
          const y1 = series.priceToCoordinate(line[0].price)
          const y2 = series.priceToCoordinate(line[1].price)
          if (y1 === null || y2 === null) continue
          context.globalAlpha = kind === 'middle' ? 1 : 0.55
          context.lineWidth = kind === 'middle' ? 1.5 : 1
          context.beginPath()
          context.moveTo(x1, y1)
          context.lineTo(x2, y2)
          context.stroke()
        }
        context.restore()
      })
    },
  }
  const views = [{ renderer: () => renderer }]
  const primitive: ISeriesPrimitive<Time> = {
    paneViews: () => views,
    attached: params => { requestUpdate = params.requestUpdate },
  }
  series.attachPrimitive(primitive)

  function scan(bars: OhlcBar[], nextPrecision: number, nextReplay: boolean, rescan = false) {
    if (!range) return false
    const closedCount = Math.max(0, bars.length - Number(!nextReplay))
    const from = firstAtOrAfter(bars, range.from, closedCount)
    const to = range.to === undefined ? closedCount : firstAtOrAfter(bars, Math.floor(range.to) + 1, closedCount)
    const next = bars.slice(from, to)
    const samePrecision = precision === nextPrecision
    if (samePrecision && next.length === scanned.length && next.every((bar, i) => bar === scanned[i])) return false

    const priceStep = 10 ** -nextPrecision
    const candidate = calculateMsv2(next, priceStep)
    // Keep the same geometry until corrected candles, a new viewport, or a stronger setup supersedes it.
    if (!rescan && setup && samePrecision && next.length > setup.confirmedIndex &&
      scanned.slice(0, setup.confirmedIndex + 1).every((bar, i) => bar === next[i])) {
      if (candidate && candidate.confirmedIndex > setup.confirmedIndex && candidate.score > setup.score + 0.15) setup = candidate
    } else {
      setup = candidate
    }
    scanned = next
    if (setup) {
      const { startIndex, startPrice, slope } = setup
      const last = scanned.length - 1
      const guides = calculateMsv2Guides(scanned, setup, priceStep)
      const line = (offset: number): [ChartDrawingPoint, ChartDrawingPoint] => [
        { time: scanned[startIndex].time, price: startPrice + offset },
        { time: scanned[last].time, price: startPrice + slope * (last - startIndex) + offset },
      ]
      lines = { middle: line(0), upper: guides.upper === undefined ? undefined : line(guides.upper),
        lower: guides.lower === undefined ? undefined : line(guides.lower) }
    } else lines = undefined
    return true
  }

  return {
    isVisible: () => visible,
    sync(bars: OhlcBar[], nextScope: string, nextPrecision: number, nextReplay: boolean, nextTheme: ColorTheme,
      visibleRange: () => VisibleRange | null, nextVisible = true) {
      if (!nextVisible) {
        if (visible) {
          visible = false
          requestUpdate?.()
        }
        return
      }
      const scopeChanged = nextScope !== scope
      if (scopeChanged) {
        range = undefined
        pendingViewport = undefined
        setup = undefined
        lines = undefined
        scanned = []
      }
      const pendingRange = pendingViewport && scanRange(bars, pendingViewport)
      pendingViewport = undefined
      const rangeChanged = Boolean(pendingRange && (pendingRange.from !== range?.from || pendingRange.to !== range?.to))
      if (pendingRange) range = pendingRange
      else if (!range && bars.length) range = scanRange(bars, visibleRange())
      const liveTick = !nextReplay && bars.length === previous.length &&
        changedRecentBarStart(bars, previous) === bars.length - 1
      const dataChanged = scopeChanged || precision !== nextPrecision || replaying !== nextReplay || (bars !== previous && !liveTick)
      const scanChanged = (dataChanged || rangeChanged || !scanned.length) && scan(bars, nextPrecision, nextReplay, rangeChanged)
      const redraw = !visible || scopeChanged || scanChanged || nextTheme !== theme
      const publishLines = !visible || scopeChanged || scanChanged
      previous = bars
      scope = nextScope
      precision = nextPrecision
      replaying = nextReplay
      visible = true
      theme = nextTheme
      if (publishLines) onLines?.(lines)
      if (redraw) requestUpdate?.()
    },
    rescan(viewport: VisibleRange) {
      if (!visible) {
        pendingViewport = viewport
        return
      }
      const next = scanRange(previous, viewport)
      if (!next || precision === undefined || (next.from === range?.from && next.to === range?.to)) return
      range = next
      if (scan(previous, precision, replaying, true)) {
        onLines?.(lines)
        requestUpdate?.()
      }
    },
    destroy() { series.detachPrimitive(primitive) },
  }
}
