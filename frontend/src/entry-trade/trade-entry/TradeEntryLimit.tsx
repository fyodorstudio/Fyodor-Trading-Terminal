import { useLayoutEffect, useState } from 'react'
import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import type { TradeChartDraft } from '../contracts/entry-trade-types'
import { accountUnitsPerUsd, seedTradeStop, type StopBasis } from '../dock/trade-stop-units'
import type { EntryOrder, TradeReceipt, TradeSnapshot } from '../dock/use-mt5-trading'
import { TradeProtectionPanel } from './TradeProtectionPanel'
import { TradeEntryMaExit, TradeEntryMaTouch, TradeEntryMilestones, TradeEntryRollover } from './TradeEntryRules'
import { draftRules, hasEntryRules, milestonePriceError, parseRules, strategyWithRules } from './trade-entry-rules'
import { defaultPrices, isEntryAccepted, limitError, limitNames, sideAtLimit, volumeIsValid,
  type EntryDefaults, type ProtectionPreferences, type Quote, type Side } from './trade-entry-model'

type Send = (order: EntryOrder, preferences: ProtectionPreferences, onStart: () => void) => Promise<unknown>

export function TradeEntryLimit({ account, timeframe, initialQuote, defaults, initialVolume, locked, receipt, pending, onChartDraft, send, close }: {
  account: TradeSnapshot; timeframe: ChartTimeframe; initialQuote: Quote; defaults: EntryDefaults; initialVolume: number; locked: boolean
  receipt: TradeReceipt | null; pending: string | null
  onChartDraft: (draft: TradeChartDraft | null) => void; send: Send; close: () => void
}) {
  const { currency, symbol } = account
  const quote = account.quote
  const [lots, setLots] = useState(() => String(initialVolume))
  const volume = Number(lots)
  const [{ entry, side }, setEntry] = useState<{ entry: string; side: Side }>(() => {
    const seed = (side: Side, reference: number) => seedTradeStop('sl', side, reference, symbol,
      initialQuote.price_step, initialQuote.digits, initialQuote.stop_distance ?? 0)
    const buy = initialQuote.buy ? seed('buy', initialQuote.bid) : 0
    const price = buy || (initialQuote.sell ? seed('sell', initialQuote.ask) : 0)
    return { entry: price > 0 ? String(price) : '', side: buy || !initialQuote.sell ? 'buy' : 'sell' }
  })
  const price = Number(entry)
  const [levels, setLevels] = useState(() =>
    defaultPrices(defaults, { format: initialQuote, entry: price, volume: initialVolume, symbol, side }, accountUnitsPerUsd(currency)))
  const [guides] = useState(() => ({
    sl: seedTradeStop('sl', side, price, symbol, initialQuote.price_step, initialQuote.digits, initialQuote.stop_distance ?? 0),
    tp: seedTradeStop('tp', side, price, symbol, initialQuote.price_step, initialQuote.digits, initialQuote.stop_distance ?? 0),
  }))
  const [preferences, setPreferences] = useState<ProtectionPreferences>({ sl: defaults.sl.unit, tp: defaults.tp.unit })
  const [draft, setDraft] = useState(() => draftRules(defaults.rules))
  const rules = parseRules(draft)
  const [submittedId, setSubmittedId] = useState<string>()
  const finished = !!submittedId && (receipt?.requestId === submittedId && isEntryAccepted(receipt.status) || !receipt && !pending)
  useLayoutEffect(() => { if (finished) close() }, [finished, close])
  const format = quote ?? initialQuote
  const validVolume = lots !== '' && volumeIsValid(volume, format)
  const basis: StopBasis = { format, entry: price, volume: validVolume ? volume : 0, symbol, side }
  const validSide = !!quote && sideAtLimit(price, quote) === side
  const rulesLocked = locked || finished || !quote?.fresh
  const error = !quote?.fresh ? 'Waiting for a fresh MT5 quote.'
    : !quote.limit_time ? 'This symbol currently does not accept limit orders.'
      : !validVolume ? 'Enter a lot size that matches the broker’s minimum and increment.'
        : limitError(price, side, levels, quote, account.netting, true) ?? milestonePriceError(rules, basis, currency)

  function moveEntry(text: string) {
    if (!quote?.fresh) return
    setEntry({ entry: text, side: sideAtLimit(Number(text), quote) ?? side })
  }

  return <TradeProtectionPanel title={`${validSide ? limitNames[side] : 'Limit draft'} · ${symbol}`} currency={currency}
    entry={price} entryLabel={validSide ? undefined : 'LIMIT DRAFT'} protectionLineWidth={3}
    basis={basis} levels={levels} preferences={preferences} reference={price}
    distance={format.stop_distance ?? 0} locked={rulesLocked} error={error} canSave={validSide && !!rules} guides={guides}
    milestones={<TradeEntryMilestones draft={draft} change={setDraft} cashAvailable={!!accountUnitsPerUsd(currency)} disabled={rulesLocked} />}
    maExit={<TradeEntryMaExit rule={draft.maExit} timeframe={timeframe} disabled={rulesLocked} change={maExit => setDraft({ ...draft, maExit })} />}
    maTouch={<TradeEntryMaTouch rule={draft.maTouch} timeframe={timeframe} disabled={rulesLocked}
      change={maTouch => setDraft({ ...draft, maTouch })} />}
    rollover={<TradeEntryRollover checked={draft.closeBeforeRollover} disabled={rulesLocked}
      change={closeBeforeRollover => setDraft({ ...draft, closeBeforeRollover })} />}
    status={account.netting && <small>If this limit fills into an existing net position, that position keeps its own exit rules.</small>}
    sideAtEntry={price => quote ? sideAtLimit(price, quote) ?? side : side}
    entryControl={preview => <div className="trade-entry-limit-fields">
      <label>Limit entry <input type="number" step={format.price_step} min="0"
        disabled={rulesLocked || preview !== undefined} value={preview ?? entry} onChange={event => moveEntry(event.target.value)} /></label>
      <label>Lots <input type="number" min={format.volume_min} max={format.volume_max} step={format.volume_step}
        disabled={rulesLocked || preview !== undefined} aria-invalid={!validVolume || undefined}
        value={lots} onChange={event => setLots(event.target.value)} /></label>
    </div>}
    onEntryMove={price => moveEntry(String(price))} onLevelMove={(field, level) => {
      setLevels(previous => ({ ...previous, [field]: level }))
    }} onPreferencesChange={setPreferences}
    onChartDraft={onChartDraft} close={close} saveLabel={validSide ? `Place ${limitNames[side]}` : 'Place limit'}
    save={() => {
      if (locked || finished || error || !validSide || !rules) return
      const request_id = crypto.randomUUID()
      const strategy = hasEntryRules(rules) ? strategyWithRules(rules, timeframe) : undefined
      void send({ request_id, login: account.login, server: account.server, symbol,
        side, volume, comment: '', limit_price: price, ...levels, strategy }, preferences, () => setSubmittedId(request_id))
    }} />
}
