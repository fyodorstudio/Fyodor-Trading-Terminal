import { useEffect, useRef, useState } from 'react'
import { bridgeRequest } from '../../../system-connectivity/bridge-status/bridge-client'
import { timeframeToSeconds } from '../../chart-drawings/position-drawing-geometry'
import type { ChartTimeframe } from '../../contracts/ChartTimeframe'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { candleIndex, mergeOlderBars, replaceRecentBars } from '../../mt5-feed/market-snapshots'

export type MaHistoryRequest = { timeframe: ChartTimeframe; from: number; through: number; warmup: number }
type History = MaHistoryRequest & { bars: OhlcBar[]; startOfHistory: boolean }
type Page = { symbol: string; timeframe: ChartTimeframe; source_generation: number;
  bars: (OhlcBar & { close_only?: boolean })[]; has_older: boolean }
export type MaHistoryRows = Partial<Record<ChartTimeframe, History>>
const emptyRows: MaHistoryRows = {}

function covers(previous: History | undefined, { from, warmup }: MaHistoryRequest): previous is History {
  return previous !== undefined && (previous.startOfHistory || (previous.from <= from && previous.warmup >= warmup))
}

async function readHistory(symbol: string, generation: number, window: MaHistoryRequest, signal: AbortSignal,
  terminalId: string | null | undefined, previous?: History) {
  const { timeframe, from, through, warmup } = window
  const step = timeframeToSeconds(timeframe)
  const latest = previous?.bars.at(-1)?.time
  let before = through
  let count = Math.min(5000, Math.max(3, Math.ceil((through - (latest ?? from)) / step) + (latest === undefined ? warmup : 1)))
  let bars: OhlcBar[] = []
  while (true) {
    const query = new URLSearchParams({ symbol, timeframe, before: String(before), count: String(count) })
    const page = await bridgeRequest<Page>(`/technical/candles?${query}`, signal, 'GET', { terminalId })
    signal.throwIfAborted()
    if (page.symbol !== symbol || page.timeframe !== timeframe || page.source_generation !== generation || !page.bars.length ||
      page.bars.at(-1)!.time >= before) throw new Error('MA candle history is unavailable')
    bars = mergeOlderBars(bars, page.bars.map(bar => bar.close_only ? { ...bar, closeOnly: true } : bar))
    if (previous && latest !== undefined && bars[0].time <= latest) {
      return { ...window, from: previous.from, warmup: previous.warmup, startOfHistory: previous.startOfHistory,
        bars: replaceRecentBars(previous.bars, bars) }
    }
    if (!page.has_older || candleIndex(bars, from) >= warmup) return { ...window, bars, startOfHistory: !page.has_older }
    before = bars[0].time
    count = 5000
  }
}

export function useMaHistory(scope: string, symbol: string, generation: number, demands: MaHistoryRequest[],
  { terminalId, rebaseDisjoint = false }: { terminalId?: string | null; rebaseDisjoint?: boolean } = {}) {
  const requestKey = JSON.stringify(demands)
  const [retry, setRetry] = useState(0)
  const cache = useRef<{ scope: string; rows: MaHistoryRows }>({ scope: '', rows: emptyRows })
  const [snapshot, setSnapshot] = useState<{ scope: string; rows: MaHistoryRows; unavailable?: boolean }>()

  useEffect(() => {
    const requests: MaHistoryRequest[] = JSON.parse(requestKey)
    if (!symbol || !requests.length) return
    if (cache.current.scope !== scope) cache.current = { scope, rows: emptyRows }
    const entry = cache.current
    const controller = new AbortController()
    const { signal } = controller
    let timer: number | undefined
    async function load() {
      let unavailable = false
      for (const request of requests) {
        const previous = entry.rows[request.timeframe]
        if (covers(previous, request) && previous.through >= request.through) continue
        try {
          const reusable = covers(previous, request) && (!rebaseDisjoint || request.from <= previous.through) ? previous : undefined
          const history = await readHistory(symbol, generation, request, signal, terminalId, reusable)
          if (signal.aborted) return
          entry.rows = { ...entry.rows, [request.timeframe]: history }
        } catch {
          if (signal.aborted) return
          unavailable = true
        }
      }
      if (signal.aborted) return
      setSnapshot(current => current?.scope === scope && current.rows === entry.rows && current.unavailable === unavailable
        ? current : { scope, rows: entry.rows, unavailable })
      if (unavailable) timer = window.setTimeout(() => setRetry(value => value + 1), 4000)
    }
    void load()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [scope, symbol, generation, requestKey, retry, terminalId, rebaseDisjoint])

  const rows = snapshot?.scope === scope ? snapshot.rows : emptyRows
  const pending = demands.some(request => !covers(rows[request.timeframe], request) || rows[request.timeframe]!.through < request.through)
  return { rows, status: pending ? (snapshot?.scope === scope && snapshot.unavailable ? 'unavailable' : 'loading') : undefined }
}
