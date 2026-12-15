import { useEffect, useLayoutEffect, useRef } from 'react'
import type { IChartApi, IRange, ISeriesApi, Time } from 'lightweight-charts'

const sameRange = (left: IRange<number>, right: IRange<number> | null) => left.from === right?.from && left.to === right.to

export function useRevealTradePrices(chart: IChartApi, series: ISeriesApi<'Candlestick', Time>, prices: readonly number[],
  reveal: number | undefined, height: number, revision = 0) {
  const revealed = useRef<number | undefined>(undefined)
  const fit = useRef<{ applied: IRange<number>; previous: IRange<number>; auto: boolean } | null>(null)
  const active = !!reveal
  useLayoutEffect(() => () => {
    const fitted = fit.current
    fit.current = null
    revealed.current = undefined
    if (!fitted || !chart.chartElement()?.isConnected) return
    const scale = chart.priceScale('right')
    if (scale.options().autoScale || !sameRange(fitted.applied, scale.getVisibleRange())) return
    if (fitted.auto) scale.setAutoScale(true)
    else scale.setVisibleRange(fitted.previous)
  }, [chart, series, active])

  useEffect(() => {
    if (!reveal || revealed.current === reveal || height <= 0) return
    const levels = prices.filter(price => Number.isFinite(price) && price > 0)
    if (!levels.length) return
    const id = window.requestAnimationFrame(() => {
      const scale = chart.priceScale('right')
      const range = scale.getVisibleRange()
      const coords = levels.map(price => series.priceToCoordinate(price))
      if (!range || coords.some(y => y === null)) return
      revealed.current = reveal
      if (coords.every(y => y !== null && y >= 12 && y <= height - 12)) return
      const from = Math.min(range.from, ...levels), to = Math.max(range.to, ...levels)
      const padding = (to - from) * 0.08
      if (padding <= 0) return
      const applied = { from: from - padding, to: to + padding }
      if (!Number.isFinite(applied.from) || !Number.isFinite(applied.to)) return
      const auto = scale.options().autoScale
      const existing = fit.current
      fit.current = !auto && existing && sameRange(existing.applied, range) ? { ...existing, applied } : { applied, previous: range, auto }
      scale.setVisibleRange(applied)
    })
    return () => window.cancelAnimationFrame(id)
  }, [reveal, height, revision, chart, series, prices])
}
