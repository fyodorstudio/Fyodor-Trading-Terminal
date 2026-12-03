import { majorCurrencies } from '../economic-calendar/forex/currencies'
import { currencyColorStyle, type CurrencyColors } from './currency-colors'
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { IChartApi, MouseEventParams, Time } from 'lightweight-charts'
import type { TimeDisplayPreference } from '../appearance/time-display/time-display-preference'
import { symbolGlyph } from '../economic-calendar/presentation/event-symbols'
import type { InspectorMarker } from './inspector-data'
import { indexMarkers, projectMarkers, sameMarkerClusters, type MarkerCluster } from './chart/marker-projection'
import { markerLabel } from './chart/marker-label'
import { InspectorCalendarIcon } from './chart/InspectorCalendarIcon'
import { InspectorMarkerTooltip } from './chart/InspectorMarkerTooltip'
import './inspector.css'

function InspectorChartMarkersComponent({ chartApi, markers, timeDisplay, onSelectRelease, currencyColors = {}, onStackRows, beforeChartTime, showUpcoming }: {
  onStackRows?: (rows: number) => void
  beforeChartTime?: number
  showUpcoming?: boolean
  currencyColors?: CurrencyColors
  chartApi: IChartApi; markers: InspectorMarker[]; timeDisplay: TimeDisplayPreference; onSelectRelease: (id: string) => void
}) {
  const [positions, setPositions] = useState<MarkerCluster[]>([])
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [tooltip, setTooltip] = useState<{ id: string; anchor: HTMLButtonElement } | null>(null)
  const tooltipId = useId()
  const dismissTimer = useRef<number | undefined>(undefined)
  const keepTooltip = () => window.clearTimeout(dismissTimer.current)
  const closeTooltip = () => { keepTooltip(); setTooltip(null) }
  const scheduleTooltipClose = () => { keepTooltip(); dismissTimer.current = window.setTimeout(() => setTooltip(null), 150) }
  useEffect(() => () => window.clearTimeout(dismissTimer.current), [])
  const rows = Math.max(1, ...positions.map(cluster => cluster.markers[0].release.daily ? cluster.markers.length : 1))
  useLayoutEffect(() => { onStackRows?.(rows) }, [rows, onStackRows])
  useEffect(() => {
    if (expandedId === null) return
    const dismiss = (event: MouseEventParams<Time>) => {
      if (event.point) setExpandedId(null)
    }
    chartApi.subscribeClick(dismiss)
    return () => chartApi.unsubscribeClick(dismiss)
  }, [chartApi, expandedId])
  const index = useMemo(() => indexMarkers(markers), [markers])
  useEffect(() => {
    const scale = chartApi.timeScale()
    let frame: number | null = null
    function update() {
      frame = null
      const clusters = projectMarkers(scale, index)
      setPositions(previous => sameMarkerClusters(previous, clusters) ? previous : clusters)
      // An off-screen or regrouped anchor ends this interaction. Returning to
      // the same candle must not reopen a chooser from an earlier chart view.
      setExpandedId((current) => current !== null && clusters.some((cluster) =>
        cluster.markers.length > 1 && cluster.markers[0].release.id === current) ? current : null)
      setTooltip(current => current && clusters.some(cluster => cluster.markers[0].release.daily ?
        cluster.markers.some(marker => marker.release.id === current.id) : cluster.markers[0].release.id === current.id) ? current : null)
    }
    const schedule = () => { if (frame === null) frame = window.requestAnimationFrame(update) }
    update()
    scale.subscribeVisibleLogicalRangeChange(schedule)
    scale.subscribeSizeChange(schedule)
    return () => { if (frame !== null) window.cancelAnimationFrame(frame); scale.unsubscribeVisibleLogicalRangeChange(schedule); scale.unsubscribeSizeChange(schedule) }
  }, [chartApi, index])
  if (!markers.length) return null
  const releaseTime = (marker: InspectorMarker) => markerLabel(marker, timeDisplay).time
  const description = (marker: InspectorMarker) => markerLabel(marker, timeDisplay).description
  const tooltipCluster = tooltip && positions.find(cluster => cluster.markers[0].release.daily ?
    cluster.markers.some(marker => marker.release.id === tooltip.id) : cluster.markers[0].release.id === tooltip.id)
  const tooltipProps = (id: string) => {
    const open = (anchor: HTMLButtonElement) => { keepTooltip(); if (expandedId === null) setTooltip({ id, anchor }) }
    return {
      'aria-describedby': tooltip?.id === id && tooltipCluster ? tooltipId : undefined,
      onPointerEnter: (event: React.PointerEvent<HTMLButtonElement>) => open(event.currentTarget),
      onPointerLeave: scheduleTooltipClose,
      onFocus: (event: React.FocusEvent<HTMLButtonElement>) => open(event.currentTarget),
      onBlur: closeTooltip,
      onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => { if (event.key === 'Escape') closeTooltip() },
    }
  }
  return <div className="inspector-chart-markers" style={currencyColorStyle(currencyColors)} aria-label="Inspector event symbols">
    {positions.map((cluster) => {
      const first = cluster.markers[0], multiple = cluster.markers.length > 1
      if (first.release.daily) return <div key={first.release.id} className="inspector-marker-cluster inspector-day-cluster" style={{ left: cluster.x }}>
        {cluster.markers.map(marker => <button type="button" key={marker.release.id}
          className={`inspector-chart-symbol inspector-day-symbol inspector-currency-${marker.release.currency}`}
          {...tooltipProps(marker.release.id)} aria-label={`Inspect ${description(marker)}`}
          onClick={() => { closeTooltip(); setExpandedId(null); onSelectRelease(marker.release.id) }}>
          <InspectorCalendarIcon /><span className="inspector-series-count">{marker.release.events.length}</span>
        </button>)}
      </div>
      const expanded = expandedId === first.release.id
      return <div key={first.release.id} className="inspector-marker-cluster" style={{ left: cluster.x }}>
        <button type="button" className="inspector-chart-symbol" {...tooltipProps(first.release.id)}
          aria-label={multiple ? `${cluster.markers.length} nearby Inspector releases` : `Inspect ${description(first)}`}
          aria-expanded={multiple ? expanded : undefined} onClick={() => {
            closeTooltip()
            if (multiple) setExpandedId(expanded ? null : first.release.id)
            else { setExpandedId(null); onSelectRelease(first.release.id) }
          }}>
          {majorCurrencies.map((currency) => {
            const items = cluster.markers.filter((marker) => marker.release.currency === currency)
            const count = items.reduce((sum, marker) => sum + (marker.release.sourceReleaseIds?.length ?? 1), 0)
            return items.length ? <span key={currency} className={`inspector-currency-${currency}`}>
              {symbolGlyph(items[0].symbol)}{(multiple || count > 1) && <sup>{count}</sup>}</span> : null
          })}
        </button>
        {multiple && expanded && <div className="inspector-marker-popup" style={{ left: cluster.x > chartApi.timeScale().width() / 2 ? -270 : 0 }}>
          <button type="button" onClick={() => setExpandedId(null)}>Close</button>
          {cluster.markers.map((marker) => <button type="button" key={marker.release.id}
            onClick={() => { onSelectRelease(marker.release.id); setExpandedId(null) }}>
            <span className={`inspector-currency-${marker.release.currency}`}>{symbolGlyph(marker.symbol)} {marker.release.currency}</span>
            {' · '}{releaseTime(marker)} · {marker.release.label}
          </button>)}
        </div>}
      </div>
    })}
    {tooltip && tooltipCluster && <InspectorMarkerTooltip id={tooltipId} anchor={tooltip.anchor} x={tooltipCluster.x}
      markers={tooltipCluster.markers[0].release.daily ? tooltipCluster.markers.filter(marker => marker.release.id === tooltip.id) : tooltipCluster.markers}
      timeDisplay={timeDisplay} beforeChartTime={beforeChartTime} showUpcoming={showUpcoming} onEnter={keepTooltip} onLeave={scheduleTooltipClose} />}
  </div>
}
export const InspectorChartMarkers = memo(InspectorChartMarkersComponent)
