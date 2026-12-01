import { useEffect, useState } from 'react'
import type { ChartTimeframe } from '../../contracts/ChartTimeframe'
import { AlertSoundControls } from '../../../price-alerts/AlertSoundControls'
import { monitorTimeframes, profileNodes, type ProfileMonitor, type ProfileMonitorReading } from './volume-profile-alerts'
import type { useProfileAlerts } from './use-profile-alerts'
import './volume-profile.css'

type Controller = ReturnType<typeof useProfileAlerts>

function MonitorCard({ monitor, reading, timing, replayWindow, triggerAge, onUpdate, onRemove, onSelect }: {
  monitor: ProfileMonitor; reading?: ProfileMonitorReading; timing: 'close' | 'live'
  replayWindow?: { timeframe: ChartTimeframe; lookback: number }; triggerAge?: number
  onUpdate: Controller['update']; onRemove: () => void; onSelect: () => void
}) {
  const [settings, setSettings] = useState(false)
  const [editing, setEditing] = useState(false)
  const timeframe = replayWindow?.timeframe ?? monitor.timeframe
  const lookback = replayWindow?.lookback ?? monitor.lookbackMinutes
  const age = reading?.previousPocAge
  const levels = reading?.levels
  const status = reading?.position ?? (replayWindow ? 'Loading replay profile…' : 'Waiting for MT5')
  const livePoc = reading?.confirmedPoc && reading.confirmedPoc !== reading.poc ? reading.poc : undefined
  return <li className="vp-monitor-card">
    <header className="vp-monitor-header">
      <button className="vp-monitor-symbol" type="button" onClick={onSelect}>{monitor.symbol}</button>
      <span>{timeframe}</span>
      <span>Size {lookback} min</span>
      <span className="vp-monitor-trigger">
        {triggerAge === undefined ? (monitor.nodes.length || monitor.pocChanges ? 'Armed' : 'Off')
          : <><strong>Triggered</strong> {triggerAge === 0 ? 'just now' : `${triggerAge} min ago`}</>}
      </span>
      <button className="vp-monitor-gear" type="button" aria-label={`${monitor.symbol} alert settings`}
        aria-pressed={settings} title={settings ? 'Back to monitor' : 'Alert settings'}
        onClick={() => { setSettings(!settings); setEditing(false) }}>⚙︎</button>
    </header>
    {settings ? <div className="vp-monitor-settings" aria-label={`${monitor.symbol} alert controls`}>
      <fieldset><legend>{replayWindow ? 'Price reaches · candle closes' : 'Price reaches'}</legend>
        {profileNodes.map(node => <label key={node}><input type="checkbox" checked={monitor.nodes.includes(node)} onChange={event =>
          onUpdate({ ...monitor, nodes: event.target.checked ? [...monitor.nodes, node] : monitor.nodes.filter(value => value !== node) })} /> {node}</label>)}
      </fieldset>
      <label><input type="checkbox" checked={monitor.pocChanges}
        onChange={event => onUpdate({ ...monitor, pocChanges: event.target.checked })} /> POC changes · {timing === 'close' ? 'Candle close' : 'Live moves'}</label>
      <div className="vp-monitor-actions">
        <button type="button" aria-expanded={editing} onClick={() => setEditing(!editing)}>Edit live window</button>
        <button type="button" onClick={onRemove} aria-label={`Stop monitoring ${monitor.symbol}`}>Remove monitor</button>
      </div>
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
    </div> : <>
      <table className="vp-monitor-table" aria-label={`${monitor.symbol} profile monitor`}>
        <tbody>
          <tr><th scope="row">Currently at</th><td>{levels?.inside ?? (levels ? 'Outside bands' : '—')}</td>
            <td>{reading?.priceLabel ?? (replayWindow ? 'Close' : 'Bid')} <strong>{reading?.price ?? '—'}</strong></td></tr>
          <tr><th scope="row">Nearest level</th><td title={levels?.nearest?.range}>{levels?.nearest?.label ?? '—'}</td>
            <td>{levels?.nearest?.distance ?? '—'}</td></tr>
        </tbody>
        <tbody>
          <tr><th scope="row">Current POC</th><td className="vp-monitor-current-poc">{reading?.confirmedPoc ?? reading?.poc ?? '—'}</td>
            <td>{reading?.pocDistance ?? '—'}</td></tr>
          <tr><th scope="row">Previous POC</th><td>{reading?.previousPoc ?? '—'}</td><td>{reading?.previousPocDistance ?? '—'}</td></tr>
        </tbody>
        <tbody>
          <tr><th scope="row">Nearest HVN</th><td title={levels?.hvn?.range}>{levels?.hvn?.price ?? '—'}</td><td>{levels?.hvn?.distance ?? '—'}</td></tr>
          <tr><th scope="row">Nearest LVN</th><td title={levels?.lvn?.range}>{levels?.lvn?.price ?? '—'}</td><td>{levels?.lvn?.distance ?? '—'}</td></tr>
        </tbody>
      </table>
      {(replayWindow || status || age !== undefined || livePoc) &&
        <div className="vp-monitor-notes">
          {replayWindow && <small>Replay test</small>}
          {status && <small>{status}</small>}
          {age !== undefined && <small>Last seen {age} {timeframe} {age === 1 ? 'candle' : 'candles'} ago</small>}
          {livePoc && <small>Live POC {livePoc}</small>}
        </div>}
    </>}
  </li>
}

