import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { TradeChartDraft, TradeMilestoneField, TradeMilestoneGuides, TradeMilestoneLadder, TradePriceField, TradePricePreview } from '../contracts/entry-trade-types'
import { accountUnitsPerUsd, cashStopsAvailable, liveStopLabels, seedTradeStop, strategyLevelAmount, strategyLevelFromAmount,
  tradeCash, type StopBasis, type StopField } from '../dock/trade-stop-units'
import { ProtectionUnit, TradeEntryPanel } from './TradeEntryPanel'
import { formatProtectionAmount, signedMove, stopFields, type Protection, type ProtectionPreferences, type Side } from './trade-entry-model'

const chartFields = { sl: 'slPrice', tp: 'tpPrice' } as const

export function TradeProtectionPanel({ title, currency, entry, entryLabel, protectionLineWidth, basis, ticket, levels, preferences, reference, distance, locked,
  error, status, canSave, saveLabel, guides, entryControl, sideAtEntry, onEntryMove, onLevelMove, onPreferencesChange,
  onChartDraft, save, close, milestones, maExit, maTouch, rollover, ladder, milestoneGuides, onMilestoneMove }: {
  title: string; currency: string; entry?: number; entryLabel?: string; basis: StopBasis | null; ticket?: string
  protectionLineWidth?: TradeChartDraft['protectionLineWidth']
  levels: Protection; preferences: ProtectionPreferences; reference: number; distance: number; locked: boolean
  error?: string; status?: ReactNode; canSave: boolean; saveLabel: string; guides?: Protection
  entryControl?: (preview: number | undefined) => ReactNode; sideAtEntry?: (price: number) => Side; onEntryMove?: (price: number) => void
  onLevelMove: (field: StopField, price: number) => void; onPreferencesChange: (preferences: ProtectionPreferences) => void
  onChartDraft: (draft: TradeChartDraft | null) => void; save: () => void; close: () => void
  milestones?: ReactNode; maExit?: ReactNode; maTouch?: ReactNode; rollover?: ReactNode; ladder?: TradeMilestoneLadder
  milestoneGuides?: TradeMilestoneGuides; onMilestoneMove?: (field: TradeMilestoneField, price: number) => void
}) {
  const [inputs, setInputs] = useState<Partial<Record<StopField, { text: string; invalid: boolean; volume: number }>>>({})
  const [preview, setPreview] = useState<TradePricePreview | null>(null)
  const [milestoneDragging, setMilestoneDragging] = useState(false)
  const [reveal, setReveal] = useState(guides ? 1 : 0)
  const [offscreen, setOffscreen] = useState<readonly TradePriceField[]>([])
  const unitsPerUsd = accountUnitsPerUsd(currency)
  const digits = basis?.format.digits ?? 0
  const step = basis?.format.price_step ?? 0
  const symbol = basis?.symbol, side = basis?.side
  const basisEntry = basis?.entry ?? 0, volume = basis?.volume ?? 0
  const profit = basis?.format.tick_profit, loss = basis?.format.tick_loss
  const previewEntry = preview?.field === 'entryPrice' ? preview.price : undefined
  const amountBasis = basis && previewEntry !== undefined
    ? { ...basis, entry: previewEntry, side: sideAtEntry?.(previewEntry) ?? basis.side } : basis
  const chartSide = amountBasis?.side
  const cashEntry = amountBasis?.entry ?? 0
  const cash = useMemo(() => tradeCash(currency, cashEntry, volume, {
    digits, price_step: step, tick_profit: profit, tick_loss: loss,
  }), [currency, cashEntry, volume, digits, step, profit, loss])
  const cashAvailable = !!unitsPerUsd && cashStopsAvailable(basis?.format)
  const invalid = stopFields.some(field => inputs[field]?.invalid)
  const actions = useRef({ onLevelMove, onEntryMove, onMilestoneMove })
  useLayoutEffect(() => { actions.current = { onLevelMove, onEntryMove, onMilestoneMove } }, [onLevelMove, onEntryMove, onMilestoneMove])
  const moveMilestone = useCallback((field: TradeMilestoneField, price: number) => actions.current.onMilestoneMove?.(field, price), [])
  const move = useCallback((field: StopField, price: number) => {
    actions.current.onLevelMove(field, price)
    setInputs(previous => ({ ...previous, [field]: undefined }))
  }, [])
  const moveChart = useCallback((field: TradePriceField, price: number) => {
    if (field === 'entryPrice') {
      actions.current.onEntryMove?.(price)
      setInputs({})
    } else move(field === 'slPrice' ? 'sl' : 'tp', price)
  }, [move])
  const { sl, tp } = levels
  const stopLabel = sl > 0 && sl === cashEntry ? 'Breakeven (SL)' : liveStopLabels.sl
  const guide = (field: StopField) => guides && !(levels[field] > 0) ? preferences.offPrices?.[field] ?? guides[field] : undefined
  const slGuide = guide('sl'), tpGuide = guide('tp')
  const updateOffscreen = useCallback((fields: readonly TradePriceField[]) => {
    setOffscreen(previous => previous.length === fields.length && previous.every((field, index) => field === fields[index])
      ? previous : fields)
  }, [])

  useLayoutEffect(() => () => onChartDraft(null), [onChartDraft])
  useLayoutEffect(() => {
    onChartDraft(symbol && chartSide && step > 0 ? {
      entryPrice: entry, entryLabel, entryLineWidth: 3, protectionLineWidth, ticket, symbol, side: chartSide, precision: digits, priceStep: step,
      slPrice: sl, tpPrice: tp, slGuide, tpGuide, stopLabels: { ...liveStopLabels, sl: stopLabel }, cash, draggable: !locked, reveal,
      onPriceChange: moveChart, onPreview: setPreview, onOffscreenLevels: updateOffscreen, milestoneLadder: ladder,
      milestoneGuides: milestoneGuides && { ...milestoneGuides, onMove: moveMilestone }, onMilestoneDrag: setMilestoneDragging,
    } : null)
  }, [onChartDraft, symbol, chartSide, step, entry, entryLabel, protectionLineWidth, ticket, digits, sl, tp, slGuide, tpGuide, stopLabel, cash, locked,
    reveal, moveChart, updateOffscreen, ladder, milestoneGuides, moveMilestone])

  return <TradeEntryPanel title={title} close={close} movable>
    {entryControl?.(previewEntry)}
    {stopFields.map(field => {
      const unit = preferences[field]
      const price = preview?.field === chartFields[field] ? preview.price : levels[field]
      const active = levels[field] !== 0
      const restored = preferences.offPrices?.[field] ?? 0
      const displayPrice = price !== 0 ? price : restored
      const enabled = basisEntry > 0 && !locked && !preview
      const hasPrice = Number.isFinite(price) && price > 0
      const breakeven = displayPrice > 0 && displayPrice === amountBasis?.entry
      const locksProfit = entry === undefined && field === 'sl' && displayPrice > 0 && side && signedMove(displayPrice, basisEntry, side) > 0
      const amount = breakeven ? '0' : amountBasis && displayPrice > 0 ? strategyLevelAmount(displayPrice, unit, amountBasis, unitsPerUsd) : ''
      const shownAmount = amount === '' ? '' : formatProtectionAmount(Number(amount), unit)
      const missingCash = unit !== 'pips' && (!cashAvailable || volume <= 0)
      const input = inputs[field]
      const inputText = input && (input.invalid || unit === 'pips' || input.volume === volume) ? input.text : undefined
      const estimateChanged = !!(amount && inputText && !input?.invalid && Math.abs(Number(inputText) - Number(amount)) > 1e-8)
      return <div className="trade-entry-protection" key={field}>
        <label>{liveStopLabels[field]}<input type="number" step="any"
          placeholder={active ? '—' : 'Off'} aria-invalid={input?.invalid || undefined}
          disabled={!enabled || !active || missingCash}
          value={previewEntry !== undefined || preview?.field === chartFields[field] ? shownAmount : inputText ?? shownAmount}
          onBlur={() => {
            if (!input?.invalid) setInputs(previous => ({ ...previous, [field]: undefined }))
          }}
          onChange={event => {
            if (!basis) return
            const text = event.target.value
            const badInput = event.target.validity.badInput
            const isBreakeven = Number(text) === 0
            const next = isBreakeven ? basis.entry : strategyLevelFromAmount(Number(text), unit, basis, unitsPerUsd)
            const accepted = !badInput && text !== '' && Number.isFinite(next) && (isBreakeven || next !== basis.entry)
            if (accepted) onLevelMove(field, next)
            setInputs(previous => ({ ...previous, [field]: { text, invalid: !accepted, volume } }))
          }} /></label>
        <ProtectionUnit label={`${field.toUpperCase()} units`} unit={unit} cashAvailable={cashAvailable} disabled={!enabled}
          change={value => {
            onPreferencesChange({ ...preferences, [field]: value })
            setInputs(previous => ({ ...previous, [field]: undefined }))
          }} />
        <button type="button" disabled={!enabled || (!active && !restored && !reference)}
          aria-label={`Turn ${field.toUpperCase()} ${active ? 'off' : 'on'}`}
          onClick={() => {
            if (active) {
              if (hasPrice) onPreferencesChange({ ...preferences, offPrices: { ...preferences.offPrices, [field]: price } })
              move(field, 0)
            } else if (basis) {
              const next = restored || guide(field) || seedTradeStop(field, basis.side, reference, basis.symbol, step, digits, distance)
              if (next > 0) {
                move(field, next)
                setReveal(value => value + 1)
              }
            }
          }}>{field.toUpperCase()} {active ? 'On' : 'Off'}</button>
        <small>{hasPrice ? price.toFixed(digits) : '—'}
          {active && breakeven && ' · Breakeven'}
          {active && locksProfit && ' · Locks in profit'}
          {estimateChanged && ` · Est. ${shownAmount} ${unit === 'usd' ? 'USD' : unit === 'cnt' ? 'CNT' : 'pips'}`}
          {missingCash && ' · Cash estimate unavailable'}
          {offscreen.includes(chartFields[field]) && ' · Off-screen'}
        </small>
      </div>
    })}
    {milestones}
    {maExit}
    {maTouch}
    {rollover}
    {(invalid || error) && <small role="status">{invalid ? 'Enter a valid SL or TP amount.' : error}</small>}
    {status}
    <footer>
      <button type="button" disabled={!!preview || milestoneDragging || !basis ||
        !(entry || levels.sl || levels.tp || slGuide || tpGuide || ladder?.bands.length || ladder?.armedStop || milestoneGuides?.levels.length)}
        onClick={() => setReveal(value => value + 1)}>Fit levels on chart</button>
      <button type="button" onClick={close}>Cancel</button>
      <button type="button" disabled={locked || !!preview || milestoneDragging || invalid || !!error || !canSave} onClick={save}>{saveLabel}</button>
    </footer>
  </TradeEntryPanel>
}
