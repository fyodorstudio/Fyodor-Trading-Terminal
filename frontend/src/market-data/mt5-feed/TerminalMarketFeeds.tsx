import { memo, useEffect } from 'react'
import type { BridgeConnection } from '../../system-connectivity/bridge-status/bridge-status-context'
import { useMarketWatchFeed, type MarketWatchFeed } from './use-mt5-market-data'

export type TerminalMarketSource = BridgeConnection & { marketWatch: MarketWatchFeed }

export const TerminalMarketFeed = memo(function TerminalMarketFeed({ source, enrich, selected, onFeed }: {
  source: TerminalMarketSource; enrich: boolean; selected: string
  onFeed: (id: string, generation: number, feed: MarketWatchFeed) => void
}) {
  const { connected, generation, brokerId, brokerOffsetSeconds, terminalId } = source
  const { symbols, brokerSymbols, marketWatchStatus, marketWatchError } = useMarketWatchFeed(
    connected, generation, selected, brokerId, brokerOffsetSeconds, enrich, terminalId)
  useEffect(() => {
    if (terminalId) onFeed(terminalId, generation, { symbols, brokerSymbols, marketWatchStatus, marketWatchError })
  }, [terminalId, generation, symbols, brokerSymbols, marketWatchStatus, marketWatchError, onFeed])
  return null
})