export function VolumeProfileAlertsDock({ controller, symbol, lookback, timeframe, timing, canMonitor, onSelectSymbol, replayTest }: {
  controller: Controller; symbol: string; lookback: number; timeframe: ChartTimeframe; timing: 'close' | 'live'
  canMonitor: boolean; onSelectSymbol: (symbol: string) => void
  replayTest?: { enabled: boolean; available: boolean; change: (enabled: boolean) => void }
}) {
  const [observed, setObserved] = useState(Date.now)
  const hasTriggers = Object.keys(controller.lastTriggered).length > 0
  useEffect(() => {
    if (!hasTriggers) return
    const timer = window.setInterval(() => setObserved(Date.now()), 15000)
    return () => window.clearInterval(timer)
  }, [hasTriggers])
  return <section className="vp-alert-dock" aria-label="Volume profile alerts">
    {!controller.monitors.some(monitor => monitor.symbol === symbol) && <button type="button" disabled={!canMonitor || !symbol}
      onClick={() => controller.monitor(symbol, timeframe, lookback)}>Monitor this symbol</button>}
    <AlertSoundControls name="VP alert" controller={controller.sound} storageError={controller.sound.storageError} />
    {replayTest && <label className="vp-replay-toggle"><input type="checkbox" checked={replayTest.enabled} disabled={!replayTest.available}
      onChange={event => replayTest.change(event.target.checked)} /> Test alerts in replay</label>}
    {controller.monitors.length ? <ul>
      {controller.monitors.map(monitor => {
        const replayWindow = replayTest?.enabled && monitor.symbol === symbol ? { timeframe, lookback } : undefined
        const key = `${replayWindow ? 'replay:' : ''}${monitor.broker}:${monitor.symbol}`
        return <MonitorCard key={monitor.symbol} monitor={monitor} reading={controller.readings[key]}
          replayWindow={replayWindow} timing={replayWindow ? 'close' : timing} onUpdate={controller.update}
          triggerAge={controller.lastTriggered[key] === undefined ? undefined : Math.max(0, Math.floor((observed - controller.lastTriggered[key]) / 60000))}
          onRemove={() => controller.remove(monitor.symbol)} onSelect={() => onSelectSymbol(monitor.symbol)} />
      })}
    </ul> : <p>Monitor a symbol to see its live Automatic profile and set alerts.</p>}
  </section>
}
