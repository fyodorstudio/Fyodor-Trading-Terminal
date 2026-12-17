import { useState } from 'react'
import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import { cashUnitFactor } from '../../market-data/candlestick-chart/paper-strategy'
import { accountUnitsPerUsd, liveStopLabels } from '../dock/trade-stop-units'
import type { TradeSnapshot } from '../dock/use-mt5-trading'
import { ProtectionUnit, TradeEntryPanel } from './TradeEntryPanel'
import { stopFields, type EntryDefaults } from './trade-entry-model'
import { draftRules, parseRules } from './trade-entry-rules'
import { TradeEntryMaExit, TradeEntryMaTouch, TradeEntryMilestones, TradeEntryRollover } from './TradeEntryRules'

export function TradeEntryDefaults({ account, defaults, timeframe, save, close }: {
  account: TradeSnapshot; defaults: EntryDefaults; timeframe: ChartTimeframe; save: (defaults: EntryDefaults) => boolean; close: () => void
}) {
  const [values, setValues] = useState({
    sl: { ...defaults.sl, amount: String(defaults.sl.amount) },
    tp: { ...defaults.tp, amount: String(defaults.tp.amount) },
  })
  const [needsAmount, setNeedsAmount] = useState({ sl: false, tp: false })
  const [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState(() => draftRules(defaults.rules))
  const rules = parseRules(draft)
  const sl = Number(values.sl.amount), tp = Number(values.tp.amount)
  const valid = Number.isFinite(sl) && Number.isFinite(tp) && sl <= 0 && tp >= 0 && !needsAmount.sl && !needsAmount.tp
  return <TradeEntryPanel title="Strategy for new orders" close={close} movable>
    <small>{account.server} · {account.currency}. Enter a negative SL and a positive TP. Zero is breakeven.</small>
    {stopFields.map(field => {
      const value = values[field]
      return <div key={field} className="trade-entry-protection">
        <label>{liveStopLabels[field]}<input type="number" min={field === 'tp' ? 0 : undefined} max={field === 'sl' ? 0 : undefined}
          step="any" value={value.amount} aria-invalid={needsAmount[field] || undefined} onChange={event => {
            setNeedsAmount(previous => ({ ...previous, [field]: event.target.validity.badInput || event.target.value === '' }))
            setValues({ ...values, [field]: { ...value, amount: event.target.value } })
          }} /></label>
        <ProtectionUnit label={`${field.toUpperCase()} units`} unit={value.unit} cashAvailable={!!accountUnitsPerUsd(account.currency)}
          change={unit => {
            if (unit !== value.unit && (unit === 'pips' || value.unit === 'pips') && Number(value.amount)) {
              setNeedsAmount(previous => ({ ...previous, [field]: true }))
              setValues({ ...values, [field]: { ...value, unit, amount: '' } })
              return
            }
            const factor = cashUnitFactor(value.unit, unit)
            const amount = factor === 1 || !value.amount ? value.amount : String(Number((Number(value.amount) * factor).toPrecision(12)))
            setValues({ ...values, [field]: { ...value, unit, amount } })
          }} />
        <button type="button" aria-label={`Turn ${field.toUpperCase()} ${value.enabled ? 'off' : 'on'}`}
          onClick={() => setValues({ ...values, [field]: { ...value, enabled: !value.enabled } })}>
          {field.toUpperCase()} {value.enabled ? 'On' : 'Off'}
        </button>
        {needsAmount[field] && <small>Enter an amount in the selected unit.</small>}
      </div>
    })}
    <TradeEntryMilestones draft={draft} change={setDraft} cashAvailable={!!accountUnitsPerUsd(account.currency)} />
    <TradeEntryMaExit rule={draft.maExit} timeframe={timeframe} change={maExit => setDraft({ ...draft, maExit })} />
    <TradeEntryMaTouch rule={draft.maTouch} timeframe={timeframe} change={maTouch => setDraft({ ...draft, maTouch })} />
    <TradeEntryRollover checked={draft.closeBeforeRollover} change={closeBeforeRollover => setDraft({ ...draft, closeBeforeRollover })} />
    {failed && <small role="status">Could not save the Strategy defaults.</small>}
    <footer><button type="button" onClick={close}>Cancel</button>
      <button type="button" disabled={!valid || !rules} onClick={() => {
        if (!rules) return
        if (save({ sl: { ...values.sl, amount: sl }, tp: { ...values.tp, amount: tp }, rules })) close()
        else setFailed(true)
      }}>Save defaults</button></footer>
  </TradeEntryPanel>
}
