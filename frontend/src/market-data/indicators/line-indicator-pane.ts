import { LineSeries, type IChartApi, type IPrimitivePaneRenderer, type ISeriesPrimitive, type LineData, type MouseEventParams,
  type Time, type UTCTimestamp, type WhitespaceData } from 'lightweight-charts'
import type { OhlcBar } from '../contracts/OhlcBar'
import type { LineIndicatorPreferences } from './line-indicator-preferences'

type LineIndicatorData = {
  points: (LineData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[]
  from: number
  rebuilt: boolean
  previousLength: number
}

export function createLineIndicatorPane(chart: IChartApi, { label, title, warmupCandles, calculate, priceRange }: {
  label: string
  title: (length: number) => string
  warmupCandles: (length: number) => number
  calculate: (bars: OhlcBar[], length: number, scope: string) => LineIndicatorData
  priceRange?: { minValue: number; maxValue: number }
}) {
  const pane = chart.addPane(true)
  chart.panes()[0].setStretchFactor(3)
  pane.setStretchFactor(1)
  const line = pane.addSeries(LineSeries, { priceLineVisible: false,
    ...(priceRange ? { autoscaleInfoProvider: () => ({ priceRange }) } : {}) })
  const scaleReference = pane.addSeries(LineSeries, { lineVisible: false, lastValueVisible: false,
    crosshairMarkerVisible: false, priceLineVisible: false, autoscaleInfoProvider: () => null })
  pane.priceScale('right').applyOptions({ autoScale: true, scaleMargins: { top: 0.18, bottom: 0.1 } })
  let data: LineIndicatorData | undefined, preferences: LineIndicatorPreferences | undefined
  let referenceTime: Time | undefined, hover: number | null = null, frame: number | null = null, destroyed = false, precision = 5
  const legend = document.createElement('div')
  legend.className = 'rsi-legend'
  legend.setAttribute('aria-label', `${label} values`)
  const titleLabel = document.createElement('span'), valueLabel = document.createElement('span')
  legend.append(titleLabel, valueLabel)
  chart.chartElement().appendChild(legend)
  const updateLegend = () => {
    if (!preferences || destroyed) return
    const rows = data?.points ?? []
    let index = rows.length - 1
    if (hover !== null) {
      let lo = 0, hi = rows.length
      while (lo < hi) { const mid = (lo + hi) >>> 1; if (Number(rows[mid].time) < hover) lo = mid + 1; else hi = mid }
      index = rows[lo]?.time === hover ? lo : -1
    }
    const point = rows[index]
    const minimum = warmupCandles(preferences.length)
    titleLabel.textContent = title(preferences.length)
    if (rows.length < minimum) titleLabel.textContent += ` · Waiting for ${minimum} candles`
    valueLabel.textContent = point && 'value' in point ? point.value.toFixed(precision) : '—'
  }
  const onHover = (event: MouseEventParams<Time>) => {
    hover = event.point ? typeof event.time === 'number' ? event.time : NaN : null
    if (frame === null) frame = window.requestAnimationFrame(() => { frame = null; updateLegend() })
  }
  chart.subscribeCrosshairMove(onHover)
  const renderer: IPrimitivePaneRenderer = { draw() { legend.style.top = `${(pane.getHTMLElement()?.offsetTop ?? chart.paneSize(0).height + 8) + 4}px` } }
  const views = [{ zOrder: () => 'bottom' as const, renderer: () => renderer }]
  const primitive: ISeriesPrimitive<Time> = { paneViews: () => views }
  line.attachPrimitive(primitive)
  return {
    sync(bars: OhlcBar[], scope: string, next: LineIndicatorPreferences, horizonTime: Time | undefined, nextPrecision: number) {
      if (destroyed) return
      const range = chart.timeScale().getVisibleLogicalRange()
      const nextReferenceTime = bars.length ? horizonTime : undefined
      if (referenceTime !== nextReferenceTime) {
        referenceTime = nextReferenceTime
        scaleReference.setData(referenceTime === undefined ? [] : [{ time: referenceTime, value: 0 }])
      }
      if (preferences !== next || precision !== nextPrecision) {
        precision = nextPrecision
        line.applyOptions({ color: next.lineColor, lineWidth: next.lineWidth,
          priceFormat: { type: 'price', precision, minMove: 10 ** -precision } })
        legend.style.setProperty('--rsi-color', next.lineColor)
      }
      preferences = next
      const cleared = !data
      data = calculate(bars, next.length, scope)
      if (cleared || data.rebuilt || (data.from < bars.length && (data.from < data.previousLength - 1 || bars.length > data.previousLength + 1))) {
        line.setData(data.points)
        if (range) chart.timeScale().setVisibleLogicalRange(range)
      } else {
        for (let i = data.from; i < bars.length; i++) line.update(data.points[i])
      }
      updateLegend()
    },
    clearData() { line.setData([]); scaleReference.setData([]); data = undefined; referenceTime = undefined; hover = null },
    destroy() {
      if (destroyed) return
      destroyed = true
      if (frame !== null) window.cancelAnimationFrame(frame)
      chart.unsubscribeCrosshairMove(onHover)
      line.detachPrimitive(primitive)
      legend.remove()
      chart.removeSeries(line)
      chart.removeSeries(scaleReference)
      chart.removePane(pane.paneIndex())
    },
  }
}
