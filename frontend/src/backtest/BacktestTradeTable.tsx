import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { backtestProfitUsd, backtestUsdFormatter, realizedBacktestR, type BacktestRun } from './backtest-run'
import type { BacktestTrade } from './market-structure-backtest'
import { activeTradeStop } from './trade-risk'

const tradeColumns = [
  ['side', 'Side'], ['entryReason', 'Entry reason'], ['entrySignal', 'Entry signal'], ['entryFill', 'Entry fill'],
  ['entryPrice', 'Entry price'], ['stop', 'Stop'], ['exitSignal', 'Exit signal'], ['exitFill', 'Exit fill'],
  ['exitPrice', 'Exit price'], ['exitReason', 'Exit reason'], ['r', 'R'], ['profitUsd', 'P/L USD'],
] as const
type Column = typeof tradeColumns[number][0]
const storageKey = 'fyodor.backtest.hidden-columns.v1'

function readHiddenColumns() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? '[]')
    const hidden = Array.isArray(saved) ? tradeColumns.filter(([id]) => saved.includes(id)).map(([id]) => id) : []
    return new Set<Column>(hidden.length < tradeColumns.length ? hidden : [])
  } catch {
    return new Set<Column>()
  }
}

export function BacktestTradeTable({ run, result, markPrice, formatTime, canJump, onJumpToEntry }: {
  run: BacktestRun; result: BacktestRun['result']; markPrice?: number; formatTime: (time: number) => string
  canJump: boolean; onJumpToEntry: (run: BacktestRun, entry: BacktestTrade['entry']) => void
}) {
  const [hidden, setHidden] = useState(readHiddenColumns)
  const [menu, setMenu] = useState<{ column: Column; anchor: HTMLButtonElement }>()
  const panel = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLTableSectionElement>(null)
  const menuId = useId()
  const columns = tradeColumns.filter(([id]) => !hidden.has(id))

  useLayoutEffect(() => {
    if (!menu) return
    const popup = panel.current
    if (!popup) return
    const rect = menu.anchor.getBoundingClientRect()
    const width = Math.max(0, Math.min(220, window.innerWidth - 16))
    const above = rect.top - 12
    const below = window.innerHeight - rect.bottom - 12
    popup.style.width = `${width}px`
    popup.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`
    popup.style.maxHeight = `${Math.max(0, above, below)}px`
    if (above >= below) popup.style.bottom = `${window.innerHeight - rect.top + 4}px`
    else popup.style.top = `${rect.bottom + 4}px`
    popup.querySelector<HTMLInputElement>(`[data-column="${menu.column}"] input`)?.focus()
    const close = () => setMenu(undefined)
    const dismiss = (event: Event) => {
      const target = event.target
      if (target instanceof Node && !popup.contains(target) && !heading.current?.contains(target)) close()
    }
    const scroll = (event: Event) => { if (!(event.target instanceof Node) || !popup.contains(event.target)) close() }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close()
      const anchor = menu.anchor.isConnected ? menu.anchor : heading.current?.querySelector('button')
      anchor?.focus()
    }
    document.addEventListener('pointerdown', dismiss, true)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', close)
    }
  }, [menu])

  function setVisible(id: Column, visible: boolean) {
    const next = new Set(hidden)
    if (visible) next.delete(id)
    else if (columns.length > 1) next.add(id)
    setHidden(next)
    try { window.localStorage.setItem(storageKey, JSON.stringify([...next])) }
    catch { /* Visibility still applies while the table is open. */ }
  }

  const price = (value: number) => value.toFixed(run.precision)
  const exitLabels = {
    'opposite-break': 'Opposite breakout',
    'safeguard-internal-break': 'Safeguard internal break',
    'three-failures': '3 failed breakouts',
    'failed-breakouts': `${run.settings.failedBreakoutLimit} failed ${run.settings.failedBreakoutLimit === 1 ? 'breakout' : 'breakouts'}`,
    'atr-stop': 'ATR stop',
    'take-profit': 'Take profit',
  }
  return <>
    <table aria-label="Backtest trades">
      <thead ref={heading}><tr>{columns.map(([id, label]) => <th key={id} scope="col">
        <button type="button" className="backtest-column-trigger" aria-haspopup="dialog" aria-expanded={menu?.column === id}
          aria-controls={menuId} title={id === 'profitUsd' ? 'Gross estimate using saved broker USD tick values' : 'Show or hide trade columns'}
          onClick={event => {
            const anchor = event.currentTarget
            setMenu(current => current?.column === id ? undefined : { column: id, anchor })
          }}>{label}</button>
      </th>)}</tr></thead>
      <tbody>{result.trades.map(trade => {
        const { entry, side, exit } = trade
        const stop = activeTradeStop(trade)
        const pending = exit ? undefined : result.pendingExits ? result.pendingExits[entry.time] : result.pendingExit
        const exitSignal = exit?.signalTime ?? pending?.signalTime
        const steppedExit = exit?.reason === 'atr-stop' && Boolean(trade.stopSteps?.length)
        const profit = backtestProfitUsd(run, trade, markPrice)
        const jump = () => onJumpToEntry(run, entry)
        const keyboardRow = canJump && hidden.has('entryFill')
        const cells: Record<Column, ReactNode> = {
          side: side === 'long' ? 'Long' : 'Short',
          entryReason: entry.reason === 'sweep' ? 'Sweep' : entry.reason === 'rejection' ? 'Level rejection' : 'Confirmed breakout',
          entrySignal: formatTime(entry.signalTime),
          entryFill: <button type="button" className="backtest-entry-link" disabled={!canJump} title="Go to entry on chart"
            onClick={event => { event.stopPropagation(); jump() }}>{formatTime(entry.time)}</button>,
          entryPrice: price(entry.price),
          stop: stop === undefined ? '—' : price(stop),
          exitSignal: exitSignal === undefined ? '—' : formatTime(exitSignal),
          exitFill: exit ? formatTime(exit.time) : '—',
          exitPrice: exit ? price(exit.price) : '—',
          exitReason: exit ? steppedExit ? 'ATR step trail' : exitLabels[exit.reason] : pending ? `${exitLabels[pending.reason]} · awaiting next open` : 'Open',
          r: realizedBacktestR(trade)?.toFixed(2) ?? '—',
          profitUsd: <span className="backtest-profit" data-sign={profit === undefined ? undefined : Math.sign(profit)}>
            {profit === undefined ? '—' : backtestUsdFormatter.format(profit)}{profit !== undefined && !exit && <small> Unrealized</small>}
          </span>,
        }
        return <tr key={entry.time} data-jump={canJump || undefined} onClick={canJump ? jump : undefined}
          tabIndex={keyboardRow ? 0 : undefined} onKeyDown={keyboardRow ? event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); jump() }
          } : undefined}>
          {columns.map(([id]) => <td key={id} title={id === 'stop' && trade.stopSteps?.length && trade.stop !== undefined
            ? `Initial stop ${price(trade.stop)}` : undefined}>{cells[id]}</td>)}
        </tr>
      })}</tbody>
    </table>
    {menu && createPortal(<div key={menu.column} ref={panel} id={menuId} className="backtest-columns-popover" role="dialog" aria-label="Trade columns">
      <strong>Trade columns</strong>
      {tradeColumns.map(([id, label]) => <label key={id} data-column={id}>
        <input type="checkbox" checked={!hidden.has(id)} disabled={!hidden.has(id) && columns.length === 1}
          onChange={event => setVisible(id, event.currentTarget.checked)} />{label}
      </label>)}
    </div>, document.body)}
  </>
}
