import { useState } from 'react'
import type { ChartTimeframe } from '../../contracts/ChartTimeframe'
import { monitorTimeframes, profileNodes, type ProfileMonitor, type ProfileMonitorReading } from './volume-profile-alerts'
import type { useProfileAlerts } from './use-profile-alerts'
import './volume-profile.css'

type Controller = ReturnType<typeof useProfileAlerts>

function MonitorCard({ monitor, reading, timing, replayWindow, onUpdate, onRemove, onSelect }: {
  monitor: ProfileMonitor; reading?: ProfileMonitorReading; timing: 'close' | 'live'
  replayWindow?: { timeframe: ChartTimeframe; lookback: number }
  onUpdate: Controller['update']; onRemove: () => void; onSelect: () => void
}) {
  const [editing, setEditing] = useState(false)
  const timeframe = replayWindow?.timeframe ?? monitor.timeframe
  const lookback = replayWindow?.lookback ?? monitor.lookbackMinutes
  const age = reading?.previousPocAge
  return <li className="vp-monitor-card">
    <header className="vp-monitor-header">
      <button className="vp-monitor-symbol" type="button" onClick={onSelect}>{monitor.symbol}</button>
      <span>{timeframe}</span>
      {replayWindow && <span className="vp-monitor-replay">Replay test</span>}
      <details className="vp-monitor-menu">
        <summary aria-label={`${monitor.symbol} monitor options`}>⋯</summary>
        <div>
          <button type="button" aria-expanded={editing} onClick={event => {
            event.currentTarget.closest('details')?.removeAttribute('open')
            setEditing(!editing)
          }}>Edit live window</button>
          <button type="button" onClick={onRemove} aria-label={`Stop monitoring ${monitor.symbol}`}>Remove monitor</button>
        </div>
      </details>
    </header>
    <div className="vp-monitor-meta">Box Size <strong>{lookback} min</strong> · {timing === 'close' ? 'Candle close' : 'Live'}</div>
    <div className="vp-monitor-poc">
      <dl>
        <div><dt>Current POC</dt><dd>{reading?.confirmedPoc ?? reading?.poc ?? '—'}</dd></div>
        <div><dt>Previous POC</dt><dd>{reading?.previousPoc ?? '—'}</dd></div>
      </dl>
      {age !== undefined && <small>Last seen {age} {timeframe} {age === 1 ? 'candle' : 'candles'} ago</small>}
      {reading?.confirmedPoc && reading.poc && reading.confirmedPoc !== reading.poc && <small>Live POC {reading.poc}</small>}
    </div>
    <div className="vp-monitor-meta">{reading?.priceLabel ?? 'Current price'} <strong>{reading?.price ?? '—'}</strong>
      <small>{reading?.position ?? (replayWindow ? 'Loading replay profile…' : 'Waiting for MT5')}</small></div>
    <fieldset><legend>{replayWindow ? 'Price reaches · candle closes' : 'Price reaches'}</legend>
      {profileNodes.map(node => <label key={node}><input type="checkbox" checked={monitor.nodes.includes(node)} onChange={event =>
        onUpdate({ ...monitor, nodes: event.target.checked ? [...monitor.nodes, node] : monitor.nodes.filter(value => value !== node) })} /> {node}</label>)}
    </fieldset>
    <label><input type="checkbox" checked={monitor.pocChanges}
      onChange={event => onUpdate({ ...monitor, pocChanges: event.target.checked })} /> POC changes</label>
    {editing && <form onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      const lookbackMinutes = Number(data.get('minutes'))
      const timeframe = data.get('timeframe') as ChartTimeframe
      if (!Number.isSafeInteger(lookbackMinutes) || lookbackMinutes < 1 || !monitorTimeframes.includes(timeframe)) return
      onUpdate({ ...monitor, lookbackMinutes, timeframe })
      setEditing(false)
    }}>
      <label>Box Size (minutes)<input name="minutes" type="number" required min="1" step="1" defaultValue={monitor.lookbackMinutes} /></label>
      <label>Timeframe<select name="timeframe" defaultValue={monitor.timeframe}>
        {monitorTimeframes.map(frame => <option key={frame}>{frame}</option>)}
      </select></label>
      <button type="submit">Save window</button>
    </form>}
  </li>
}

export function VolumeProfileAlertsDock({ controller, symbol, lookback, timeframe, timing, canMonitor, onSelectSymbol, replayTest }: {
  controller: Controller; symbol: string; lookback: number; timeframe: ChartTimeframe; timing: 'close' | 'live'
  canMonitor: boolean; onSelectSymbol: (symbol: string) => void
  replayTest?: { enabled: boolean; available: boolean; change: (enabled: boolean) => void }
}) {
  return <section className="vp-alert-dock" aria-label="Volume profile alerts">
    {!controller.monitors.some(monitor => monitor.symbol === symbol) && <button type="button" disabled={!canMonitor || !symbol}
      onClick={() => controller.monitor(symbol, timeframe, lookback)}>Monitor this symbol</button>}
    {replayTest && <label className="vp-replay-toggle"><input type="checkbox" checked={replayTest.enabled} disabled={!replayTest.available}
      onChange={event => replayTest.change(event.target.checked)} /> Test alerts in replay</label>}
    {controller.monitors.length ? <ul>
      {controller.monitors.map(monitor => {
        const replayWindow = replayTest?.enabled && monitor.symbol === symbol ? { timeframe, lookback } : undefined
        const key = `${replayWindow ? 'replay:' : ''}${monitor.broker}:${monitor.symbol}`
        return <MonitorCard key={monitor.symbol} monitor={monitor} reading={controller.readings[key]}
          replayWindow={replayWindow} timing={replayWindow ? 'close' : timing} onUpdate={controller.update}
          onRemove={() => controller.remove(monitor.symbol)} onSelect={() => onSelectSymbol(monitor.symbol)} />
      })}
    </ul> : <p>Monitor a symbol to see its live Automatic profile and set alerts.</p>}
  </section>
}
