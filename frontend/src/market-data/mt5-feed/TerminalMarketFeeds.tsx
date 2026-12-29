import { memo, useEffect } from 'react'
import type { BridgeConnection, ChartTerminal } from '../../system-connectivity/bridge-status/bridge-status-context'
import { useMarketWatchFeed, type MarketWatchFeed } from './use-mt5-market-data'

export type TerminalMarketSource = BridgeConnection & { marketWatch: MarketWatchFeed }

export const TerminalMarketFeed = memo(function TerminalMarketFeed({
  connected, generation, brokerId, brokerOffsetSeconds, terminalId, enrich, selected, onFeed,
}: ChartTerminal & {
  enrich: boolean; selected: string
  onFeed: (id: string, generation: number, feed: MarketWatchFeed) => void
}) {
  const { symbols, brokerSymbols, marketWatchStatus, marketWatchError } = useMarketWatchFeed(
    connected, generation, selected, brokerId, brokerOffsetSeconds, enrich, terminalId)
  useEffect(() => {
    if (terminalId) onFeed(terminalId, generation, { symbols, brokerSymbols, marketWatchStatus, marketWatchError })
  }, [terminalId, generation, symbols, brokerSymbols, marketWatchStatus, marketWatchError, onFeed])
  return null
})
