import { useState } from 'react'
import { cashUnitFactor } from '../../market-data/candlestick-chart/paper-strategy'
import type { TradeChartDraft } from '../contracts/entry-trade-types'
import { accountUnitsPerUsd, seedTradeStop, strategyLevelAmount, type StopBasis, type StopField } from '../dock/trade-stop-units'
import type { EntryOrder, TradeSnapshot } from '../dock/use-mt5-trading'
import { TradeProtectionPanel } from './TradeProtectionPanel'
import { defaultPrices, limitError, limitNames, sideAtLimit, volumeIsValid, type ProtectionDefaults, type Quote } from './trade-entry-model'

type Send = (order: EntryOrder) => Promise<{ status: string } | undefined>

export function TradeEntryLimit({ account, initialQuote, defaults, volume, locked, onChartDraft, send, close }: {
  account: TradeSnapshot; initialQuote: Quote; defaults: ProtectionDefaults; volume: number; locked: boolean
  onChartDraft: (draft: TradeChartDraft | null) => void; send: Send; close: () => void
}) {
  const quote = account.quote
  const [entry, setEntry] = useState(() => {
    const seed = (side: 'buy' | 'sell', reference: number) => seedTradeStop('sl', side, reference, account.symbol,
      initialQuote.price_step, initialQuote.digits, initialQuote.stop_distance ?? 0)
    const buy = initialQuote.buy ? seed('buy', initialQuote.bid) : 0
    const price = buy || (initialQuote.sell ? seed('sell', initialQuote.ask) : 0)
    return price > 0 ? String(price) : ''
  })
  const [side, setSide] = useState(() => sideAtLimit(Number(entry), initialQuote))
  const [values, setValues] = useState(defaults)
  const price = Number(entry)
  const format = quote ?? initialQuote
  const unitsPerUsd = accountUnitsPerUsd(account.currency)
  const basis: StopBasis = { format, entry: price, volume, symbol: account.symbol, side: side ?? 'buy' }
  const levels = side ? defaultPrices(values, basis, unitsPerUsd) : { sl: 0, tp: 0 }
  const error = !quote?.fresh ? 'Waiting for a fresh MT5 quote.'
    : !side ? 'Move the entry below Bid for a Buy Limit or above Ask for a Sell Limit.'
      : !quote.limit_time ? 'This symbol currently does not accept limit orders.'
        : !volumeIsValid(volume, quote) ? 'Check the lot size.' : limitError(price, side, levels, quote, account.netting, true)

  function moveEntry(text: string) {
    if (!quote?.fresh) return
    setEntry(text)
    setSide(sideAtLimit(Number(text), quote))
  }

  function amountAt(field: StopField, level: number, unit = values[field].unit) {
    if (level === 0) return 0
    const amount = strategyLevelAmount(level, unit, basis, unitsPerUsd)
    return amount === '' ? NaN : Number(amount) * (field === 'sl' ? -1 : 1)
  }

  return <TradeProtectionPanel title={`${side ? limitNames[side] : 'Limit draft'} · ${account.symbol}`} currency={account.currency}
    entry={price} basis={basis} levels={levels} units={{ sl: values.sl.unit, tp: values.tp.unit }} reference={side ? price : 0}
    distance={format.stop_distance ?? 0} locked={locked || !quote?.fresh} error={error} canSave={!!side}
    entryControl={preview => <label>Limit entry <input type="number" step={format.price_step} min="0"
      disabled={locked || !quote?.fresh || preview !== undefined} value={preview ?? entry} onChange={event => moveEntry(event.target.value)} /></label>}
    onEntryMove={price => moveEntry(String(price))} onLevelMove={(field, level) => {
      if (!side) return false
      const amount = amountAt(field, level)
      if (!(amount > 0 || level === 0)) return false
      setValues(previous => ({ ...previous, [field]: { ...previous[field], amount } }))
      return true
    }} onUnitChange={(field, unit) => {
      const amount = side ? amountAt(field, levels[field], unit) : NaN
      const value = values[field]
      setValues(previous => ({ ...previous, [field]: {
        unit, amount: Number.isFinite(amount) ? amount : value.amount * cashUnitFactor(value.unit, unit),
      } }))
    }} onChartDraft={onChartDraft} seedVisible close={close} saveLabel={side ? `Place ${limitNames[side]}` : 'Place limit'}
    save={async () => {
      if (locked || error || !side) return
      const result = await send({ request_id: crypto.randomUUID(), login: account.login, server: account.server, symbol: account.symbol,
        side, volume, comment: '', limit_price: price, ...levels })
      if (result && ['placed', 'done', 'partial'].includes(result.status)) close()
    }} />
}
