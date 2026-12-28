import { useEffect, useId, useRef, useState } from 'react'
import {
  formatAppTimestamp,
  timeDisplayLabel,
  type TimeDisplayPreference,
} from '../appearance/time-display/time-display-preference'
import type { ChartTimeframe } from '../market-data/contracts/ChartTimeframe'
import { bottomDockButtonLabels, defaultBottomDockLayout, type BottomDockLayout } from '../workspace-docking/bottom-dock/bottom-dock-layout'
import type { BottomDockWindow } from '../workspace-docking/bottom-dock/bottom-dock-window'
import type { Mt5TerminalConnection } from '../system-connectivity/bridge-status/bridge-contract'

type TerminalStatusBarProps = {
  sourceState: 'live' | 'waiting' | 'error'
  sourceLabel: string
  sourceSymbolCount: number
  terminalId: string | null
  terminals: readonly Mt5TerminalConnection[]
  onSelectTerminal: (id: string) => void
  selectedSymbol: string
  timeframe: ChartTimeframe
  barCount: number
  activityCount: number
  bottomDockWindow: BottomDockWindow | null
  bottomDockLayout?: BottomDockLayout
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
  bottomDockLayout = defaultBottomDockLayout,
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
          title="Select MT5 terminal for the focused chart" aria-label={`Select MT5 terminal · ${sourceLabel}`}
          aria-expanded={terminalsOpen} aria-controls={terminalPickerId} onClick={() => setTerminalsOpen(open => !open)}>
          <i className={`status-dot ${sourceState}`} /> <span>{sourceLabel} · {sourceSymbolCount} symbols</span>
          <span aria-hidden="true">▾</span>
        </button>
        {terminalsOpen && <div className="status-terminal-options" id={terminalPickerId} role="group" aria-label="MT5 terminals">
          {terminals.map(terminal => <button type="button" key={terminal.id} aria-pressed={terminal.id === terminalId}
            disabled={!terminal.connected}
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
        {bottomDockLayout.filter(button => button.visible).map(({ id: button }) => {
          const active = button === 'settings' ? settingsOpen : bottomDockWindow === button
          return <button key={button} className={`status-action${active ? ' active' : ''}`} type="button"
            onClick={button === 'settings' ? onToggleSettings : () => onToggleBottomDock(button)} aria-expanded={active}>
            {button === 'settings' && <><span aria-hidden="true">⚙</span> </>}
            {bottomDockButtonLabels[button]}
            {button === 'activity' && <> <span className="activity-count">{activityCount}</span></>}
          </button>
        })}
        {bottomDockWindow && bottomDockLayout.some(button => button.id === bottomDockWindow && !button.visible) &&
          <button className="status-action" type="button" onClick={() => onToggleBottomDock(bottomDockWindow)}>
            Close {bottomDockButtonLabels[bottomDockWindow]} dock
          </button>}
      </div>
    </footer>
  )
}
