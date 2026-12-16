import { useLayoutEffect, useState } from 'react'
import type { TradeChartDraft } from '../contracts/entry-trade-types'
import { accountUnitsPerUsd, seedTradeStop, type StopBasis } from '../dock/trade-stop-units'
import type { EntryOrder, TradeReceipt, TradeSnapshot } from '../dock/use-mt5-trading'
import { TradeProtectionPanel } from './TradeProtectionPanel'
import { defaultPrices, isEntryAccepted, limitError, limitNames, sideAtLimit, volumeIsValid,
  type ProtectionDefaults, type ProtectionPreferences, type Quote, type Side } from './trade-entry-model'

type Send = (order: EntryOrder, preferences: ProtectionPreferences, onStart: () => void) => Promise<unknown>

export function TradeEntryLimit({ account, initialQuote, defaults, volume, locked, receipt, pending, onChartDraft, send, close }: {
  account: TradeSnapshot; initialQuote: Quote; defaults: ProtectionDefaults; volume: number; locked: boolean
  receipt: TradeReceipt | null; pending: string | null
  onChartDraft: (draft: TradeChartDraft | null) => void; send: Send; close: () => void
}) {
  const { currency, symbol } = account
  const quote = account.quote
  const [{ entry, side }, setEntry] = useState<{ entry: string; side: Side }>(() => {
    const seed = (side: Side, reference: number) => seedTradeStop('sl', side, reference, symbol,
      initialQuote.price_step, initialQuote.digits, initialQuote.stop_distance ?? 0)
    const buy = initialQuote.buy ? seed('buy', initialQuote.bid) : 0
    const price = buy || (initialQuote.sell ? seed('sell', initialQuote.ask) : 0)
    return { entry: price > 0 ? String(price) : '', side: buy || !initialQuote.sell ? 'buy' : 'sell' }
  })
  const price = Number(entry)
  const [levels, setLevels] = useState(() =>
    defaultPrices(defaults, { format: initialQuote, entry: price, volume, symbol, side }, accountUnitsPerUsd(currency)))
  const [guides] = useState(() => ({
    sl: seedTradeStop('sl', side, price, symbol, initialQuote.price_step, initialQuote.digits, initialQuote.stop_distance ?? 0),
    tp: seedTradeStop('tp', side, price, symbol, initialQuote.price_step, initialQuote.digits, initialQuote.stop_distance ?? 0),
  }))
  const [preferences, setPreferences] = useState<ProtectionPreferences>({ sl: defaults.sl.unit, tp: defaults.tp.unit })
  const [submittedId, setSubmittedId] = useState<string>()
  const finished = !!submittedId && (receipt?.requestId === submittedId && isEntryAccepted(receipt.status) || !receipt && !pending)
  useLayoutEffect(() => { if (finished) close() }, [finished, close])
  const format = quote ?? initialQuote
  const basis: StopBasis = { format, entry: price, volume, symbol, side }
  const validSide = !!quote && sideAtLimit(price, quote) === side
  const error = !quote?.fresh ? 'Waiting for a fresh MT5 quote.'
    : !quote.limit_time ? 'This symbol currently does not accept limit orders.'
      : !volumeIsValid(volume, quote) ? 'Check the lot size.' : limitError(price, side, levels, quote, account.netting, true)

  function moveEntry(text: string) {
    if (!quote?.fresh) return
    setEntry({ entry: text, side: sideAtLimit(Number(text), quote) ?? side })
  }

  return <TradeProtectionPanel title={`${validSide ? limitNames[side] : 'Limit draft'} · ${symbol}`} currency={currency}
    entry={price} entryLabel={validSide ? undefined : 'LIMIT DRAFT'} basis={basis} levels={levels} preferences={preferences} reference={price}
    distance={format.stop_distance ?? 0} locked={locked || finished || !quote?.fresh} error={error} canSave={validSide} guides={guides}
    sideAtEntry={price => quote ? sideAtLimit(price, quote) ?? side : side}
    entryControl={preview => <label>Limit entry <input type="number" step={format.price_step} min="0"
      disabled={locked || !quote?.fresh || preview !== undefined} value={preview ?? entry} onChange={event => moveEntry(event.target.value)} /></label>}
    onEntryMove={price => moveEntry(String(price))} onLevelMove={(field, level) => {
      setLevels(previous => ({ ...previous, [field]: level }))
    }} onPreferencesChange={setPreferences}
    onChartDraft={onChartDraft} close={close} saveLabel={validSide ? `Place ${limitNames[side]}` : 'Place limit'}
    save={() => {
      if (locked || finished || error || !validSide) return
      const request_id = crypto.randomUUID()
      void send({ request_id, login: account.login, server: account.server, symbol,
        side, volume, comment: '', limit_price: price, ...levels }, preferences, () => setSubmittedId(request_id))
    }} />
}
