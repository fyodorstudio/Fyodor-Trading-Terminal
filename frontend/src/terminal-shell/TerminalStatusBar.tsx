import { useEffect, useId, useRef, useState } from 'react'
import {
  formatAppTimestamp,
  timeDisplayLabel,
  type TimeDisplayPreference,
} from '../appearance/time-display/time-display-preference'
import type { ChartTimeframe } from '../market-data/contracts/ChartTimeframe'
import type { BottomDockWindow } from '../workspace-docking/bottom-dock/bottom-dock-window'
import type { Mt5Terminal } from '../system-connectivity/bridge-status/bridge-contract'

type TerminalStatusBarProps = {
  sourceState: 'live' | 'waiting' | 'error'
  sourceLabel: string
  sourceSymbolCount: number
  terminalId: string | null
  terminals: readonly Mt5Terminal[]
  onSelectTerminal: (id: string) => void
  selectedSymbol: string
  timeframe: ChartTimeframe
  barCount: number
  activityCount: number
  bottomDockWindow: BottomDockWindow | null
  settingsOpen: boolean
  timeDisplay: TimeDisplayPreference
  onToggleBottomDock: (window: BottomDockWindow) => void
  onToggleSettings: () => void
}

export function TerminalStatusBar({
  sourceState,
  sourceLabel,
  sourceSymbolCount,
  terminalId = null,
  terminals = [],
  onSelectTerminal,
  selectedSymbol,
  timeframe,
  barCount,
  activityCount,
  bottomDockWindow,
  settingsOpen,
  timeDisplay,
  onToggleBottomDock,
  onToggleSettings,
}: TerminalStatusBarProps) {
  const [now, setNow] = useState(() => Date.now())
  const [terminalsOpen, setTerminalsOpen] = useState(false)
  const terminalPickerId = useId()
  const terminalButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <footer className="status-bar">
      <div className="status-terminal" onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setTerminalsOpen(false)
      }} onKeyDown={event => {
        if (event.key === 'Escape') {
          setTerminalsOpen(false)
          terminalButton.current?.focus()
        }
      }}>
        <button type="button" className="status-message status-terminal-button" ref={terminalButton}
          title="Select MT5 terminal for this tab" aria-label={`Select MT5 terminal · ${sourceLabel}`}
          aria-expanded={terminalsOpen} aria-controls={terminalPickerId} onClick={() => setTerminalsOpen(open => !open)}>
          <i className={`status-dot ${sourceState}`} /> <span>{sourceLabel} · {sourceSymbolCount} symbols</span>
          <span aria-hidden="true">▾</span>
        </button>
        {terminalsOpen && <div className="status-terminal-options" id={terminalPickerId} role="group" aria-label="MT5 terminals">
          {terminals.map(terminal => <button type="button" key={terminal.id} aria-pressed={terminal.id === terminalId}
            onClick={() => {
              onSelectTerminal(terminal.id)
              setTerminalsOpen(false)
              terminalButton.current?.focus()
            }}>
            {terminal.label === 'Pepperstone-Demo' ? 'Pepperstone' : terminal.label}
            <small>{terminal.connected ? `#${terminal.account_login}` : terminal.process_running ? 'Connecting' : 'Offline'}</small>
          </button>)}
          {!terminals.length && <span role="status">Open MT5 to select a terminal.</span>}
        </div>}
      </div>
      <span className="status-clock">{formatAppTimestamp(now, timeDisplay, 'time')} · {timeDisplayLabel(timeDisplay)}</span>
      <span className="status-selection">{selectedSymbol} · {timeframe} · {barCount} bars</span>
      <div className="status-actions status-primary" role="group" aria-label="App features">
        <button className={`status-action${bottomDockWindow === 'technical' ? ' active' : ''}`} type="button"
          onClick={() => onToggleBottomDock('technical')} aria-expanded={bottomDockWindow === 'technical'}>Technical</button>
        <button className={`status-action${bottomDockWindow === 'profile' ? ' active' : ''}`} type="button"
          onClick={() => onToggleBottomDock('profile')} aria-expanded={bottomDockWindow === 'profile'}>Profile</button>
        <button className={`status-action${bottomDockWindow === 'alert' ? ' active' : ''}`} type="button"
          onClick={() => onToggleBottomDock('alert')} aria-expanded={bottomDockWindow === 'alert'}>Alert</button>
        <button className={`status-action${bottomDockWindow === 'wildcards' ? ' active' : ''}`} type="button" onClick={() => onToggleBottomDock('wildcards')} aria-expanded={bottomDockWindow === 'wildcards'}>Wildcards</button>
        <button className={`status-action${bottomDockWindow === 'ledger' ? ' active' : ''}`} type="button" onClick={() => onToggleBottomDock('ledger')} aria-expanded={bottomDockWindow === 'ledger'}>Ledger</button>
        <button className={`status-action${bottomDockWindow === 'heatmap' ? ' active' : ''}`} type="button" onClick={() => onToggleBottomDock('heatmap')} aria-expanded={bottomDockWindow === 'heatmap'}>Heatmap</button>
        <button className={`status-action${bottomDockWindow === 'inspector' ? ' active' : ''}`} type="button" onClick={() => onToggleBottomDock('inspector')} aria-expanded={bottomDockWindow === 'inspector'}>
          Inspector
        </button>
        <button className={`status-action${bottomDockWindow === 'entry-trade' ? ' active' : ''}`} type="button"
          onClick={() => onToggleBottomDock('entry-trade')} aria-expanded={bottomDockWindow === 'entry-trade'}>Live Trade</button>
        <button className={`status-action${bottomDockWindow === 'activity' ? ' active' : ''}`} type="button" onClick={() => onToggleBottomDock('activity')} aria-expanded={bottomDockWindow === 'activity'}>
          Activity <span className="activity-count">{activityCount}</span>
        </button>
        <button className={`status-action${bottomDockWindow === 'replay' ? ' active' : ''}`} type="button"
          onClick={() => onToggleBottomDock('replay')} aria-expanded={bottomDockWindow === 'replay'}>Paper Trade</button>
        <button className={`status-action${bottomDockWindow === 'backtest' ? ' active' : ''}`} type="button"
          onClick={() => onToggleBottomDock('backtest')} aria-expanded={bottomDockWindow === 'backtest'}>MS Backtest</button>
        <button className={`status-action${settingsOpen ? ' active' : ''}`} type="button" onClick={onToggleSettings} aria-expanded={settingsOpen}>
          <span aria-hidden="true">⚙</span> Settings
        </button>
      </div>
    </footer>
  )
}
