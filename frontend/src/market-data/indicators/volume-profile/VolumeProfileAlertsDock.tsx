import { useState } from 'react'
import type { ChartTimeframe } from '../../contracts/ChartTimeframe'
import { monitorTimeframes, profileNodes, type ProfileMonitor, type ProfileMonitorReading } from './volume-profile-alerts'
import type { useProfileAlerts } from './use-profile-alerts'
import './volume-profile.css'

type Controller = ReturnType<typeof useProfileAlerts>

function MonitorCard({ monitor, reading, timing, onUpdate, onRemove, onSelect }: {
  monitor: ProfileMonitor; reading?: ProfileMonitorReading; timing: 'close' | 'live'
  onUpdate: Controller['update']; onRemove: () => void; onSelect: () => void
}) {
  const [editing, setEditing] = useState(false)
  return <li className="vp-monitor-card">
    <div><button type="button" onClick={onSelect}>{monitor.symbol}</button> <strong>· {monitor.timeframe}</strong>
      {' | '}{reading?.priceLabel ?? 'Current price'} <strong>{reading?.price ?? '—'}</strong></div>
    <div>Box Size <strong>{monitor.lookbackMinutes} min</strong> · <strong>{reading?.position ?? 'Waiting for MT5'}</strong></div>
    <div>POC <strong>{reading?.previousPoc && `${reading.previousPoc} → `}{reading?.confirmedPoc ?? reading?.poc ?? '—'}</strong>
      {reading?.confirmedPoc && reading.poc && reading.confirmedPoc !== reading.poc && <small>Live POC {reading.poc}</small>}</div>
    <fieldset><legend>Price reaches</legend>
      {profileNodes.map(node => <label key={node}><input type="checkbox" checked={monitor.nodes.includes(node)} onChange={event =>
        onUpdate({ ...monitor, nodes: event.target.checked ? [...monitor.nodes, node] : monitor.nodes.filter(value => value !== node) })} /> {node}</label>)}
    </fieldset>
    <label><input type="checkbox" checked={monitor.pocChanges}
      onChange={event => onUpdate({ ...monitor, pocChanges: event.target.checked })} /> POC changes · {timing === 'close' ? 'Candle close' : 'Live'}</label>
    <div><button type="button" aria-expanded={editing} onClick={() => setEditing(!editing)}>Edit window</button>{' '}
      <button type="button" onClick={onRemove} aria-label={`Stop monitoring ${monitor.symbol}`}>Remove</button></div>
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

export function VolumeProfileAlertsDock({ controller, symbol, lookback, timeframe, timing, canMonitor, onSelectSymbol }: {
  controller: Controller; symbol: string; lookback: number; timeframe: ChartTimeframe; timing: 'close' | 'live'
  canMonitor: boolean; onSelectSymbol: (symbol: string) => void
}) {
  return <section className="vp-alert-dock" aria-label="Volume profile alerts">
    {!controller.monitors.some(monitor => monitor.symbol === symbol) && <button type="button" disabled={!canMonitor || !symbol}
      onClick={() => controller.monitor(symbol, timeframe, lookback)}>Monitor this symbol</button>}
    {controller.monitors.length ? <ul>
      {controller.monitors.map(monitor => <MonitorCard key={monitor.symbol} monitor={monitor} reading={controller.readings[`${monitor.broker}:${monitor.symbol}`]}
        timing={timing} onUpdate={controller.update} onRemove={() => controller.remove(monitor.symbol)}
        onSelect={() => onSelectSymbol(monitor.symbol)} />)}
    </ul> : <p>Monitor a symbol to see its live Automatic profile and set alerts.</p>}
  </section>
}
