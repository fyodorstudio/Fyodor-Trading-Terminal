import type { OhlcBar } from '../contracts/OhlcBar'
import type { SymbolQuote } from '../contracts/SymbolQuote'

export function candleIndex(bars: readonly { time: number }[], time: number) {
  let left = 0, right = bars.length
  while (left < right) {
    const middle = (left + right) >>> 1
    if (bars[middle].time < time) left = middle + 1
    else right = middle
  }
  return left
}

const quoteFields = ['symbol', 'description', 'mt5Folder', 'synthetic', 'indexLevel', 'indexExpiresAt', 'tickChartTime', 'tickAt',
  'bid', 'ask', 'point', 'dailyRangePrice', 'dailyChange', 'precision', 'dailyHigh', 'dailyLow'] as const
export function retainSymbolQuotes(current: SymbolQuote[], incoming: SymbolQuote[]) {
  const bySymbol = new Map(current.map(quote => [quote.symbol, quote]))
  const next = incoming.map(quote => {
    const old = bySymbol.get(quote.symbol)
    return old && quoteFields.every(field => Object.is(old[field], quote[field])) ? old : quote
  })
  return current.length === next.length && next.every((quote, i) => quote === current[i]) ? current : next
}

const snapshotIds = new WeakMap<readonly OhlcBar[], number>()
const changes = new WeakMap<readonly OhlcBar[], { previousId: number; from: number }[]>()
let nextId = 0
function snapshotId(bars: readonly OhlcBar[]) {
  const known = snapshotIds.get(bars)
  if (known !== undefined) return known
  const id = ++nextId; snapshotIds.set(bars, id); return id
}
function sameBar(a: OhlcBar | undefined, b: OhlcBar) {
  return !!a && a.time === b.time && a.open === b.open && a.high === b.high && a.low === b.low && a.close === b.close
    && a.tickVolume === b.tickVolume && a.closeOnly === b.closeOnly
}

/** Older pages are chronological and can overlap the current snapshot when the live bar advances. */
export function mergeOlderBars(current: OhlcBar[], older: OhlcBar[]) {
  if (!older.length) return current
  if (!current.length) return older
  if (older[older.length - 1].time < current[0].time) return older.concat(current)

  const prefix: OhlcBar[] = []
  let i = 0, j = 0, added = false
  while (i < older.length && j < current.length) {
    const previous = older[i], existing = current[j]
    if (previous.time < existing.time) {
      prefix.push(previous)
      i++
      added = true
    } else {
      prefix.push(existing)
      j++
      if (previous.time === existing.time) i++
    }
  }
  return added || i < older.length ? prefix.concat(current.slice(j), older.slice(i)) : current
}

/** Sorted MT5 windows replace the recent tail. An unchanged three-bar reply
 * reads only that window plus a binary boundary, regardless of loaded history. */
export function replaceRecentBars(current: OhlcBar[], incoming: OhlcBar[]) {
  if (!incoming.length) return current.length ? [] : current
  let lo = 0, hi = current.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (current[mid].time < incoming[0].time) lo = mid + 1; else hi = mid
  }
  const start = lo
  let from = current.length
  const tail = incoming.map((bar, i) => {
    const old = current[start + i]
    if (sameBar(old, bar)) return old!
    if (bar.closeOnly && old?.time === bar.time && !old.closeOnly) return old
    from = Math.min(from, start + i)
    return bar
  })
  if (from === current.length && current.length === start + tail.length) return current
  // Tokens avoid retaining previous full histories through a metadata chain.
  const next = [...current.slice(0, start), ...tail]
  recordRecentBarChange(current, next, Math.min(from, next.length))
  return next
}

/** A replay candle can extend both the completed history and the plotted history with a forming candle. */
export function recordRecentBarChange(previous: OhlcBar[], next: OhlcBar[], from: number) {
  if (previous === next) return
  const previousId = snapshotId(previous)
  const known = changes.get(next)
  const change = { previousId, from }
  if (!known) changes.set(next, [change])
  else if (!known.some(item => item.previousId === previousId)) known.push(change)
}

export function changedRecentBarStart(next: OhlcBar[], previous: OhlcBar[]) {
  const known = changes.get(next)
  if (!known) return null
  const previousId = snapshotId(previous)
  return known.find(change => change.previousId === previousId)?.from ?? null
}
