import { useEffect, useRef, useState } from 'react'
import type { TradeMilestoneStep } from '../contracts/entry-trade-types'
import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import type { PaperStrategy } from '../../market-data/candlestick-chart/paper-strategy'
import { BridgeRequestError, bridgeRequest } from '../../system-connectivity/bridge-status/bridge-client'

type Account = { login: string; server: string }
export const tradeSource = { fyodor: 'Fyodor', mobile: 'MT5 Mobile', desktop: 'MT5 Desktop', web: 'MT5 Web',
  automation: 'MT5 automation', unknown: 'Unknown' } as const
type TradeSource = keyof typeof tradeSource
export type PriceFormat = { digits: number; price_step: number | null; tick_profit?: number | null; tick_loss?: number | null }
export type LimitRow = {
  ticket: string; symbol: string; time: number; side: 'buy' | 'sell'
  volume: number; entry: number; current: number; sl: number; tp: number; comment: string; digits: number
  opened_from?: TradeSource; price_step?: number | null; tick_profit?: number | null; tick_loss?: number | null
  strategy?: LiveStrategy; strategy_revision?: number; strategy_status?: string | null
}
export type Position = LimitRow & PriceFormat & {
  identifier: string; profit: number
  close_quote_fresh?: boolean
  milestone_stop?: number | null
  milestone_steps?: TradeMilestoneStep[]
}
export type MaTouchLevel = PaperStrategy['maExit']['first'] & { timeframe: ChartTimeframe }
export type MaTouchRule = { enabled: boolean; levels: MaTouchLevel[] }
export type LiveStrategy = { settings: PaperStrategy & { maTouch?: MaTouchRule }; chartTimeframe: ChartTimeframe; slPaused: boolean; independentSl?: boolean }
type AccountMetrics = Record<'balance' | 'equity' | 'margin' | 'margin_free' | 'margin_level', number | null>
export type TradeSnapshot = Account & {
  currency: string; netting: boolean; can_trade: boolean; can_cancel_order?: boolean; trade_block?: string | null; symbol: string
  account_metrics?: AccountMetrics; currency_digits?: number
  quote: PriceFormat & { bid: number; ask: number; price_step: number; fresh: boolean; volume_min: number; volume_max: number; volume_step: number;
    buy: boolean; sell: boolean; limit_time?: 'gtc' | 'day' | null; stop_distance?: number; freeze_distance?: number } | null
  positions: Position[]
  limits?: LimitRow[] | null
  strategy_exit?: { symbol: string; ticket: string; frame?: ChartTimeframe; reason?: 'rollover' | 'milestone' | 'ma_touch'; signalTime: number; time: number; price: number; volume: number } | null
}
type TradeRequest = Account & { request_id: string; symbol: string; sl: number; tp: number }
export type NetPositionBasis = Pick<Position, 'ticket' | 'identifier' | 'side' | 'entry' | 'volume' | 'sl' | 'tp'>
export type EntryOrder = TradeRequest & { side: 'buy' | 'sell'; volume: number; comment: string; limit_price?: number; strategy?: LiveStrategy;
  net_position?: { position: NetPositionBasis | null } }
export type PositionStops = TradeRequest & { ticket: string; identifier: string; previous_sl: number; previous_tp: number }
export type PositionClose = Account & { request_id: string; symbol: string; ticket: string; identifier: string; close_side: Position['side']; volume: number }
export type PositionStrategyEdit = PositionStops & { strategy: LiveStrategy; strategy_revision: number;
  position_basis: Pick<Position, 'entry' | 'volume' | 'side'> }
export type WorkingLimitEdit = TradeRequest & { order_ticket: string; side: LimitRow['side']; limit_price: number;
  previous_price: number; previous_sl: number; previous_tp: number; strategy?: LiveStrategy; limit_strategy_revision?: number }
export type WorkingLimitCancel = Account & { request_id: string; symbol: string; cancel_order_ticket: string; side: LimitRow['side'] }
type Receipt = {
  status: 'pending' | 'unknown' | 'placed' | 'done' | 'partial' | 'rejected'
  message: string; price?: number; volume?: number; order?: string | null; deal?: string | null
}
export type TradeReceipt = Receipt & { requestId: string }

const tradeHeaders = { 'X-Fyodor-Trade': '1' }
const pendingKey = 'fyodor.mt5.pending-trade.v1'
const isFinal = (receipt: Receipt) => ['done', 'partial', 'rejected'].includes(receipt.status)

export type ClosedTrade = { ticket: string; exit_deal: string; symbol: string; side: Position['side']; volume: number; time: number;
  close_time: number; entry: number; exit: number; profit: number; digits: number; opened_from: TradeSource; exit_reason: string }
type HistoryPage = Account & { rows: ClosedTrade[]; next_before: number | null }

export function readClosedTrades(account: Account, signal: AbortSignal, terminalId?: string | null, before?: number) {
  const search = new URLSearchParams({ login: account.login, server: account.server })
  if (before !== undefined) search.set('before', String(before))
  return bridgeRequest<HistoryPage>(`/trading/history?${search}`, signal, 'GET', { headers: tradeHeaders, terminalId })
}

export function readTradingSnapshot(symbol: string, signal: AbortSignal, terminalId?: string | null) {
  return bridgeRequest<TradeSnapshot>('/trading?symbol=' + encodeURIComponent(symbol), signal, 'GET', { headers: tradeHeaders, terminalId })
}

