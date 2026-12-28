import { useEffect, useRef, useState } from 'react'
import { bridgeRequest } from '../../../system-connectivity/bridge-status/bridge-client'

export type ReactionQuote = [atMs: number, price: number]
export type ReactionQuoteTape = {
  quotes: readonly ReactionQuote[]; length: number; through: number; offset: number; source: object
}
const pageMs = 300_000
const warmupMs = 3_600_000
const maxQuotes = 600_000

export function useReactionQuotes(enabled: boolean, symbol: string, generation: number,
  brokerOffset: number, replayCutoff: number | null, candleStart: number | undefined, terminalId?: string | null) {
  const replay = replayCutoff !== null
  const scope = JSON.stringify([terminalId, symbol, generation, brokerOffset, replay])
  const target = useRef({ replayCutoff, candleStart })
  const [loaded, setLoaded] = useState<{ scope: string; tape: ReactionQuoteTape }>()
  useEffect(() => { target.current = { replayCutoff, candleStart } }, [replayCutoff, candleStart])

  useEffect(() => {
    if (!enabled || !symbol) return
    const request = new AbortController()
    let timer: number | undefined
    let quotes: ReactionQuote[] = []
    let offset = 0
    let source = {}
    let through: number | undefined
    let start: number | undefined
    async function read() {
      let delay = replay ? 150 : 1_000
      const { replayCutoff, candleStart } = target.current
      try {
        if (candleStart === undefined) return
        const cursor = replayCutoff === null ? Date.now() + brokerOffset * 1000 : Math.ceil(replayCutoff * 1000) + 1
        const end = replay ? Math.ceil((cursor + pageMs) / pageMs) * pageMs : cursor
        if (through === undefined || (replay && start !== undefined && cursor < start) ||
          end - through > warmupMs + 2 * pageMs) {
          through = Math.floor((cursor - warmupMs) / pageMs) * pageMs
          start = through
          quotes = []
          offset = 0
          source = {}
        }
        if (through >= end) return
        const until = Math.min(through + pageMs, end)
        const query = new URLSearchParams({ symbol, generation: String(generation),
          start_ms: String(through), end_ms: String(until) })
        const page = await bridgeRequest<{ quotes: ReactionQuote[] }>(`/reaction-quotes?${query}`, request.signal, 'GET', { terminalId })
        if (request.signal.aborted) return
        for (const point of page.quotes) quotes.push(point)
        through = until
        if (quotes.length >= maxQuotes) {
          // Keep live band state while dropping already-delivered quotes from memory.
          // A seek before the buffer reloads the tape from that time.
          const drop = Math.floor(quotes.length / 4)
          quotes = quotes.slice(drop)
          start = quotes[0][0]
          offset += drop
        }
        setLoaded({ scope, tape: { quotes, length: quotes.length, through, offset, source } })
        if (through < end) delay = 10
      } catch {
        delay = 2_000
      } finally {
        if (!request.signal.aborted) timer = window.setTimeout(read, delay)
      }
    }
    void read()
    return () => {
      request.abort()
      window.clearTimeout(timer)
    }
  }, [enabled, symbol, generation, brokerOffset, replay, scope, terminalId])

  return enabled && loaded?.scope === scope ? loaded.tape : undefined
}
