import { useCallback, useEffect, useMemo, useState } from 'react'
import type { IChartApi, ISeriesApi, Time } from 'lightweight-charts'
import { BacktestChartLayer } from '../../backtest/BacktestChartLayer'
import type { OhlcBar } from '../../market-data/contracts/OhlcBar'
import { readClosedTrades, type ClosedTrade, type Position, type TradeSnapshot } from '../dock/use-mt5-trading'
import { PositionEntryMarkers } from './PositionEntryMarkers'
import { positionEntryCandle } from './position-entry-candle'

type Selected = { position: Position; expanded: boolean; exit?: ClosedTrade }

export function LivePositionLadders({ chart, series, bars, step, positions, account, terminalId, interactive }: {
  chart: IChartApi; series: ISeriesApi<'Candlestick', Time>; bars: OhlcBar[]; step: number; positions: readonly Position[]
  account?: Pick<TradeSnapshot, 'login' | 'server'>; terminalId?: string | null; interactive: boolean
}) {
  const [selected, setSelected] = useState<Selected[]>([])
  const [reveal, setReveal] = useState(0)
  const open = useMemo(() => new Map(positions.map(position => [position.ticket, position])), [positions])
  const missingKey = JSON.stringify(selected.filter(({ position, exit }) => !exit && !open.has(position.ticket)).map(({ position }) => position.ticket))
  const login = account?.login, server = account?.server
  // Retain the last verified levels while the history endpoint resolves a position that just disappeared.
  if (selected.some(row => !row.exit && open.has(row.position.ticket) && open.get(row.position.ticket) !== row.position)) {
    setSelected(selected.map(row => row.exit ? row : { ...row, position: open.get(row.position.ticket) ?? row.position }))
  }
  useEffect(() => {
    if (!login || !server || missingKey === '[]') return
    const identity = { login, server }
    const requested = new Set<string>(JSON.parse(missingKey))
    const controller = new AbortController()
    let retry: number | undefined
    async function load(attempt: number) {
      try {
        const page = await readClosedTrades(identity, controller.signal, terminalId)
        if (controller.signal.aborted || page.login !== login || page.server !== server) return
        setSelected(previous => previous.map(row => {
          if (row.exit || !requested.has(row.position.ticket)) return row
          const { identifier, symbol, side, time } = row.position
          const exit = page.rows.find(trade => trade.ticket === identifier && trade.symbol === symbol && trade.side === side &&
            Math.floor(trade.time) === Math.floor(time) && trade.close_time >= time)
          return exit ? { ...row, exit } : row
        }))
      } catch {
        if (controller.signal.aborted) return
      }
      if (attempt < 3) retry = window.setTimeout(() => { void load(attempt + 1) }, 2000)
    }
    void load(0)
    return () => { controller.abort(); window.clearTimeout(retry) }
  }, [login, server, terminalId, missingKey])

  const toggle = useCallback((position: Position) => {
    setReveal(value => value + 1)
    setSelected(previous => {
      const match = previous.find(row => row.position.ticket === position.ticket)
      if (!match) return [...previous, { position, expanded: true }]
      if (!match.exit) return previous.filter(row => row !== match)
      return previous.map(row => row === match ? { ...row, expanded: !row.expanded } : row)
    })
  }, [])
  const markers = useMemo(() => [...positions, ...selected.flatMap(row => row.exit && !open.has(row.position.ticket) ? [row.position] : [])],
    [positions, selected, open])
  const through = bars.at(-1)?.time
  const eventTime = (time: number) => {
    const candle = positionEntryCandle(bars, time, step)?.time
    if (candle !== undefined) return { candle, fraction: (time - candle) / step }
  }
  const trades = selected.flatMap(row => {
    const position = open.get(row.position.ticket) ?? (row.exit ? row.position : undefined)
    const candle = position && positionEntryCandle(bars, position.time, step)
    if (!row.expanded || !position || !candle) return []
    const initial = position.strategy_initial_sl ?? (position.strategy ? undefined : position.sl)
    const side = position.side === 'buy' ? 'long' as const : 'short' as const
    const stop = initial && (side === 'long' ? initial < position.entry : initial > position.entry) ? initial : undefined
    return [{ id: position.ticket, entry: { time: candle.time, price: position.entry }, side, stop,
      maxStop: initial || undefined, takeProfit: position.tp || undefined, liveStop: position.sl || undefined,
      stopSteps: position.strategy_stop_steps?.filter(point => point.time >= position.time && (!row.exit || point.time <= row.exit.close_time)),
      precision: position.digits, exit: row.exit && { time: row.exit.close_time, price: row.exit.exit } }]
  })

  return <>
    <PositionEntryMarkers chart={chart} series={series} positions={markers} bars={bars} step={step} onToggle={interactive ? toggle : undefined} />
    {interactive && through !== undefined && trades.length > 0 &&
      <BacktestChartLayer chartApi={chart} seriesApi={series} trades={trades} bars={bars} through={through}
        precision={0} replaying={false} label="Live Trade" nativeMarkers eventTime={eventTime} reveal={reveal} />}
  </>
}
