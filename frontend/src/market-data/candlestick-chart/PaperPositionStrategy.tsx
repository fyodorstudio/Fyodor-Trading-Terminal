import { useCallback, useLayoutEffect, useMemo, useState } from 'react'
import type { TradeChartDraft, TradePriceField, TradePricePreview } from '../../entry-trade/contracts/entry-trade-types'
import { seedTradeStop, strategyLevelAmount, strategyLevelFromAmount, tradeCash, type StopBasis, type StopField } from '../../entry-trade/dock/trade-stop-units'
import { paperActiveStop, type ManualReplayTrade, type PaperLevels, type PaperLevelUnits } from './manual-replay-trades'
import { StrategyUnitSelect } from './PaperStrategyForm'
import type { StrategyUnit } from './paper-strategy'
import { validPaperLevels } from './use-manual-replay-trades'

const fields = { sl: 'slPrice', tp: 'tpPrice' } as const

export function PaperPositionStrategy({ trade, symbol, precision, priceStep, reference, onChartDraft, apply, close }: {
  trade: ManualReplayTrade; symbol: string; precision: number; priceStep: number; reference?: number
  onChartDraft: (draft: TradeChartDraft | null) => void; apply: (levels: PaperLevels, units?: PaperLevelUnits) => boolean; close: () => void
}) {
  const current = { sl: paperActiveStop(trade) ?? 0, tp: trade.takeProfit ?? 0 }
  const [original] = useState(current)
  const [levels, setLevels] = useState(original)
  const [inputs, setInputs] = useState<Partial<Record<StopField, string>>>({})
  const [initialUnits] = useState<Record<StopField, StrategyUnit>>({
    sl: trade.usd ? trade.measurement?.stopUnit ?? 'pips' : 'pips', tp: trade.usd ? trade.measurement?.targetUnit ?? 'pips' : 'pips',
  })
  const [units, setUnits] = useState(initialUnits)
  const [preview, setPreview] = useState<TradePricePreview | null>(null)
  const [reveal, setReveal] = useState(1)
  const side = trade.side === 'long' ? 'buy' : 'sell'
  const { lots, usd } = trade
  const entry = trade.entry.price
  const basis = useMemo<StopBasis>(() => ({ entry, volume: lots, symbol, side,
    format: { digits: precision, price_step: priceStep, tick_profit: usd?.profit, tick_loss: usd?.loss } }),
  [entry, lots, symbol, side, precision, priceStep, usd])
  const cash = useMemo(() => tradeCash('USD', entry, lots, basis.format), [entry, lots, basis])
  const stale = current.sl !== original.sl || current.tp !== original.tp
  const changes = { sl: levels.sl === original.sl ? undefined : levels.sl, tp: levels.tp === original.tp ? undefined : levels.tp }
  const valid = reference !== undefined && validPaperLevels(trade.side, reference, changes, priceStep)
  const unitsChanged = units.sl !== initialUnits.sl || units.tp !== initialUnits.tp
  const changed = changes.sl !== undefined || changes.tp !== undefined || unitsChanged
  const draggable = reference !== undefined

  const move = useCallback((field: TradePriceField, price: number) => {
    if (field === 'entryPrice') return
    const key = field === 'slPrice' ? 'sl' : 'tp'
    setInputs(current => ({ ...current, [key]: undefined }))
    setLevels(current => ({ ...current, [key]: price }))
  }, [])

  useLayoutEffect(() => () => onChartDraft(null), [onChartDraft])
  useLayoutEffect(() => {
    onChartDraft(stale ? null : { symbol, side, ticket: String(trade.id), slPrice: levels.sl, tpPrice: levels.tp,
      priceStep, precision, cash, draggable, reveal, onPriceChange: move, onPreview: setPreview })
  }, [onChartDraft, stale, symbol, side, trade.id, levels, priceStep, precision, cash, draggable, reveal, move])

  function setLevel(field: StopField, amount: string) {
    const price = amount === '' ? NaN : strategyLevelFromAmount(Number(amount), units[field], basis, 1)
    setInputs(current => ({ ...current, [field]: amount }))
    setLevels(current => ({ ...current, [field]: price }))
  }

  return <div className="replay-strategy">
    <strong>Strategy for paper trade #{trade.id}</strong>
    <div className="replay-strategy-columns">
      {([['sl', 'SL'], ['tp', 'TP']] as const).map(([field, name]) => {
        const price = preview?.field === fields[field] ? preview.price : levels[field]
        const displayed = preview?.field === fields[field] ? undefined : inputs[field]
        return <fieldset className="replay-strategy-group" key={field} disabled={stale || !!preview}>
          <legend>{name}</legend>
          <div className="paper-strategy-fields">
            <label>{name} amount<input type="number" step="any" placeholder="Off" data-popover-focus={field === 'sl' || undefined}
              aria-invalid={!Number.isFinite(levels[field]) || undefined} value={displayed ?? strategyLevelAmount(price, units[field], basis, 1)}
              onChange={event => setLevel(field, event.currentTarget.value)} /></label>
            <StrategyUnitSelect label={`${name} units`} unit={units[field]} cashAvailable={!!cash} change={unit => {
              setInputs(current => ({ ...current, [field]: undefined }))
              setUnits(current => ({ ...current, [field]: unit }))
            }} />
          </div>
          <button type="button" disabled={price === 0 && !reference} onClick={() => {
            if (price !== 0) move(fields[field], 0)
            else if (reference !== undefined) {
              const seeded = seedTradeStop(field, side, reference, symbol, priceStep, precision, 0)
              if (seeded > 0) { move(fields[field], seeded); setReveal(value => value + 1) }
            }
          }}>{price === 0 ? `Add ${name}` : `Remove ${name}`}</button>
        </fieldset>
      })}
    </div>
    <footer>
      <small role="status">{stale ? 'The trade levels changed. Reopen Strategy to review them.' : changed && !valid
        ? 'Set the stop and target on the appropriate sides of the current price.' : ''}</small>
      <button type="button" onClick={() => setReveal(value => value + 1)}>Fit levels</button>
      <button type="button" onClick={close}>Cancel</button>
      <button type="button" disabled={!changed || !valid || stale || !!preview} onClick={() => {
        if (apply(changes, unitsChanged ? { stopUnit: units.sl, targetUnit: units.tp } : undefined)) close()
      }}>Apply</button>
    </footer>
  </div>
}
