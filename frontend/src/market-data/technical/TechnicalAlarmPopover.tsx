import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { AlertSoundFields } from '../../price-alerts/AlertSoundControls'
import type { ChartTimeframe } from '../contracts/ChartTimeframe'
import type { useTechnicalMonitor } from './use-technical-monitor'
import '../chart-settings/anchored-settings-popover.css'

export function TechnicalAlarmPopover({ alarm, timeframes }: {
  alarm: ReturnType<typeof useTechnicalMonitor>['alarm']; timeframes: ChartTimeframe[]
}) {
  const [menu, setMenu] = useState<{ anchor: HTMLButtonElement; position: CSSProperties }>()
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()

  useEffect(() => {
    if (!menu) return
    const { anchor } = menu
    const close = () => setMenu(undefined)
    const outside = (event: PointerEvent) => {
      const path = event.composedPath()
      if (!path.includes(anchor) && (!panel.current || !path.includes(panel.current))) close()
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close()
      anchor.focus()
    }
    panel.current?.querySelector('input')?.focus()
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('resize', close)
    }
  }, [menu])

  function toggle(anchor: HTMLButtonElement) {
    if (menu) { setMenu(undefined); return }
    const rect = anchor.getBoundingClientRect()
    const width = Math.min(328, window.innerWidth - 16)
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))
    const above = rect.top - 14, below = window.innerHeight - rect.bottom - 14
    const position = above > below ? { left, bottom: window.innerHeight - rect.top + 6, maxHeight: Math.max(0, above) }
      : { left, top: rect.bottom + 6, maxHeight: Math.max(0, below) }
    setMenu({ anchor, position })
  }

  return <>
    <button type="button" aria-haspopup="dialog" aria-expanded={!!menu} aria-controls={menu ? id : undefined}
      onClick={event => toggle(event.currentTarget)}>Alarm setting</button>
    {menu && createPortal(<div ref={panel} id={id} className="anchored-settings-popover technical-alarm-popover"
      role="dialog" aria-labelledby={`${id}-title`} style={menu.position}>
      <header><strong id={`${id}-title`}>Alarm setting</strong>
        <button type="button" aria-label="Close alarm settings" onClick={() => { setMenu(undefined); menu.anchor.focus() }}>×</button>
      </header>
      <div className="technical-alarm-popover-body">
        <div className="technical-notification-controls">
          <label><input type="checkbox" checked={alarm.notifyOnCross} disabled={alarm.notificationBusy}
            onChange={event => void alarm.setNotifyOnCross(event.currentTarget.checked)} /> Desktop notifications</label>
          <button type="button" disabled={!alarm.notifyOnCross || alarm.notificationBusy} onClick={alarm.testNotification}>Test notification</button>
        </div>
        {alarm.notificationError && <p role="alert">{alarm.notificationError}</p>}
        <AlertSoundFields name="Crossover alert" controller={alarm} storageError={alarm.storageError} />
        <fieldset className="technical-watchlist">
          <legend>Alert timeframes</legend>
          <div className="technical-watchlist-controls">
            <label><input type="checkbox" checked={alarm.timeframes === null} onChange={event =>
              alarm.setTimeframes(event.currentTarget.checked ? null : [...timeframes])} /> All watched</label>
            {timeframes.map(frame => <label key={frame}>
              <input type="checkbox" checked={alarm.timeframes === null || alarm.timeframes.includes(frame)}
                disabled={alarm.timeframes === null} onChange={event => {
                  const frames = alarm.timeframes ?? []
                  alarm.setTimeframes(event.currentTarget.checked ? [...frames, frame] : frames.filter(value => value !== frame))
                }} /> {frame}
            </label>)}
          </div>
        </fieldset>
        {(alarm.notifyOnCross || alarm.playSound) &&
          !timeframes.some(frame => alarm.timeframes === null || alarm.timeframes.includes(frame)) &&
          <p role="status">{timeframes.length ? 'Select at least one alert timeframe.' : 'Add a watched timeframe in Edit to receive alerts.'}</p>}
      </div>
    </div>, menu.anchor.ownerDocument.body)}
  </>
}
