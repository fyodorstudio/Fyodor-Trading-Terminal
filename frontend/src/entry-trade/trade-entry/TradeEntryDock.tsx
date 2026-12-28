import { useLayoutEffect, useMemo, useState } from 'react'
import { useDisplayClock } from '../../appearance/time-display/useDisplayClock'
import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import type { TradeChartDraft } from '../contracts/entry-trade-types'
import { accountUnitsPerUsd } from '../dock/trade-stop-units'
import { useTradeSubmission, useTradingSnapshot, type ClosedTrade, type EntryOrder, type Position, type PositionClose, type TradeSnapshot,
  type WorkingLimitCancel } from '../dock/use-mt5-trading'
import { TradeEntryDefaults } from './TradeEntryDefaults'
import { TradeEntryLimit } from './TradeEntryLimit'
import { TradeEntryPanel } from './TradeEntryPanel'
import { TradeEntryRowStrategy } from './TradeEntryRowStrategy'
import { TradeEntryTable } from './TradeEntryTable'
import { accountKey, defaultPrices, defaultsKey, forgetEntryPreferences, netPositionBasis, oneClickKey, protectionError,
  readDefaults, readHiddenTradeEntryHeader, readOneClick, rememberEntryPreferences, rowKey, sameNetPosition, settleEntryPreferences,
  tradeEntryAccountMetrics, tradeEntryHeaderFields, tradeEntryHeaderKey, volumeIsValid, writeSetting,
  type ProtectionPreferences, type Quote, type Side, type TradeEntryChartRow, type TradeEntryChartRows, type TradeEntryHeaderField, type TradeRow } from './trade-entry-model'
import { fixedStrategy, hasEntryRules, milestonePriceError, strategyWithRules } from './trade-entry-rules'
import './trade-entry.css'

type Editor = 'defaults' | 'settings' | { row: string } | { symbol: string; quote: Quote; volume: number }
type Review = EntryOrder | PositionClose | WorkingLimitCancel
type Session = ReturnType<typeof useTradeSubmission>
type ChartProps = { onChartDraft: (draft: TradeChartDraft | null) => void; onSelectSymbol: (symbol: string) => void;
  chartSelection?: { position: Position }; onShowEntry?: (row: TradeEntryChartRow) => void;
  onChartRowsChange: (trades: TradeEntryChartRows | null) => void }

export function TradeEntryDock({ symbol, timeframe, generation, terminalId, accountScope, synthetic,
  brokerLabel, expectedAccount, entryBlocked = false, entryNotice, onCancelEntry, ...chart }: ChartProps & {
  symbol: string; timeframe: ChartTimeframe; generation?: number; terminalId?: string | null; accountScope?: string; synthetic: boolean
  brokerLabel?: string | null; expectedAccount?: { server: string; login: string }; entryBlocked?: boolean
  entryNotice?: string; onCancelEntry?: () => void
}) {
  const clock = useDisplayClock()
  const { snapshot: received, error, refresh } = useTradingSnapshot(symbol, generation, terminalId)
  const snapshot = received && (!expectedAccount || (received.server === expectedAccount.server && received.login === expectedAccount.login))
    ? received : null
  const session = useTradeSubmission(refresh, terminalId, accountScope, settleEntryPreferences)
  const { positions, limits } = snapshot ?? {}
  const rows = useMemo<TradeRow[]>(() => [
    ...(positions ?? []).map(trade => ({ kind: 'position' as const, trade })),
    ...(limits ?? []).map(trade => ({ kind: 'limit' as const, trade })),
  ], [positions, limits])
  const exit = snapshot?.strategy_exit?.symbol === symbol ? snapshot.strategy_exit : null
  const confirmation = snapshot && !session.pending && session.receipt?.status === 'done' ? session.receipt.message : undefined

  return <section className="trade-entry" aria-label="Trade Entry">
    {brokerLabel && !snapshot && <div className="trade-entry-source">{
      [expectedAccount?.server ?? brokerLabel, expectedAccount && `#${expectedAccount.login}`].filter(Boolean).join(' · ')
    }</div>}
    {snapshot ? <TradeEntryAccount key={accountKey(snapshot)} account={snapshot} rows={rows} symbol={symbol} timeframe={timeframe} terminalId={terminalId}
      synthetic={synthetic} entryBlocked={entryBlocked} session={session} confirmation={confirmation} {...chart} /> : <span role="status">{
      received ? 'The MT5 account changed. Waiting for a verified account.' : generation === undefined
        ? 'Choose a connected MT5 chart to trade.' : error ?? 'Connecting to MT5…'}</span>}
    {snapshot && error && <span role="status">{error}</span>}
    {entryNotice && <div className="trade-entry-toolbar trade-entry-status">
      <span role="status">{entryNotice}</span>
      {onCancelEntry && <button type="button" onClick={onCancelEntry}>Cancel entry search</button>}
    </div>}
    {exit && <span className="trade-entry-status" role="status">
      {exit.symbol} #{exit.ticket} · {exit.reason === 'rollover' ? 'Scheduled close' : exit.reason === 'milestone' ? 'SL+ milestone'
        : exit.reason === 'ma_touch' ? `MA price touch (${exit.frame})`
          : exit.frame ? `MA crossover (${exit.frame})` : 'MA crossover'} · MT5 fill {exit.price} @ {clock.chart(exit.time * 1000, 'date-time-seconds')}
    </span>}
    {(session.pending || (session.receipt && !confirmation)) && <div className="trade-entry-toolbar trade-entry-status">
      <span role="status">{session.receipt?.message ?? 'A trade request is awaiting verification.'}</span>
      {session.pending && <button type="button" disabled={session.busy} onClick={() => { void session.check() }}>Check MT5 result</button>}
      {session.pending && session.receipt?.status === 'unknown' &&
        <button type="button" disabled={session.busy} onClick={() => {
          if (session.pending) forgetEntryPreferences(session.pending)
          session.acknowledge()
        }}>I verified in MT5</button>}
    </div>}
  </section>
}

