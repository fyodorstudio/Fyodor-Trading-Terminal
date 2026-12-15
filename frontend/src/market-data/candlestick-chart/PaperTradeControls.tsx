import { useRef, useState } from 'react'
import type { TradeChartDraft } from '../../entry-trade/contracts/entry-trade-types'
import { seedTradeStop, snapTradePrice, type StopField } from '../../entry-trade/dock/trade-stop-units'
import { ManualReplayTradeTable } from './ManualReplayTradeTable'
import { PaperOrderEditor } from './PaperOrderEditor'
import { paperActiveStop, type ManualReplayTrade } from './manual-replay-trades'
import type { WorkingPaperLimit } from './paper-limit-orders'
import { validPaperLevels, type useManualReplayTrades } from './use-manual-replay-trades'

const oneClickKey = 'fyodor.paper-trade.one-click.v1'
type Edit = { kind: 'position'; trade: ManualReplayTrade } | { kind: 'limit'; limit: WorkingPaperLimit }
type OrderType = 'market' | 'buy-limit' | 'sell-limit'

export function PaperTradeControls({ manual, precision, formatTime, onPickTrade, onShowEntry, onSelectLevels, onChartDraft, onEditStart }: {
  manual: ReturnType<typeof useManualReplayTrades>; precision: number; formatTime: (time: number) => string
  onPickTrade: (side: ManualReplayTrade['side'], comment: string) => void
  onShowEntry: (trade: ManualReplayTrade) => boolean
  onSelectLevels: (id: number, show: boolean) => void
  onChartDraft: (draft: TradeChartDraft | null) => void
  onEditStart: () => void
}) {
  const [orderType, setOrderType] = useState<OrderType>('market')
  const [comment, setComment] = useState('')
  const [editing, setEditing] = useState<Edit>()
  const editTrigger = useRef<HTMLButtonElement>(null)
  const [marketReview, setMarketReview] = useState<ManualReplayTrade['side']>()
  const [notice, setNotice] = useState('')
  const [lastChartLevels, setLastChartLevels] = useState(manual.expanded)
  if (lastChartLevels !== manual.expanded) {
    setLastChartLevels(manual.expanded)
    if (manual.expanded?.size) {
      setEditing(undefined)
      setOrderType('market')
      setMarketReview(undefined)
    }
  }
  const [oneClick, setOneClick] = useState(() => {
    try { return localStorage.getItem(oneClickKey) === 'true' } catch { return false }
  })
  const limitSide = orderType === 'buy-limit' ? 'long' : 'short'
  const activePosition = editing?.kind === 'position' ? editing.trade : undefined
  const activeLimit = editing?.kind === 'limit' ? editing.limit : undefined
  if ((activePosition && !manual.trades.some(trade => trade.id === activePosition.id && !trade.exit)) ||
    (activeLimit && !manual.workingLimits.some(limit => limit.id === activeLimit.id))) setEditing(undefined)
  const editorProps = {
    symbol: manual.symbol, priceStep: manual.priceStep, precision, reference: manual.markPrice, onChartDraft, oneClick,
    lots: manual.lots, usd: manual.usd,
  }
  const closeEdit = () => {
    editTrigger.current?.focus()
    setEditing(undefined)
  }
  const pick = (side: ManualReplayTrade['side']) => {
    setMarketReview(undefined)
    onPickTrade(side, comment)
  }
  const market = (side: ManualReplayTrade['side']) => {
    if (manual.picking === side) manual.cancelPicking()
    else if (oneClick) pick(side)
    else setMarketReview(side)
  }
  const edit = (next: Edit, trigger: HTMLButtonElement) => {
    if (trigger === editTrigger.current && editing) {
      closeEdit()
      return
    }
    editTrigger.current = trigger
    onEditStart()
    setMarketReview(undefined)
    setNotice('')
    setOrderType('market')
    setEditing(next)
  }
  const seeded = manual.markPrice === undefined ? undefined : snapTradePrice(
    manual.markPrice + manual.priceStep * (limitSide === 'long' ? -10 : 10), manual.priceStep, precision)
  const chartLevelsId = !editing && orderType === 'market' ? manual.expanded?.values().next().value : undefined

  function selectLevels(trade: ManualReplayTrade) {
    const open = chartLevelsId !== trade.id
    if (open) {
      onEditStart()
      setNotice(onShowEntry(trade) ? '' : 'The entry candle is unavailable in this chart.')
    }
    onSelectLevels(trade.id, open)
  }

  function addLevel(trade: ManualReplayTrade, field: StopField) {
    if (!manual.markPrice || manual.priceStep <= 0) return
    const price = seedTradeStop(field, trade.side === 'long' ? 'buy' : 'sell', manual.markPrice, manual.symbol, manual.priceStep, precision, 0)
    if (price <= 0) return
    manual.startLadderEdit()
    manual.editLadder(trade, field === 'sl' ? 'max-stop' : 'max-target', price)
    onSelectLevels(trade.id, true)
  }

  const rowEditor = activePosition ? <PaperOrderEditor key={'trade-' + activePosition.id} {...editorProps} side={activePosition.side}
    ticket={activePosition.id} basePrice={activePosition.entry.price} lots={activePosition.lots} usd={activePosition.usd}
    initial={{ sl: paperActiveStop(activePosition), tp: activePosition.takeProfit }} limit={false} close={closeEdit}
    validate={levels => manual.markPrice !== undefined && validPaperLevels(activePosition.side, manual.markPrice, levels, manual.priceStep)}
    submit={levels => {
      if (!manual.editStops(activePosition.id, levels)) return false
      closeEdit()
      return true
    }} /> : activeLimit ? <PaperOrderEditor key={'limit-' + activeLimit.id} {...editorProps} side={activeLimit.side}
    ticket={activeLimit.id} lots={activeLimit.lots} usd={activeLimit.usd} initial={{ entryPrice: activeLimit.price, ...activeLimit.levels }} limit
    close={closeEdit} validate={({ entryPrice, ...levels }) => manual.limitValid(activeLimit.side, entryPrice ?? 0, levels)}
    submit={({ entryPrice, ...levels }) => {
      if (!manual.editLimit(activeLimit.id, entryPrice ?? 0, levels)) return false
      closeEdit()
      return true
    }} /> : null

  return <>
    <div className="replay-trade-controls" role="group" aria-label={manual.mode === 'live' ? 'Live paper trade' : 'Manual replay trade'}>
      {orderType === 'market' && <>
        <button type="button" data-side="long" disabled={!manual.canEnter || !!marketReview || !!editing} aria-pressed={manual.picking === 'long'}
          onClick={() => market('long')}>Long</button>
        <button type="button" data-side="short" disabled={!manual.canEnter || !!marketReview || !!editing} aria-pressed={manual.picking === 'short'}
          onClick={() => market('short')}>Short</button>
      </>}
      <label>Lots <input type="number" min={manual.lotQuote?.volume_min ?? Number.EPSILON} max={manual.lotQuote?.volume_max}
        step={manual.lotQuote?.volume_step ?? 'any'} value={Number.isNaN(manual.lots) ? '' : manual.lots}
        aria-invalid={!manual.validLots} disabled={!!editing || !!marketReview || !!manual.picking}
        onChange={event => manual.setLots(event.target.valueAsNumber)} /></label>
      <label>Order <select value={orderType} disabled={!!editing || !!marketReview}
        onChange={event => { onEditStart(); setOrderType(event.target.value as OrderType) }}>
        <option value="market">Market</option><option value="buy-limit">Buy Limit</option><option value="sell-limit">Sell Limit</option>
      </select></label>
      <label>Comment <input className="paper-order-comment" value={comment} maxLength={31}
        disabled={!!marketReview || !!manual.picking || !!editing} onChange={event => setComment(event.target.value)} /></label>
      <label className="paper-one-click"><input type="checkbox" checked={oneClick} onChange={event => {
        const enabled = event.target.checked
        setOneClick(enabled)
        setMarketReview(undefined)
        try { localStorage.setItem(oneClickKey, String(enabled)) } catch { /* Keep the current selection for this session. */ }
      }} />One-click trading</label>
      {manual.picking && <small role="status">{manual.error ??
        'Click ' + (manual.mode === 'live' ? 'a completed candle' : 'a candle') + ' to enter ' + manual.picking + ' · Esc to cancel'}</small>}
    </div>
    {marketReview && <div className="replay-trade-controls" role="group" aria-label="Confirm paper market order">
      <strong>{marketReview === 'long' ? 'Long' : 'Short'} {manual.lots} lots · {manual.symbol}</strong>
      <button type="button" disabled={!manual.canEnter} onClick={() => pick(marketReview)}>Choose entry candle</button>
      <button type="button" onClick={() => setMarketReview(undefined)}>Cancel review</button>
    </div>}
    {!editing && orderType !== 'market' && <PaperOrderEditor key={orderType} {...editorProps} side={limitSide}
      initial={{ entryPrice: seeded }} limit unavailable={!manual.canEnter}
      validate={({ entryPrice, ...levels }) => manual.limitValid(limitSide, entryPrice ?? 0, levels)}
      submit={({ entryPrice, ...levels }) => {
        if (!manual.placeLimit(limitSide, entryPrice ?? 0, levels, comment)) return false
        setOrderType('market')
        return true
      }} />}
    {notice && <small role="status">{notice}</small>}
    {(manual.trades.length > 0 || manual.workingLimits.length > 0) && <ManualReplayTradeTable {...manual} precision={precision} formatTime={formatTime}
      editor={editing && { kind: editing.kind, id: editing.kind === 'position' ? editing.trade.id : editing.limit.id, content: rowEditor }}
      chartLevelsId={chartLevelsId} onChartLevels={selectLevels} onAddLevel={addLevel}
      onEditTrade={(trade, trigger) => edit({ kind: 'position', trade }, trigger)}
      onEditLimit={(limit, trigger) => edit({ kind: 'limit', limit }, trigger)}
      onShowEntry={trade => setNotice(onShowEntry(trade) ? '' : 'The entry candle is unavailable in this chart.')} />}
  </>
}
