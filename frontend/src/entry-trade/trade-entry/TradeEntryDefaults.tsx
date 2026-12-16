import { useState } from 'react'
import { cashUnitFactor } from '../../market-data/candlestick-chart/paper-strategy'
import { accountUnitsPerUsd } from '../dock/trade-stop-units'
import type { TradeSnapshot } from '../dock/use-mt5-trading'
import { ProtectionUnit, TradeEntryPanel } from './TradeEntryPanel'
import { stopFields, type ProtectionDefaults } from './trade-entry-model'

export function TradeEntryDefaults({ account, defaults, save, close }: {
  account: TradeSnapshot; defaults: ProtectionDefaults; save: (defaults: ProtectionDefaults) => boolean; close: () => void
}) {
  const [values, setValues] = useState({
    sl: { unit: defaults.sl.unit, amount: String(defaults.sl.amount) },
    tp: { unit: defaults.tp.unit, amount: String(defaults.tp.amount) },
  })
  const [failed, setFailed] = useState(false)
  const sl = Number(values.sl.amount), tp = Number(values.tp.amount)
  const valid = [sl, tp].every(amount => Number.isFinite(amount) && amount >= 0)
  return <TradeEntryPanel title="Strategy for new orders" close={close}>
    <small>{account.server} · {account.currency}. Leave an amount at 0 to turn it off.</small>
    {stopFields.map(field => {
      const value = values[field]
      const label = field === 'sl' ? 'Maximum Loss (SL)' : 'Maximum Profit (TP)'
      return <div key={field} className="trade-entry-protection">
        <label>{label}<input type="number" min="0" step="any" value={value.amount}
          onChange={event => setValues({ ...values, [field]: { ...value, amount: event.target.value } })} /></label>
        <ProtectionUnit label={`${field.toUpperCase()} units`} unit={value.unit} cashAvailable={!!accountUnitsPerUsd(account.currency)}
          change={unit => {
            const factor = cashUnitFactor(value.unit, unit)
            const amount = factor === 1 || !value.amount ? value.amount : String(Number((Number(value.amount) * factor).toPrecision(12)))
            setValues({ ...values, [field]: { unit, amount } })
          }} />
      </div>
    })}
    {failed && <small role="status">Could not save the Strategy defaults.</small>}
    <footer><button type="button" onClick={close}>Cancel</button>
      <button type="button" disabled={!valid} onClick={() => {
        if (save({ sl: { unit: values.sl.unit, amount: sl }, tp: { unit: values.tp.unit, amount: tp } })) close()
        else setFailed(true)
      }}>Save defaults</button></footer>
  </TradeEntryPanel>
}
