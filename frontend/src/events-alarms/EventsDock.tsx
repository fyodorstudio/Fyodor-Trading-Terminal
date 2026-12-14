import { memo } from 'react'
import { AlertDock } from '../alert'
import { AlarmControls } from './AlarmControls'
import { useAlarms } from './useAlarms'
import './events-alarms.css'
import type { AlertFocus } from '../alert/model/alert-focus'

export const EventsDock = memo(function EventsDock({ brokerId, focus }: {
  brokerId: string | null; focus?: AlertFocus | null
}) {
  const alarms = useAlarms()
  return <section className="events-alarm-dock" aria-label="Alert">
    {brokerId?.startsWith('Pepperstone-') ? <AlertDock key={brokerId} sourceId={brokerId} alarms={alarms} focus={focus} />
      : <div className="alert-date-dock">
        <header className="alert-date-header"><AlarmControls alarms={alarms} /></header>
        <p className="alert-feed-message" role="status">{brokerId
          ? `Calendar alerts are unavailable for ${brokerId}.` : 'Connect the selected broker to load its calendar alerts.'}</p>
      </div>}
  </section>
})
