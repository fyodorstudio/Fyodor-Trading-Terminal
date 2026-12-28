import { memo } from 'react'
import { AlertDock } from '../alert'
import { AlarmControls } from './AlarmControls'
import { useAlarms } from './useAlarms'
import './events-alarms.css'
import type { AlertFocus } from '../alert/model/alert-focus'

export const EventsDock = memo(function EventsDock({ sourceId, focus }: {
  sourceId: string | null; focus?: AlertFocus | null
}) {
  const alarms = useAlarms()
  return <section className="events-alarm-dock" aria-label="Alert">
    {sourceId ? <AlertDock key={sourceId} sourceId={sourceId} alarms={alarms} focus={focus} />
      : <div className="alert-date-dock">
        <header className="alert-date-header"><AlarmControls alarms={alarms} /></header>
        <p className="alert-feed-message" role="status">Waiting for calendar source.</p>
      </div>}
  </section>
})