function TradeEntryAccount({ account, rows, symbol, timeframe, terminalId, synthetic, entryBlocked, session,
  confirmation, onChartDraft, onSelectSymbol, onShowEntry, onChartRowsChange, chartSelection }: ChartProps & {
  account: TradeSnapshot; rows: TradeRow[]; symbol: string; timeframe: ChartTimeframe; terminalId?: string | null
  synthetic: boolean; entryBlocked: boolean; session: Session
  confirmation?: string
}) {
  const [defaults, setDefaults] = useState(() => readDefaults(account))
  const defaultUnits = { sl: defaults.sl.unit, tp: defaults.tp.unit }
  const [oneClick, setOneClick] = useState(() => readOneClick(account))
  const [hiddenHeader, setHiddenHeader] = useState(readHiddenTradeEntryHeader)
  const [closed, setClosed] = useState(false)
  const [closedArrows, setClosedArrows] = useState(() => new Map<string, ClosedTrade>())
  const [editor, setEditor] = useState<Editor | null>(null)
  const [review, setReview] = useState<Review | null>(null)
  const [size, setSize] = useState<{ symbol: string; value: string }>()
  const [lastSelection, setLastSelection] = useState(chartSelection)
  const closeEditor = () => setEditor(current => current === editor ? null : current)
  const pending = !!session.pending
  const canTrade = !pending && account.can_trade
  const quote = !synthetic && account.symbol === symbol ? account.quote : null
  const canEnter = canTrade && !entryBlocked && !!quote?.fresh
  const volumeText = size?.symbol === symbol ? size.value : quote ? String(quote.volume_min) : ''
  const volume = Number(volumeText)
  const volumeValid = !!quote && volumeIsValid(volume, quote)
  const selectedKey = editor && typeof editor === 'object' && 'row' in editor ? editor.row : undefined
  const selected = selectedKey ? rows.find(row => rowKey(row) === selectedKey) : undefined
  const limit = editor && typeof editor === 'object' && 'quote' in editor ? editor : undefined
  const editing = editor !== null
  const netPosition = account.netting ? account.positions.find(position => position.symbol === symbol) : undefined
  const { login, server } = account
  const currencyDigits = account.currency_digits ?? 2
  const cashDigits = Number.isInteger(currencyDigits) && currencyDigits >= 0 && currencyDigits <= 20 ? currencyDigits : 2
  const chartRows = useMemo<readonly TradeEntryChartRow[]>(() => closed && closedArrows.size
    ? [...rows, ...Array.from(closedArrows.values(), trade => ({ kind: 'closed' as const, trade }))]
    : rows, [rows, closed, closedArrows])
  useLayoutEffect(() => {
    onChartRowsChange({ login, server, rows: chartRows })
  }, [login, server, chartRows, onChartRowsChange])
  useLayoutEffect(() => () => onChartRowsChange(null), [onChartRowsChange])
  if (limit && limit.symbol !== symbol) setEditor(null)
  if (review && 'side' in review && 'volume' in review && review.symbol !== symbol) setReview(null)
  if (lastSelection !== chartSelection) {
    setLastSelection(chartSelection)
    const position = chartSelection?.position
    if (position && !pending && !editing && !review) {
      const key = rowKey({ kind: 'position', trade: position })
      if (rows.some(row => rowKey(row) === key)) {
        setEditor({ row: key })
        setReview(null)
        setClosed(false)
      }
    }
  }

  function market(side: Side) {
    if (!quote || !canEnter || !volumeValid || !quote[side]) return
    const entry = side === 'buy' ? quote.ask : quote.bid
    const levels = netPosition?.side === side ? { sl: netPosition.sl, tp: netPosition.tp }
      : defaultPrices(defaults, { symbol, side, entry, volume, format: quote }, accountUnitsPerUsd(account.currency))
    return { ...levels, login: account.login, server: account.server, symbol, side, volume, comment: '' }
  }

  function marketError(order: Pick<EntryOrder, 'symbol' | 'side' | 'volume' | 'sl' | 'tp'>) {
    if (!quote || !canEnter || order.symbol !== symbol || !quote[order.side] || !volumeIsValid(order.volume, quote))
      return 'Waiting for a valid lot size and fresh MT5 quote.'
    if (netPosition?.side === order.side) {
      if (netPosition.sl !== order.sl || netPosition.tp !== order.tp) return 'The net position’s protection changed. Review the order again.'
      return
    }
    const error = protectionError(order, order.side, order.side === 'buy' ? quote.bid : quote.ask, quote)
    if (error || netPosition) return error
    return milestonePriceError(defaults.rules, { symbol, side: order.side, entry: order.side === 'buy' ? quote.ask : quote.bid,
      volume: order.volume, format: quote }, account.currency)
  }

  function submitEntry(order: EntryOrder, preferences: ProtectionPreferences, onStart?: () => void) {
    return session.submit(order, () => {
      rememberEntryPreferences(account, order, preferences)
      onStart?.()
    })
  }

  function prepareMarket(side: Side) {
    const order = market(side)
    if (!order || marketError(order)) return
    const rules = defaults.rules
    const strategy = !netPosition && hasEntryRules(rules)
      ? strategyWithRules(rules, timeframe)
      : account.netting ? { settings: fixedStrategy, slPaused: false, chartTimeframe: timeframe } : undefined
    const request = { ...order, request_id: crypto.randomUUID(), strategy,
      ...(account.netting ? { net_position: { position: netPositionBasis(netPosition) } } : {}) }
    closeEditor()
    if (oneClick && !netPosition) void submitEntry(request, defaultUnits)
    else setReview(request)
  }

  function canClose(position: Position) {
    return canTrade && (position.close_quote_fresh ?? (account.symbol !== position.symbol || !!quote?.fresh))
  }

  const canCancel = !pending && (account.can_cancel_order ?? account.can_trade)
  function reviewAction(row: TradeRow) {
    const { trade } = row
    closeEditor()
    const identity = { request_id: crypto.randomUUID(), login: account.login, server: account.server, symbol: trade.symbol }
    setReview(row.kind === 'position'
      ? { ...identity, ticket: trade.ticket, identifier: row.trade.identifier, close_side: trade.side, volume: trade.volume }
      : { ...identity, cancel_order_ticket: trade.ticket, side: trade.side })
  }
  const long = market('buy'), short = market('sell')
  const longError = long && marketError(long), shortError = short && marketError(short)
  const symbolEntryBlock = quote && !quote.buy && !quote.sell
    ? `New trades are disabled for ${symbol} on this MT5 account.` : undefined
  const entryStatus = account.trade_block ?? symbolEntryBlock ?? (!canEnter ? 'Waiting for a fresh tradable MT5 quote.'
    : !volumeValid ? 'Enter a lot size that matches the broker’s minimum and increment.' : longError && shortError ? longError : undefined)
  const closeReview = () => setReview(null)

  const rowStrategy = (row: TradeRow) => <button type="button" disabled={editing || !!review} aria-label={`Strategy for ${row.trade.symbol} #${row.trade.ticket}`}
    onClick={() => { setReview(null); setEditor({ row: rowKey(row) }); onSelectSymbol(row.trade.symbol) }}>Strategy</button>

  function canShowEntry({ time, entry }: Pick<ClosedTrade, 'time' | 'entry'>) {
    return !editing && !review && Number.isFinite(time) && time > 0 && Number.isFinite(entry)
  }

  function setHeaderFieldVisible(field: TradeEntryHeaderField, visible: boolean) {
    const next = new Set(hiddenHeader)
    if (visible) next.delete(field)
    else next.add(field)
    setHiddenHeader(next)
    writeSetting(tradeEntryHeaderKey, [...next])
  }

  function actions(row: TradeRow, fallbackStrategy: boolean) {
    const { symbol, ticket } = row.trade
    return <div className="trade-entry-actions">
      {fallbackStrategy && rowStrategy(row)}
      {onShowEntry && <button type="button" disabled={synthetic || !canShowEntry(row.trade)}
        aria-label={`Show entry for ${symbol} #${ticket}`} onClick={() => onShowEntry(row)}>Show entry</button>}
      <button type="button" disabled={editing || !!review || (row.kind === 'position' ? !canClose(row.trade) : !canCancel)} onClick={() => reviewAction(row)}>
        {row.kind === 'position' ? 'Close position' : 'Cancel limit'}</button>
    </div>
  }

  function setClosedArrow(trade: ClosedTrade, visible: boolean) {
    setClosedArrows(current => {
      const next = new Map(current)
      if (visible) next.set(trade.exit_deal, trade)
      else next.delete(trade.exit_deal)
      return next
    })
  }

  function closedActions(trade: ClosedTrade) {
    const label = `${trade.symbol} #${trade.ticket}, exit #${trade.exit_deal}`
    const enabled = canShowEntry(trade)
    return <div className="trade-entry-actions">
      <label><input type="checkbox" checked={closedArrows.has(trade.exit_deal)} disabled={!enabled}
        aria-label={`Show arrow for ${label}`} onChange={event => setClosedArrow(trade, event.currentTarget.checked)} />Show arrow</label>
      {onShowEntry && <button type="button" disabled={!enabled} aria-label={`Show entry for ${label}`} onClick={() => {
        setClosedArrow(trade, true)
        onShowEntry({ kind: 'closed', trade })
      }}>Show entry</button>}
    </div>
  }

  let reviewError: string | undefined
  let reviewTitle = ''
  if (review) {
    if ('close_side' in review) {
      reviewTitle = `Close ${review.symbol} #${review.ticket}`
      const current = account.positions.find(row => row.ticket === review.ticket && row.identifier === review.identifier && row.symbol === review.symbol)
      if (!current || current.volume !== review.volume || current.side !== review.close_side || !canClose(current))
        reviewError = 'The position or quote changed. Review the trade again.'
    } else if ('cancel_order_ticket' in review) {
      reviewTitle = `Cancel ${review.symbol} limit #${review.cancel_order_ticket}`
      if (account.limits === null) reviewError = 'Waiting for MT5 working limits.'
      else if (!canCancel || !account.limits?.some(row => row.ticket === review.cancel_order_ticket && row.symbol === review.symbol && row.side === review.side))
        reviewError = 'This limit is no longer available to cancel.'
    } else {
      reviewTitle = `${review.side === 'buy' ? 'Long' : 'Short'} ${review.symbol} · Market order`
      reviewError = !!review.net_position !== account.netting ||
        (review.net_position && !sameNetPosition(review.net_position.position, netPositionBasis(netPosition)))
        ? 'The net position changed. Open a new review.' : marketError(review)
    }
  }

  return <>
    <div className="trade-entry-toolbar">
      <strong>{symbol}</strong>
      <label>Lots <input type="number" min={quote?.volume_min} max={quote?.volume_max} step={quote?.volume_step ?? 'any'}
        disabled={!quote || pending || editing || !!review} value={volumeText} onChange={event => setSize({ symbol, value: event.target.value })} /></label>
      <button type="button" className="trade-entry-long" disabled={!long || !!longError || editing || !!review} title={longError ?? symbolEntryBlock}
        onClick={() => prepareMarket('buy')}>Long · Ask {quote?.fresh ? quote.ask.toFixed(quote.digits) : '—'}</button>
      <button type="button" className="trade-entry-short" disabled={!short || !!shortError || editing || !!review} title={shortError ?? symbolEntryBlock}
        onClick={() => prepareMarket('sell')}>Short · Bid {quote?.fresh ? quote.bid.toFixed(quote.digits) : '—'}</button>
      <button type="button" aria-label="Limit order" title="Limit order" aria-pressed={!!limit}
        disabled={!limit && (editing || !canEnter || !quote?.limit_time || !(quote.buy || quote.sell) || !volumeValid || !!review)}
        onClick={() => { if (limit) closeEditor(); else if (quote) setEditor({ symbol, quote, volume }) }}>
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><circle cx="8" cy="8" r="6" /><path d="M8 4v4l2.5 1.5" /></svg>
      </button>
      <button type="button" disabled={editing || !!review} aria-label="Strategy for new orders" onClick={() => setEditor('defaults')}>Strategy</button>
      {confirmation && !hiddenHeader.has('confirmation') && <span className="trade-entry-status trade-entry-confirmation" role="status">{confirmation}</span>}
      <div className="trade-entry-account">
        {tradeEntryAccountMetrics.filter(([field]) => !hiddenHeader.has(field)).map(([field, label]) => {
          const level = field === 'margin_level'
          const value = account.account_metrics?.[field]
          const formatted = value != null && Number.isFinite(value) ? value.toFixed(level ? 2 : cashDigits) + (level ? '%' : '') : '—'
          return <span key={field} className="trade-entry-account-metric">{label} <strong>{formatted}</strong></span>
        })}
        <span className="trade-entry-broker trade-entry-source">{account.server} · #{account.login} · {account.currency}</span>
      </div>
      <button type="button" disabled={editing || !!review} onClick={() => setClosed(value => !value)}>{closed ? 'Open Trade' : 'Closed Trade'}</button>
      <button type="button" disabled={editing || !!review} aria-label="Trade Entry settings" title="Trade Entry settings"
        aria-haspopup="dialog" onClick={() => setEditor('settings')}>⚙</button>
    </div>
    {entryStatus && !pending && <small role="status">{entryStatus}</small>}
    <TradeEntryTable account={account} rows={rows} closed={closed} terminalId={terminalId}
      actions={actions} closedActions={closedActions} strategy={rowStrategy} />
    {editor === 'defaults' && <TradeEntryDefaults account={account} defaults={defaults} timeframe={timeframe} close={closeEditor}
      save={next => { if (!writeSetting(defaultsKey(account), next)) return false; setDefaults(next); return true }} />}
    {editor === 'settings' && <TradeEntryPanel title="Trade Entry settings" close={closeEditor}>
      <label><input type="checkbox" checked={oneClick} disabled={pending} onChange={event => {
        const next = event.currentTarget.checked
        writeSetting(oneClickKey(account), next)
        setOneClick(next)
      }} /> One-click market orders</label>
      <fieldset className="trade-entry-header-settings">
        <legend>Show in header</legend>
        {tradeEntryHeaderFields.map(([field, label]) => <label key={field}>
          <input type="checkbox" checked={!hiddenHeader.has(field)} onChange={event => setHeaderFieldVisible(field, event.currentTarget.checked)} /> {label}
        </label>)}
      </fieldset>
    </TradeEntryPanel>}
    {limit?.symbol === symbol && <TradeEntryLimit account={account} timeframe={timeframe} initialQuote={limit.quote} defaults={defaults} initialVolume={limit.volume}
      locked={!canEnter} receipt={session.receipt} pending={session.pending} onChartDraft={onChartDraft} send={submitEntry} close={closeEditor} />}
    {selectedKey && <TradeEntryRowStrategy key={selectedKey} account={account} row={selected} timeframe={timeframe}
      locked={!canTrade || synthetic} receipt={session.receipt} onChartDraft={onChartDraft} send={session.submit} close={closeEditor} />}
    {review && <TradeEntryPanel title={reviewTitle} close={closeReview}>
      <small>{account.server} · #{account.login}</small>
      {'volume' in review && <small>{review.volume} lots</small>}
      {'sl' in review && <small>SL {review.sl || 'Off'} · TP {review.tp || 'Off'}</small>}
      {'sl' in review && netPosition && <small>This order changes the existing net position.</small>}
      {reviewError && <small role="status">{reviewError}</small>}
      <footer><button type="button" onClick={closeReview}>Back</button>
        <button type="button" disabled={!!reviewError || pending} onClick={() => {
          closeReview()
          if ('volume' in review && 'side' in review) void submitEntry(review, defaultUnits)
          else void session.submit(review)
        }}>
          {'close_side' in review ? 'Confirm close' : 'cancel_order_ticket' in review ? 'Confirm cancellation' : 'Send market order'}
        </button></footer>
    </TradeEntryPanel>}
  </>
}
