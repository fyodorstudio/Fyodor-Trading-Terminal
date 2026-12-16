import { useCallback, useLayoutEffect, useMemo, useState } from 'react'
import { changeStrategyStopUnit, defaultPaperStrategy } from '../../market-data/candlestick-chart/paper-strategy'
import { StrategyUnitSelect } from '../../market-data/candlestick-chart/PaperStrategyForm'
import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import { getPipMultiplier, type TradeChartDraft, type TradeMilestone, type TradePriceField, type TradePricePreview } from '../contracts/entry-trade-types'
import { LiveStrategyForm } from './LiveStrategyEditor'
import { accountUnitsPerUsd, convertStrategyAmount, isTradePriceAligned, liveStopLabels, seedTradeStop, snapTradePrice, stopCashLabel, strategyCashScale,
  strategyLevelAmount, strategyLevelFromAmount, tradeCash, type StopBasis, type StopField } from './trade-stop-units'
import type { Position, PositionStrategyEdit, TradeSnapshot } from './use-mt5-trading'

const chartFields = { sl: 'slPrice', tp: 'tpPrice' } as const

export function PositionStrategyForm({ position, account, timeframe, blocked, close, dismiss, save, onChartDraft }: {
  position: Position; account: TradeSnapshot | null; timeframe: ChartTimeframe; blocked: boolean; close: () => void
  dismiss: () => void
  save: (request: PositionStrategyEdit) => Promise<string | undefined>; onChartDraft: (draft: TradeChartDraft | null) => void
}) {
  const [original] = useState(position)
  const initialSettings = original.strategy?.settings ?? defaultPaperStrategy
  const [settings, setSettings] = useState(initialSettings)
  const [levels, setLevels] = useState({ sl: original.sl, tp: original.tp })
  const [inputs, setInputs] = useState<Partial<Record<StopField, string>>>({})
  const [preview, setPreview] = useState<TradePricePreview | null>(null)
  const [reveal, setReveal] = useState(0)
  const { symbol, ticket, identifier, side, entry, volume, digits } = original
  const priceStep = original.price_step ?? 0
  const currency = account?.currency
  const cash = useMemo(() => tradeCash(currency, entry, volume, original), [currency, entry, volume, original])
  const units = accountUnitsPerUsd(currency)
  const cashAvailable = !!units && !!cash
  const stopUnit = settings.stop.unit
  const targetUnit = settings.target.unit
  const basis = useMemo<StopBasis>(() => ({ entry, volume, symbol, side, format: original, allowSigned: true }),
    [entry, volume, symbol, side, original])
  const signedAmount = useCallback((price: number) => Number(strategyLevelAmount(price, stopUnit, basis, units)), [stopUnit, basis, units])
  const signedPrice = useCallback((amount: number) => {
    const tick = amount < 0 ? cash?.loss : cash?.profit
    const distance = stopUnit === 'pips' ? amount / getPipMultiplier(symbol, digits)
      : amount * strategyCashScale(stopUnit, units) * priceStep / (volume * (tick ?? NaN))
    return entry + (side === 'buy' ? distance : -distance)
  }, [stopUnit, cash, units, priceStep, volume, symbol, digits, entry, side])
  const trail = settings.trail.milestones
  const observed = position.strategy_favorable_move ?? 0
  const milestoneUnitAvailable = settings.stop.unit === 'pips' || cashAvailable
  const milestones = useMemo(() => {
    if (!trail.enabled || !milestoneUnitAvailable) return []
    const direction = side === 'buy' ? 1 : -1
    let start = entry
    return trail.levels.map((rule, index) => ({ rule, index: index + 1 }))
      .filter(({ rule }) => rule.trigger > 0 && Number.isFinite(rule.trigger) && Number.isFinite(rule.lock))
      .sort((a, b) => a.rule.trigger - b.rule.trigger).flatMap(({ rule, index }): TradeMilestone[] => {
        const trigger = signedPrice(rule.trigger)
        const stop = snapTradePrice(signedPrice(rule.lock), priceStep, digits)
        if (!Number.isFinite(trigger) || !Number.isFinite(stop) || trigger <= 0 || stop <= 0) return []
        const guide = { index, trigger, stop, start, pending: (trigger - entry) * direction > observed + Math.abs(entry) * 2e-15 }
        start = trigger
        return [guide]
      })
  }, [trail, side, entry, signedPrice, priceStep, digits, observed, milestoneUnitAvailable])
  const quote = account?.symbol === symbol ? account.quote : null
  const onSymbol = account?.symbol === symbol
  const reference = side === 'buy' ? quote?.bid : quote?.ask
  const distance = quote?.stop_distance ?? 0
  const freezeDistance = quote?.freeze_distance ?? 0
  const stale = position.entry !== entry || position.volume !== volume || position.side !== side ||
    position.sl !== original.sl || position.tp !== original.tp || position.strategy_revision !== original.strategy_revision
  const disabled = blocked || !account?.can_trade || stale
  const changed = levels.sl !== original.sl || levels.tp !== original.tp
  const amountPrice = (field: StopField, amount: string) => amount === '' ? NaN
    : strategyLevelFromAmount(Number(amount), field === 'sl' ? stopUnit : targetUnit, basis, units)
  const invalidAmount = (field: StopField) => inputs[field] !== undefined && !Number.isFinite(amountPrice(field, inputs[field]))
  const invalidInput = invalidAmount('sl') || invalidAmount('tp')
  const valid = (['sl', 'tp'] as const).every(field => {
    const price = levels[field]
    if (!price || price === original[field]) return true
    const direction = (side === 'buy') === (field === 'tp') ? 1 : -1
    const gap = (price - (reference ?? 0)) * direction
    const tolerance = 10 ** -digits / 1000
    return !!reference && isTradePriceAligned(price, priceStep) && gap > 0 && gap + tolerance >= distance
      && (!freezeDistance || gap - tolerance > freezeDistance)
  })

  const move = useCallback((field: TradePriceField, price: number) => {
    if (field === 'entryPrice') return
    const key = field === 'slPrice' ? 'sl' : 'tp'
    setInputs(previous => ({ ...previous, [key]: undefined }))
    setLevels(previous => ({ ...previous, [key]: price }))
  }, [])
  const moveMilestone = useCallback((index: number, price: number) => {
    const amount = signedAmount(price)
    if (!Number.isFinite(amount)) return
    setSettings(previous => ({ ...previous, trail: { ...previous.trail, milestones: {
      ...previous.trail.milestones, levels: previous.trail.milestones.levels.map((level, i) =>
        i === index - 1 ? { ...level, lock: Math.min(level.trigger, Number(amount.toPrecision(10))) } : level),
    } } }))
  }, [signedAmount])
  const dismissClean = !blocked && !changed && !invalidInput && settings === initialSettings ? dismiss : undefined
  useLayoutEffect(() => () => onChartDraft(null), [onChartDraft])
  useLayoutEffect(() => {
    onChartDraft(stale || !onSymbol ? null : { symbol, ticket, side, slPrice: levels.sl, tpPrice: levels.tp, priceStep, precision: digits,
      cash, stopLabels: liveStopLabels, draggable: !disabled, reveal, onPriceChange: move, onPreview: setPreview, milestones, onMilestoneChange: moveMilestone,
      onDismiss: dismissClean })
  }, [onChartDraft, stale, onSymbol, symbol, ticket, side, levels, priceStep, digits, cash, disabled, reveal, move,
    milestones, moveMilestone, dismissClean])

  function add(field: StopField) {
    if (!reference) return
    const seeded = seedTradeStop(field, side, reference, symbol, priceStep, digits, Math.max(distance, freezeDistance))
    if (seeded > 0) {
      move(chartFields[field], seeded)
      setReveal(value => value + 1)
    }
  }

  function level(field: StopField) {
    const name = field === 'sl' ? 'SL' : 'TP'
    const price = stale ? position[field] : preview?.field === chartFields[field] ? preview.price : levels[field]
    const hasLevel = !!(stale ? position[field] : levels[field])
    const moveInFavor = (price - (stale ? position.entry : entry)) * (side === 'buy' ? 1 : -1)
    const unit = field === 'sl' ? stopUnit : targetUnit
    const estimate = stopCashLabel(price, stale ? position.side : side, priceStep,
      stale ? tradeCash(currency, position.entry, position.volume, position) : cash)
    return <div key={field} className="mt5-strategy-level">
      <strong className="mt5-strategy-level-name">{liveStopLabels[field]}</strong>
      <span className="mt5-strategy-level-price" aria-label={`${name} price`}>{price ? price.toFixed(digits) : '—'}</span>
      <div className="mt5-strategy-level-amount">
        <input type="number" step="any" aria-label={`${liveStopLabels[field]} amount`} data-popover-focus={field === 'sl' || undefined}
          aria-invalid={invalidAmount(field) || undefined} disabled={disabled || !!preview || (unit !== 'pips' && !cashAvailable)}
          placeholder="Off" value={stale || preview?.field === chartFields[field] ? strategyLevelAmount(price, unit, basis, units)
            : inputs[field] ?? strategyLevelAmount(price, unit, basis, units)}
          onBlur={() => { if (!invalidAmount(field)) setInputs(previous => ({ ...previous, [field]: undefined })) }}
          onChange={event => {
            const value = event.currentTarget.value
            const price = amountPrice(field, value)
            setInputs(previous => ({ ...previous, [field]: value }))
            if (Number.isFinite(price)) setLevels(previous => ({ ...previous, [field]: price }))
          }} />
        <StrategyUnitSelect compact label={field === 'sl' ? 'SL and SL+ units' : 'TP units'} unit={unit} cashAvailable={cashAvailable}
          disabled={disabled || !!preview} change={next => {
          setInputs(previous => ({ ...previous, [field]: undefined }))
          setSettings(previous => field === 'tp' ? { ...previous, target: { ...previous.target, unit: next } }
            : changeStrategyStopUnit(previous, next, cashAvailable ? amount => convertStrategyAmount(amount, unit, next, basis, units) : undefined))
        }} />
      </div>
      <div className="mt5-strategy-level-estimate">
        <span title={estimate && `${estimate} before trading costs`}>{estimate ?? '—'}</span>
        <small>{field === 'sl' && !!price && moveInFavor >= 0 ? moveInFavor > 0 ? 'Locks in profit' : 'Break-even' : ''}</small>
      </div>
      <button className="mt5-strategy-level-action" type="button" disabled={disabled || !!preview || (!hasLevel && (!quote?.fresh || !priceStep))}
        onClick={() => hasLevel ? move(chartFields[field], 0) : add(field)}>{hasLevel ? 'Remove' : 'Add'} {name}</button>
    </div>
  }

  const strategy = original.strategy
  const status = stale ? 'Position changed in MT5. Reopen Strategy to review the latest levels and size.'
    : !account?.can_trade ? account?.trade_block
      : changed && !quote?.fresh ? 'Waiting for a fresh MT5 quote.'
        : changed && !valid ? 'Move the level to a valid price outside the broker’s minimum distance.' : position.strategy_status
  return <>
    <div className="mt5-strategy-summary">
      <strong>{symbol} #{ticket} · {position.volume} lots</strong>
      <button type="button" disabled={stale || !!preview || !(levels.sl || levels.tp || milestones.length)}
        onClick={() => setReveal(value => value + 1)}>Fit levels on chart</button>
    </div>
    <div className="mt5-strategy-levels">
      <div className="mt5-strategy-level-head" aria-hidden="true">
        <span>Level</span><span>Price</span><span>Amount</span><span>Est. P/L</span><span />
      </div>
      {(['sl', 'tp'] as const).map(level)}
    </div>
    <LiveStrategyForm position settings={settings} onDraftChange={setSettings} timeframe={strategy?.chartTimeframe ?? timeframe}
      paused={strategy?.slPaused} status={status} centAccount={units === 100} cashAvailable={cashAvailable}
      close={close} saveDisabled={disabled || !!preview || invalidInput || (changed && (!quote?.fresh || !valid))}
      save={next => account ? save({ request_id: crypto.randomUUID(), login: account.login, server: account.server, symbol,
        ticket, identifier, ...levels, previous_sl: original.sl, previous_tp: original.tp,
        strategy_revision: original.strategy_revision ?? 0, strategy: next, position_basis: { entry, volume, side } })
        : Promise.resolve('Waiting for MT5 position data.')} />
  </>
}
