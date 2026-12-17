import type { SymbolQuote } from '../contracts/SymbolQuote'

export type MarketWatchMetric = 'daily' | 'spread'

export function marketMetricValue(quote: SymbolQuote | null, metric: MarketWatchMetric) {
  if (metric === 'daily') return quote?.dailyChange ?? null
  if (!quote || quote.synthetic || !Number.isFinite(quote.bid) || !Number.isFinite(quote.ask) || quote.bid <= 0 || quote.ask < quote.bid) return null

  const point = quote.point ?? 10 ** -quote.precision
  if (!Number.isFinite(point) || point <= 0) return null
  const spread = Math.round((quote.ask - quote.bid) / point)
  return Number.isSafeInteger(spread) ? spread : null
}

export function formatMarketMetric(value: number | null, metric: MarketWatchMetric) {
  if (value == null) return '—'
  return metric === 'spread' ? String(value) : `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`
}
