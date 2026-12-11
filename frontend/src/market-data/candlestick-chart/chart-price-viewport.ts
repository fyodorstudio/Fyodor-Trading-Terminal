import type { OhlcBar } from '../contracts/OhlcBar'
import { drawingTimeToLogical } from '../chart-drawings/drawing-coordinates'

type Range = { from: number; to: number }
export type RelativePriceView = { range: Range; reference: number }
export type PriceViewport = { range: Range; top: number; bottom: number; height: number }
export type MatchedPriceZoom = { pixelsPerPercent: number; anchorFraction: number }
const valid = (range: Range | null): range is Range => !!range && Number.isFinite(range.from) && Number.isFinite(range.to) && range.to > range.from

export function translatePriceRange(range: Range, delta: number): Range | null {
  const shifted = { from: range.from + delta, to: range.to + delta }
  return valid(shifted) ? shifted : null
}

export function readPriceViewport(range: Range | null, height: number, coordinate: (price: number) => number | null): PriceViewport | undefined {
  if (!valid(range) || height <= 0) return
  const top = coordinate(range.to), bottom = coordinate(range.from)
  if (top === null || bottom === null || !Number.isFinite(top) || !Number.isFinite(bottom) || bottom <= top) return
  return { range, top, bottom, height }
}

export function captureMatchedPriceZoom(view: PriceViewport, reference: number): MatchedPriceZoom {
  const pixelsPerUnit = (view.bottom - view.top) / (view.range.to - view.range.from)
  return {
    pixelsPerPercent: Math.abs(reference) * 0.01 * pixelsPerUnit,
    anchorFraction: (view.top + (view.range.to - reference) * pixelsPerUnit) / view.height,
  }
}

export function projectMatchedPriceZoom(zoom: MatchedPriceZoom, view: PriceViewport, reference: number): Range | null {
  if (zoom.pixelsPerPercent <= 0) return null
  const pixelSpan = view.bottom - view.top
  const priceSpan = pixelSpan * Math.abs(reference) * 0.01 / zoom.pixelsPerPercent
  const fraction = (zoom.anchorFraction * view.height - view.top) / pixelSpan
  const to = reference + fraction * priceSpan
  const result = { from: to - priceSpan, to }
  return valid(result) ? result : null
}

export function projectRelativePriceRange(view: RelativePriceView, price: number, precision: number): Range | null {
  if (!valid(view.range) || !Number.isFinite(price) || !Number.isFinite(view.reference) || !view.reference) return null
  const width = view.range.to - view.range.from
  const span = Math.max(width * Math.abs(price / view.reference), 4 * 10 ** -precision)
  const offset = ((view.range.from + view.range.to) / 2 - view.reference) / width
  const center = price + offset * span, result = { from: center - span / 2, to: center + span / 2 }
  return valid(result) ? result : null
}

export function closedCandleInWindow(bars: readonly OhlcBar[], step: number, from: number, through: number) {
  const logical = drawingTimeToLogical(through - step, bars, step)
  if (logical === null) return
  const bar = bars[Math.min(bars.length - 1, Math.floor(logical))]
  if (bar && bar.time + step >= from && bar.time + step <= through && Number.isFinite(bar.close) && bar.close !== 0) return bar
}

/** Share price bounds across an instrument's timeframes, without carrying one
 * instrument's absolute prices into another instrument's price scale. */
export function createPriceViewportMemory() {
  const views = new Map<string, RelativePriceView>()
  let scope: string | null = null, instrument: string | null = null, broker: string | null = null, reference: number | null = null, inherited: RelativePriceView | null = null
  return {
    switchScope(next: string, nextInstrument: string, nextBroker: string | null, range: Range | null) {
      if (scope === next) return
      if (instrument && reference !== null) {
        if (valid(range)) {
          const view = { range: { ...range }, reference }
          views.set(instrument, view); inherited = broker === nextBroker ? view : null
        } else { views.delete(instrument); inherited = null }
      }
      if (broker !== nextBroker) inherited = null
      scope = next; instrument = nextInstrument; broker = nextBroker; reference = null
    },
    restore(price: number, precision: number): Range | null {
      reference = price
      const saved = instrument ? views.get(instrument) : undefined
      if (saved) return { ...saved.range }
      return inherited ? projectRelativePriceRange(inherited, price, precision) : null
    },
    updateReference(price: number) { if (Number.isFinite(price)) reference = price },
  }
}