export function useTradingSnapshot(symbol: string, generation: number | undefined, terminalId?: string | null) {
  const [state, setState] = useState<{ symbol: string; generation: number; terminalId?: string | null;
    snapshot: TradeSnapshot | null; error: string | null }>()
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (generation === undefined) return
    let closed = false
    let timer: number | undefined
    let controller: AbortController
    const poll = async () => {
      controller = new AbortController()
      try {
        const snapshot = await readTradingSnapshot(symbol, controller.signal, terminalId)
        if (!closed) setState({ symbol, generation, terminalId, snapshot, error: null })
      } catch (error) {
        if (!closed) setState(previous => ({ symbol, generation, terminalId,
          snapshot: previous?.generation === generation && previous.terminalId === terminalId ? previous.snapshot : null,
          error: String(error instanceof Error ? error.message : error) }))
      } finally {
        if (!closed) timer = window.setTimeout(poll, 2000)
      }
    }
    void poll()
    return () => {
      closed = true
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [symbol, generation, revision, terminalId])
  const scoped = state?.generation === generation && state?.terminalId === terminalId ? state : undefined
  const current = scoped?.symbol === symbol && !scoped?.error
  const last = scoped?.snapshot
  // Keep verified positions while loading a different symbol or recovering from a failed poll.
  const snapshot = current || !last ? last ?? null : { ...last, symbol, quote: null, can_trade: false, can_cancel_order: false,
    account_metrics: scoped?.error ? undefined : last.account_metrics,
    trade_block: 'Waiting for MT5 trade data.' }
  return { snapshot, error: scoped?.symbol === symbol ? scoped.error : null, refresh: () => setRevision(value => value + 1) }
}

function readPending(key: string) {
  try {
    const id = localStorage.getItem(key)
    return id && /^[0-9a-f-]{36}$/i.test(id) ? id : null
  } catch { return null }
}

export function useTradeSubmission(refresh: () => void, terminalId?: string | null, accountScope?: string,
  onReceipt?: (receipt: TradeReceipt) => void) {
  const key = accountScope ? `${pendingKey}:${accountScope}` : pendingKey
  const [pending, setPending] = useState(() => readPending(key) ?? readPending(pendingKey))
  const active = useRef(pending)
  const [receipt, setReceipt] = useState<TradeReceipt | null>(null)
  const [busy, setBusy] = useState(false)
  const checking = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  function clearPending() {
    try {
      if (readPending(key) === active.current) localStorage.removeItem(key)
      if (readPending(pendingKey) === active.current) localStorage.removeItem(pendingKey)
    } catch { /* The result can still be checked after reopening. */ }
    active.current = null
    if (mounted.current) setPending(null)
  }

  function accept(result: Receipt) {
    const requestId = active.current
    if (requestId) {
      const received = { ...result, requestId }
      onReceipt?.(received)
      if (mounted.current) setReceipt(received)
    }
    if (isFinal(result)) clearPending()
    if (mounted.current) refresh()
  }

  async function submit(request: EntryOrder | PositionStops | PositionStrategyEdit | WorkingLimitEdit | WorkingLimitCancel | PositionClose,
    onStart?: () => void) {
    if (active.current) return
    const existing = readPending(key) ?? readPending(pendingKey)
    if (existing) {
      active.current = existing
      setPending(existing)
      setReceipt(null)
      return
    }
    try {
      localStorage.setItem(key, request.request_id)
    } catch {
      setReceipt({ requestId: request.request_id, status: 'rejected', message: 'Fyodor could not save the request ID. Trading requires local storage to recover a lost response.' })
      return
    }
    active.current = request.request_id
    setPending(request.request_id)
    setBusy(true)
    setReceipt({ requestId: request.request_id, status: 'pending', message: 'Sending to MT5…' })
    try {
      onStart?.()
      const path = 'close_side' in request ? '/trading/close' : 'strategy_revision' in request ? '/trading/strategy'
        : 'cancel_order_ticket' in request ? '/trading/limits/cancel' : 'order_ticket' in request ? '/trading/limits/modify'
        : 'ticket' in request ? '/trading/stops' : '/trading/orders'
      const result = await bridgeRequest<Receipt>(path, AbortSignal.timeout(45_000), 'POST', {
        headers: { ...tradeHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify(request), terminalId,
      })
      accept(result)
      return result
    } catch (error) {
      // A validation or origin error occurs before the bridge records and dispatches the request.
      if (error instanceof BridgeRequestError && [403, 422].includes(error.status)) {
        accept({ status: 'rejected', message: error.status === 422 ? 'MT5 request fields failed validation. Check the ticket.' : error.message })
      } else if (mounted.current) {
        setReceipt({ requestId: request.request_id, status: 'unknown', message: 'No execution response received. Check the result in MT5 before sending again.' })
      }
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  async function check() {
    const id = active.current
    if (!id || busy || checking.current) return
    checking.current = true
    setBusy(true)
    try {
      accept(await bridgeRequest<Receipt>('/trading/receipts/' + id, AbortSignal.timeout(45_000), 'GET', { headers: tradeHeaders, terminalId }))
    } catch (error) {
      if (mounted.current) setReceipt({ requestId: id, status: 'unknown', message: error instanceof BridgeRequestError && error.status === 404
        ? 'No bridge receipt found. Verify the account in MT5 before continuing.'
        : 'Could not check the result. Verify the account in MT5 before continuing.' })
    } finally {
      checking.current = false
      if (mounted.current) setBusy(false)
    }
  }

  return { pending, busy, receipt, submit, check, acknowledge: () => { clearPending(); setReceipt(null) } }
}
