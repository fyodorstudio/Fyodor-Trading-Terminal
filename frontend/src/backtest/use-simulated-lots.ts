import { useEffect, useState } from 'react'
import { accountUnitsPerUsd, cashStopsAvailable } from '../entry-trade/dock/trade-stop-units'
import { readTradingSnapshot, type TradeSnapshot } from '../entry-trade/dock/use-mt5-trading'
import { bridgeTerminal } from '../system-connectivity/bridge-status/bridge-client'

export function useSimulatedLots(canRead: boolean, generation: number, symbol: string) {
  const [draft, setDraft] = useState<{ key: string; value: number }>()
  const [metadata, setMetadata] = useState<{ key: string; snapshot: TradeSnapshot | null }>()
  const terminalId = bridgeTerminal()
  const key = `${terminalId}:${generation}:${symbol}`
  const metadataLoading = canRead && metadata?.key !== key
  const snapshot = metadata?.key === key ? metadata.snapshot : null
  const quote = snapshot?.quote
  const lotQuote = quote && quote.volume_min > 0 && quote.volume_max >= quote.volume_min && quote.volume_step > 0 ? quote : undefined
  const lots = draft?.key === key ? draft.value : lotQuote?.volume_min ?? 0.01
  const lotSteps = lotQuote ? (lots - lotQuote.volume_min) / lotQuote.volume_step : 0
  const validLots = Number.isFinite(lots) && lots > 0 && (!lotQuote || (lots >= lotQuote.volume_min && lots <= lotQuote.volume_max &&
    Math.abs(lotSteps - Math.round(lotSteps)) < 1e-7))
  const unitsPerUsd = accountUnitsPerUsd(snapshot?.currency)
  const usd = unitsPerUsd && quote && cashStopsAvailable(quote)
    ? { step: quote.price_step, profit: quote.tick_profit! / unitsPerUsd, loss: quote.tick_loss! / unitsPerUsd } : undefined

  useEffect(() => {
    if (!canRead) return
    const request = new AbortController()
    void readTradingSnapshot(symbol, request.signal, terminalId)
      .then(snapshot => { if (!request.signal.aborted) setMetadata({ key, snapshot }) })
      .catch(() => { if (!request.signal.aborted) setMetadata({ key, snapshot: null }) })
    return () => request.abort()
  }, [canRead, key, symbol, terminalId])

  return { lots, setLots(value: number) { setDraft({ key, value }) }, lotQuote, validLots, metadataLoading, usd }
}
