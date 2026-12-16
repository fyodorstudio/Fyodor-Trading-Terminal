import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { TradeChartDraft, TradePriceField, TradePricePreview } from '../contracts/entry-trade-types'
import { accountUnitsPerUsd, cashStopsAvailable, liveStopLabels, seedTradeStop, strategyLevelAmount, strategyLevelFromAmount,
  tradeCash, type StopBasis, type StopField } from '../dock/trade-stop-units'
import { ProtectionUnit, TradeEntryPanel } from './TradeEntryPanel'
import { stopFields, type Protection, type ProtectionUnits } from './trade-entry-model'

const chartFields = { sl: 'slPrice', tp: 'tpPrice' } as const

export function TradeProtectionPanel({ title, currency, entry, basis, ticket, levels, units, reference, distance, locked,
  error, status, canSave, saveLabel, seedVisible, entryControl, onEntryMove, onLevelMove, onUnitChange,
  onChartDraft, save, close }: {
  title: string; currency: string; entry?: number; basis: StopBasis | null; ticket?: string
  levels: Protection; units: ProtectionUnits; reference: number; distance: number; locked: boolean
  error?: string; status?: ReactNode; canSave: boolean; saveLabel: string; seedVisible?: boolean
  entryControl?: (preview: number | undefined) => ReactNode; onEntryMove?: (price: number) => void
  onLevelMove: (field: StopField, price: number) => boolean; onUnitChange: (field: StopField, unit: ProtectionUnits[StopField]) => void
  onChartDraft: (draft: TradeChartDraft | null) => void; save: () => void; close: () => void
}) {
  const [inputs, setInputs] = useState<Partial<Record<StopField, { text: string; invalid: boolean }>>>({})
  const [preview, setPreview] = useState<TradePricePreview | null>(null)
  const [reveal, setReveal] = useState(seedVisible ? 1 : 0)
  const unitsPerUsd = accountUnitsPerUsd(currency)
  const digits = basis?.format.digits ?? 0
  const step = basis?.format.price_step ?? 0
  const symbol = basis?.symbol, side = basis?.side
  const basisEntry = basis?.entry ?? 0, volume = basis?.volume ?? 0
  const profit = basis?.format.tick_profit, loss = basis?.format.tick_loss
  const cash = useMemo(() => tradeCash(currency, basisEntry, volume, {
    digits, price_step: step, tick_profit: profit, tick_loss: loss,
  }), [currency, basisEntry, volume, digits, step, profit, loss])
  const cashAvailable = !!unitsPerUsd && cashStopsAvailable(basis?.format)
  const invalid = stopFields.some(field => inputs[field]?.invalid)
  const actions = useRef({ onLevelMove, onEntryMove })
  useLayoutEffect(() => { actions.current = { onLevelMove, onEntryMove } }, [onLevelMove, onEntryMove])
  const move = useCallback((field: StopField, price: number) => {
    if (!actions.current.onLevelMove(field, price)) return
    setInputs(previous => ({ ...previous, [field]: undefined }))
  }, [])
  const moveChart = useCallback((field: TradePriceField, price: number) => {
    if (field === 'entryPrice') actions.current.onEntryMove?.(price)
    else move(field === 'slPrice' ? 'sl' : 'tp', price)
  }, [move])
  const { sl, tp } = levels

  useLayoutEffect(() => () => onChartDraft(null), [onChartDraft])
  useLayoutEffect(() => {
    onChartDraft(symbol && side && step > 0 ? {
      entryPrice: entry, ticket, symbol, side, precision: digits, priceStep: step,
      slPrice: sl, tpPrice: tp, stopLabels: liveStopLabels, cash, draggable: !locked, reveal,
      onPriceChange: moveChart, onPreview: setPreview,
    } : null)
  }, [onChartDraft, symbol, side, step, entry, ticket, digits, sl, tp, cash, locked, reveal, moveChart])

  return <TradeEntryPanel title={title} close={close}>
    {entryControl?.(preview?.field === 'entryPrice' ? preview.price : undefined)}
    {stopFields.map(field => {
      const label = liveStopLabels[field]
      const unit = units[field]
      const price = preview?.field === chartFields[field] ? preview.price : levels[field]
      const enabled = Boolean(basis) && !locked && !preview
      const hasPrice = Number.isFinite(price) && price > 0
      const sign = entry !== undefined && field === 'sl' ? -1 : 1
      const signed = basis ? strategyLevelAmount(price, unit, basis, unitsPerUsd) : ''
      const amount = signed === '' ? '' : String(Number(signed) * sign)
      return <div className="trade-entry-protection" key={field}>
        <label>{label}<input type="number" step="any" placeholder="Off" aria-invalid={inputs[field]?.invalid || undefined}
          disabled={!enabled || (unit !== 'pips' && !cashAvailable)}
          value={preview?.field === chartFields[field] ? amount : inputs[field]?.text ?? amount}
          onBlur={() => {
            if (!inputs[field]?.invalid) setInputs(previous => ({ ...previous, [field]: undefined }))
          }}
          onChange={event => {
            if (!basis) return
            const text = event.target.value
            const badInput = event.target.validity.badInput
            const next = text === '' || (entry !== undefined && Number(text) === 0) ? 0
              : strategyLevelFromAmount(Number(text) * sign, unit, basis, unitsPerUsd)
            const accepted = !badInput && Number.isFinite(next) && onLevelMove(field, next)
            setInputs(previous => ({ ...previous, [field]: { text, invalid: !accepted } }))
          }} /></label>
        <ProtectionUnit label={`${field.toUpperCase()} units`} unit={unit} cashAvailable={cashAvailable} disabled={!enabled}
          change={value => {
            onUnitChange(field, value)
            setInputs(previous => ({ ...previous, [field]: undefined }))
          }} />
        <button type="button" disabled={!enabled || (!hasPrice && !reference)}
          onClick={() => {
            if (price !== 0 || inputs[field]?.text) move(field, 0)
            else if (basis) {
              const next = seedTradeStop(field, basis.side, reference, basis.symbol, step, digits, distance)
              if (next > 0) {
                move(field, next)
                setReveal(value => value + 1)
              }
            }
          }}>{price !== 0 || inputs[field]?.text ? 'Remove' : 'Add'} {field.toUpperCase()}</button>
        <small>{hasPrice ? price.toFixed(digits) : '—'}</small>
      </div>
    })}
    {(invalid || error) && <small role="status">{invalid ? 'Enter a valid SL or TP amount.' : error}</small>}
    {status}
    <footer>
      <button type="button" disabled={!!preview || !basis || !(entry || levels.sl || levels.tp)}
        onClick={() => setReveal(value => value + 1)}>Fit levels on chart</button>
      <button type="button" onClick={close}>Cancel</button>
      <button type="button" disabled={locked || !!preview || invalid || !!error || !canSave} onClick={save}>{saveLabel}</button>
    </footer>
  </TradeEntryPanel>
}
