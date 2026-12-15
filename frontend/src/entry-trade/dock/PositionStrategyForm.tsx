import { useCallback, useLayoutEffect, useMemo, useState } from 'react'
import { defaultPaperStrategy } from '../../market-data/candlestick-chart/paper-strategy'
import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import type { TradeChartDraft, TradePriceField, TradePricePreview } from '../contracts/entry-trade-types'
import { LiveStrategyForm } from './LiveStrategyEditor'
import { accountUnitsPerUsd, isTradePriceAligned, seedTradeStop, stopCashLabel, tradeCash, type StopField } from './trade-stop-units'
import type { Position, PositionStrategyEdit, TradeSnapshot } from './use-mt5-trading'

const chartFields = { sl: 'slPrice', tp: 'tpPrice' } as const

export function PositionStrategyForm({ position, account, timeframe, blocked, close, save, onChartDraft }: {
  position: Position; account: TradeSnapshot | null; timeframe: ChartTimeframe; blocked: boolean; close: () => void
  save: (request: PositionStrategyEdit) => Promise<string | undefined>; onChartDraft: (draft: TradeChartDraft | null) => void
}) {
  const [original] = useState(position)
  const [levels, setLevels] = useState({ sl: original.sl, tp: original.tp })
  const [preview, setPreview] = useState<TradePricePreview | null>(null)
  const [reveal, setReveal] = useState(1)
  const { symbol, ticket, identifier, side, entry, volume, digits } = original
  const priceStep = original.price_step ?? 0
  const currency = account?.currency
  const cash = useMemo(() => tradeCash(currency, entry, volume, original), [currency, entry, volume, original])
  const quote = account?.symbol === symbol ? account.quote : null
  const onSymbol = account?.symbol === symbol
  const reference = side === 'buy' ? quote?.bid : quote?.ask
  const distance = quote?.stop_distance ?? 0
  const freezeDistance = quote?.freeze_distance ?? 0
  const stale = position.entry !== entry || position.volume !== volume || position.side !== side ||
    position.sl !== original.sl || position.tp !== original.tp || position.strategy_revision !== original.strategy_revision
  const disabled = blocked || !account?.can_trade || stale
  const changed = levels.sl !== original.sl || levels.tp !== original.tp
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
    if (field !== 'entryPrice') setLevels(previous => ({ ...previous, [field === 'slPrice' ? 'sl' : 'tp']: price }))
  }, [])
  useLayoutEffect(() => () => onChartDraft(null), [onChartDraft])
  useLayoutEffect(() => {
    onChartDraft(stale || !onSymbol ? null : { symbol, ticket, side, slPrice: levels.sl, tpPrice: levels.tp, priceStep, precision: digits,
      cash, draggable: !disabled, reveal, onPriceChange: move, onPreview: setPreview })
  }, [onChartDraft, stale, onSymbol, symbol, ticket, side, levels, priceStep, digits, cash, disabled, reveal, move])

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
    const moveInFavor = (price - (stale ? position.entry : entry)) * (side === 'buy' ? 1 : -1)
    const estimate = stopCashLabel(price, stale ? position.side : side, priceStep,
      stale ? tradeCash(currency, position.entry, position.volume, position) : cash)
    return <div key={field} className="mt5-strategy-level">
      <strong>{field === 'tp' ? 'Max profit' : price && moveInFavor > 0 ? 'Locks in profit' : 'Max loss'}</strong>
      <span aria-label={`${name} price`}>{price ? price.toFixed(digits) : '—'}</span>
      {estimate && <span title="Estimated P/L at this price before trading costs">{estimate}</span>}
      {price ? <button type="button" disabled={disabled || !!preview} onClick={() => move(chartFields[field], 0)}>Remove {name}</button>
        : <button type="button" disabled={disabled || !quote?.fresh || !priceStep || !!preview} onClick={() => add(field)}>Add {name}</button>}
    </div>
  }

  const units = accountUnitsPerUsd(currency)
  const strategy = original.strategy
  const status = stale ? 'Position changed in MT5. Reopen Strategy to review the latest levels and size.'
    : !account?.can_trade ? account?.trade_block
      : changed && !quote?.fresh ? 'Waiting for a fresh MT5 quote.'
        : changed && !valid ? 'Move the level to a valid price outside the broker’s minimum distance.' : position.strategy_status
  return <>
    <strong>{symbol} #{ticket} · {position.volume} lots</strong>
    <div className="mt5-strategy-levels">{(['sl', 'tp'] as const).map(level)}</div>
    {!!(levels.sl || levels.tp) && !stale && <button type="button" disabled={!!preview}
      onClick={() => setReveal(value => value + 1)}>Fit levels on chart</button>}
    <LiveStrategyForm position settings={strategy?.settings ?? defaultPaperStrategy} timeframe={strategy?.chartTimeframe ?? timeframe}
      paused={strategy?.slPaused} status={status} centAccount={units === 100} cashAvailable={!!units && !!cash}
      close={close} saveDisabled={disabled || !!preview || (changed && (!quote?.fresh || !valid))}
      save={next => account ? save({ request_id: crypto.randomUUID(), login: account.login, server: account.server, symbol,
        ticket, identifier, ...levels, previous_sl: original.sl, previous_tp: original.tp,
        strategy_revision: original.strategy_revision ?? 0, strategy: next, position_basis: { entry, volume, side } })
        : Promise.resolve('Waiting for MT5 position data.')} />
  </>
}
