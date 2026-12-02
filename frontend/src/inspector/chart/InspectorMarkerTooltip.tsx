import { useLayoutEffect, useMemo, useRef } from 'react'
import { formatAppTimestamp, type TimeDisplayPreference } from '../../appearance/time-display/time-display-preference'
import type { EconomicCalendarEvent } from '../../economic-calendar/contracts/calendar-event'
import { actualImpact } from '../../economic-calendar/presentation/actual-impact'
import { formatInspectorValue } from '../readings/reading-values'
import { inspectorEventChartTime, isInspectorDateOnly } from '../releases/group-releases'
import type { InspectorMarker } from './build-markers'

function groupTooltipEvents(markers: readonly InspectorMarker[], beforeChartTime?: number) {
  const groups = new Map<number | string, EconomicCalendarEvent[]>()
  const seen = new Set<string>()
  for (const { release } of markers) {
    for (const event of release.events) {
      if (seen.has(event.value_id)) continue
      if (beforeChartTime !== undefined && (inspectorEventChartTime(event) ?? Infinity) >= beforeChartTime) continue
      seen.add(event.value_id)
      const time = isInspectorDateOnly(event) && event.server_time_seconds > 0 ?
        new Date(event.server_time_seconds * 1000).toISOString().slice(0, 10) : event.release_at ?? ''
      const events = groups.get(time)
      if (events) events.push(event)
      else groups.set(time, [event])
    }
  }
  const order = (time: number | string) => typeof time === 'number' ? time : time ? Date.parse(time) : Infinity
  return [...groups].sort(([a], [b]) => order(a) - order(b))
}

export function InspectorMarkerTooltip({ id, anchor, x, markers, timeDisplay, beforeChartTime, onEnter, onLeave }: {
  id: string; anchor: HTMLButtonElement; x: number; markers: readonly InspectorMarker[]; timeDisplay: TimeDisplayPreference
  beforeChartTime?: number
  onEnter: () => void; onLeave: () => void
}) {
  const tooltip = useRef<HTMLDivElement>(null)
  const groups = useMemo(() => groupTooltipEvents(markers, beforeChartTime), [markers, beforeChartTime])
  useLayoutEffect(() => {
    const card = tooltip.current, layer = card?.parentElement, pane = layer?.parentElement
    if (!card || !layer || !pane) return
    function position() {
      if (!card || !layer || !pane) return
      const bounds = pane.getBoundingClientRect(), origin = layer.getBoundingClientRect(), icon = anchor.getBoundingClientRect()
      const width = Math.min(360, Math.max(0, bounds.width - 12))
      card.style.width = `${width}px`
      card.style.left = `${Math.max(bounds.left + 6, Math.min(icon.left, bounds.right - width - 6)) - origin.left}px`
      const above = icon.top - bounds.top - 10, below = bounds.bottom - icon.bottom - 10
      const placeAbove = above >= Math.min(card.scrollHeight, 340) || above >= below
      card.style.maxHeight = `${Math.max(0, Math.min(340, placeAbove ? above : below))}px`
      card.style.top = `${(placeAbove ? icon.top - 4 - card.offsetHeight : icon.bottom + 4) - origin.top}px`
    }
    position()
    const observer = window.ResizeObserver ? new window.ResizeObserver(position) : null
    observer?.observe(pane)
    observer?.observe(anchor)
    return () => observer?.disconnect()
  }, [anchor, x, groups, timeDisplay])
  return <div ref={tooltip} id={id} className="inspector-marker-tooltip" role="tooltip" onPointerEnter={onEnter} onPointerLeave={onLeave}>
    {groups.map(([time, events]) => <section key={time}>
      <time dateTime={typeof time === 'number' ? new Date(time).toISOString() : time || undefined}>
        {typeof time === 'number' ? time % 60_000 === 0 ? formatAppTimestamp(time, timeDisplay) :
          `${formatAppTimestamp(time, timeDisplay, 'date')} ${formatAppTimestamp(time, timeDisplay, 'time')}` : time ? `${time} · Date only` : 'Time unavailable'}
      </time>
      {events.map(event => <div className="inspector-marker-reading" key={event.value_id}>
        <strong><span className={`inspector-currency-${event.currency}`}>{event.currency}</span> {event.name || `MT5 event ${event.event_id}`}
          {event.release_stage && ` · ${event.release_stage}`}</strong>
        <table><thead><tr><th scope="col">Actual</th><th scope="col">Forecast</th><th scope="col">Previous</th></tr></thead>
          <tbody><tr><td data-mt5-impact={actualImpact(event.actual, event.impact)}>{formatInspectorValue(event.actual, event)}</td>
            <td>{formatInspectorValue(event.forecast, event)}</td><td>{formatInspectorValue(event.previous, event)}</td></tr></tbody></table>
        {event.availability === 'not-returned-by-latest-query' && event.actual === null && <small>Last known schedule</small>}
      </div>)}
    </section>)}
  </div>
}
