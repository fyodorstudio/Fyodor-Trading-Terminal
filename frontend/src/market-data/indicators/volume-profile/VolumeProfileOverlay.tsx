import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import type { IChartApi, ISeriesApi, LogicalRange, Time } from 'lightweight-charts'
import { useDrawingViewport } from '../../chart-drawings/useDrawingViewport'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { cameraProfileWindow, createVolumeProfileOverlay, profileBarAt, profileBarCoordinate, type FixedProfileWindow } from './volume-profile-overlay'
import { applyProfileSensitivity, calculateProfileValueArea, movingProfileWindow, profileCandleWindow, profileFromCutoff, profileRowResolutions, type ProfileMode } from './volume-profile'
import { useVolumeProfile } from './useVolumeProfile'
import { VolumeProfileCutoff } from './VolumeProfileCutoff'
import { VolumeProfileMovingRange } from './VolumeProfileMovingRange'
import { VolumeProfileZoneReadout, type ProfileZoneSound } from './VolumeProfileZoneReadout'
import { profileModeOptions, type VolumeProfilePreferences, type VolumeProfileStyle } from './volume-profile-preferences'
import { createVolumeProfileTooltip } from './volume-profile-tooltip'
import './volume-profile.css'

type Chart = { chart: IChartApi; series: ISeriesApi<'Candlestick', Time>; bars: readonly OhlcBar[]; step: number }
export type VolumeProfileOptions = {
  symbol: string; scope: string; generation: number; precision: number; connected: boolean; brokerOffset: number
  replayEnd?: number | null
  replaySeekRevision?: number | null
  replayFocusRevision?: number | null
  replayAnchorTime?: number | null
  drawingActive: boolean; onStartDrawing: () => void
  preferences: VolumeProfilePreferences; onChangePreferences: (patch: Partial<VolumeProfilePreferences>) => void
  onMonitor?: () => void
  zoneSound: ProfileZoneSound
}

export function VolumeProfileOverlay({ chart, series, bars, step, toolbar, symbol, scope, generation, precision, connected, brokerOffset, replayEnd, replaySeekRevision, replayFocusRevision, replayAnchorTime,
  drawingActive, onStartDrawing, preferences, onChangePreferences, onMonitor, zoneSound }: Chart & VolumeProfileOptions & { toolbar: HTMLElement }) {
  const { mode, cutoffSide, anchorRatio, view, rowResolution, sensitivity } = preferences
  const { pocRows, hvnRanges, lvnRanges, valueAreaPercent } = sensitivity
  const automatic = view === 'automatic'
  const moving = automatic || mode === 'visible'
  const lookbackMinutes = automatic ? preferences.autoLookbackMinutes : preferences.lookbackMinutes
  const [selected, setSelected] = useState<{ scope: string; window: FixedProfileWindow } | null>(null)
  const [line, setLine] = useState<{ scope: string; time: number } | null>(null)
  const [drawing, setDrawing] = useState<string | null>(null)
  const [visible, setVisible] = useState<LogicalRange | null>(null)
  const overlay = useRef<ReturnType<typeof createVolumeProfileOverlay> | null>(null)
  const tooltip = useRef<ReturnType<typeof createVolumeProfileTooltip> | null>(null)
  const verticalLine = !automatic && mode === 'cutoff'
  const fixed = !automatic && mode === 'fixed' && selected?.scope === scope ? selected.window : null
  const cutoff = verticalLine && line?.scope === scope ? line.time : null
  const drawingKey = `${scope}:${view}:${mode}`
  const picking = drawing === drawingKey && !drawingActive && connected && !automatic
  const directional = preferences.barStyle !== 'total'
  const canInspect = directional && !picking && !drawingActive && connected
  const selectedRange = !automatic && mode === 'fixed' ? fixed
    : verticalLine ? cutoff === null ? null : profileFromCutoff(bars, cutoff, step, cutoffSide)
    : automatic ? movingProfileWindow(bars, step, lookbackMinutes)
    : visible && cameraProfileWindow(chart, bars, step, lookbackMinutes, anchorRatio)
  const range = selectedRange && replayEnd != null ? selectedRange.from < replayEnd
    ? { from: selectedRange.from, to: Math.min(selectedRange.to, replayEnd) } : null
    : selectedRange
  const replayScope = automatic ? `${replayFocusRevision}:${replayAnchorTime}:${lookbackMinutes}` : replaySeekRevision
  const profileScope = `${scope}:${step}:${automatic ? 'automatic' : mode}:${replayEnd == null ? 'live' : `replay:${replayScope}`}${verticalLine ? `:${cutoffSide}` : ''}`
  const { current, profile: loadedProfile, retry } = useVolumeProfile(symbol, profileScope,
    generation, brokerOffset, connected ? range : null, replayEnd == null, !automatic && moving, undefined,
    automatic && replayEnd != null, directional, rowResolution)
  const classifiedProfile = useMemo(() => loadedProfile && applyProfileSensitivity(loadedProfile, { pocRows, hvnRanges, lvnRanges }),
    [loadedProfile, pocRows, hvnRanges, lvnRanges])
  const profile = connected && range ? classifiedProfile : null
  const valueArea = useMemo(() => profile && calculateProfileValueArea(profile, valueAreaPercent), [profile, valueAreaPercent])
  if (drawing !== null && (drawingActive || drawing !== drawingKey)) setDrawing(null)

  useLayoutEffect(() => {
    if (!moving) return
    const scale = chart.timeScale()
    const update = (range: LogicalRange | null) => setVisible(range)
    const resize = () => {
      const range = scale.getVisibleLogicalRange()
      update(range && { ...range })
    }
    resize()
    scale.subscribeVisibleLogicalRangeChange(update)
    scale.subscribeSizeChange(resize)
    return () => {
      scale.unsubscribeVisibleLogicalRangeChange(update)
      scale.unsubscribeSizeChange(resize)
    }
  }, [chart, moving])
  useLayoutEffect(() => {
    const pane = createVolumeProfileOverlay(chart, series)
    overlay.current = pane
    return () => { overlay.current = null; pane.destroy() }
  }, [chart, series])
  useLayoutEffect(() => {
    const getRow = overlay.current?.rowAt
    if (!canInspect || !getRow) return
    const inspector = createVolumeProfileTooltip(chart, getRow)
    tooltip.current = inspector
    return () => { tooltip.current = null; inspector.destroy() }
  }, [chart, series, canInspect])
  useLayoutEffect(() => {
    overlay.current?.sync(profile, preferences, fixed, bars, step, valueArea)
    tooltip.current?.refresh()
  }, [profile, preferences, fixed, bars, step, valueArea])
  useEffect(() => {
    if (!fixed || picking || drawingActive) return
    const element = chart.chartElement()
    const clearOnRightClick = (event: MouseEvent) => {
      if (event.button !== 2) return
      const pane = chart.panes()[0].getHTMLElement() ?? element
      const { left, top } = pane.getBoundingClientRect()
      const leftAxis = chart.options().leftPriceScale.visible ? chart.priceScale('left').width() : 0
      const { width, height } = chart.paneSize(0)
      const x = event.clientX - left - leftAxis, y = event.clientY - top
      if (x < 0 || x >= width || y < 0 || y >= height || !overlay.current?.containsFixed(x, y)) return
      event.preventDefault()
      setSelected(null)
    }
    element.addEventListener('contextmenu', clearOnRightClick)
    return () => element.removeEventListener('contextmenu', clearOnRightClick)
  }, [chart, fixed, picking, drawingActive])

  const status = !connected ? 'Waiting for MT5.'
    : picking ? verticalLine ? 'Click a candle to place the line. Esc cancels.' : 'Drag across the candles. Esc cancels.'
    : !automatic && mode === 'fixed' && !fixed ? 'Draw a range to start.'
    : verticalLine && cutoff === null ? 'Place a line to set the boundary.'
    : !range ? verticalLine ? 'No candles on this side of the line.' : moving && !automatic ? 'No candles in the box.' : 'No visible candles.'
    : current?.failed && !current.loading ? 'Could not finish loading tick history.'
    : current?.incomplete && !current.loading ? profile ? 'Partial profile · tick history has gaps.' : 'No exact ticks available for this range.'
    : !current || current.loading ? (current?.total ? `Tick history · ${current.checked}/${current.total} days checked`
      : `${profile ? 'Updating' : 'Reading'} tick history…`)
    : !profile ? 'No ticks in this range.' : null
  const poc = profile?.poc
  const sizeText = moving ? `${lookbackMinutes} min` : range ? `${(range.to - range.from) / 60} min` : '—'
  const pocPrice = poc ? ((poc.low + poc.high) / 2).toFixed(precision) : undefined
  const zoneWindow = automatic ? lookbackMinutes : verticalLine ? [mode, cutoffSide, cutoff] : [mode, selectedRange?.from, selectedRange?.to]
  const zoneKey = JSON.stringify([scope, step, view, zoneWindow, rowResolution, pocRows, hvnRanges, lvnRanges, connected, replayEnd != null])
  return <>
    {createPortal(<div className="volume-profile-controls" role="group" aria-label="Tick Volume Profile">
      <div className="volume-profile-controls-row">
        <div className="volume-profile-views" role="group" aria-label="Volume Profile mode">
          <button type="button" aria-label="Manual" title="Manual" aria-pressed={!automatic} onClick={() => onChangePreferences({ view: 'manual' })}>M</button>
          <button type="button" aria-label="Automatic" title="Automatic" aria-pressed={automatic} onClick={() => onChangePreferences({ view: 'automatic' })}>A</button>
        </div>
        {!automatic && <select aria-label="Volume profile range" value={mode} onChange={event => {
          const mode = event.target.value as ProfileMode
          onChangePreferences({ mode }); setDrawing(null)
        }}>
          {profileModeOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>}
        {verticalLine && <label className="volume-profile-side">Calculation side
          <select aria-label="Volume profile calculation side" value={cutoffSide}
            onChange={event => onChangePreferences({ cutoffSide: event.target.value === 'left' ? 'left' : 'right' })}>
            <option value="left">Left</option><option value="right">Right</option>
          </select>
        </label>}
        {!automatic && <button type="button" aria-pressed={picking} disabled={!connected || !bars.length}
          onClick={() => { if (!picking) onStartDrawing(); setDrawing(picking ? null : drawingKey) }}>
          {picking ? 'Cancel' : verticalLine ? 'Place line' : 'Draw range'}
        </button>}
        {automatic && onMonitor && <button type="button" onClick={onMonitor}>Monitor this symbol</button>}
        <div className="volume-profile-readout">
          <span aria-hidden="true">|</span>
          <label className="volume-profile-value volume-profile-row-resolution" title="Target number of price rows">
            ROW RES <input type="range" min={0} max={profileRowResolutions.length - 1} step={1}
              value={profileRowResolutions.indexOf(rowResolution)} aria-label="Row resolution" aria-valuetext={`${rowResolution} target rows`}
              onChange={event => onChangePreferences({ rowResolution: profileRowResolutions[event.currentTarget.valueAsNumber] })} />
            <b aria-hidden="true">{rowResolution}</b>
          </label>
          <span aria-hidden="true">|</span>
          <span className="volume-profile-value">BOX SIZE <b>({moving
            ? <BoxSizeEditor key={drawingKey} minutes={lookbackMinutes}
              onChange={minutes => onChangePreferences(automatic ? { autoLookbackMinutes: minutes } : { lookbackMinutes: minutes })} />
            : sizeText})</b> |</span>
          <VolumeProfileZoneReadout key={zoneKey} rows={profile?.rows} confirmed={Boolean(current && !current.loading && !current.incomplete)}
            price={bars.at(-1)?.close} pocPrice={pocPrice} precision={precision} replayEnd={replayEnd} replayFocusRevision={replayFocusRevision} sound={zoneSound} />
          {current?.incomplete && !current.loading && <button type="button" onClick={retry}>Retry</button>}
          <span role="status" title={status ?? undefined}>{status}</span>
        </div>
      </div>
    </div>, toolbar)}
    {picking && !verticalLine && <FixedProfilePicker chart={chart} series={series} bars={bars} step={step}
      rangeBox={preferences.rangeBox} onCancel={() => setDrawing(null)}
      onSelect={(window, box) => {
        if (moving) onChangePreferences(box)
        else setSelected({ scope, window })
        setDrawing(null)
      }} />}
    {moving && visible && bars.length > 0 && <VolumeProfileMovingRange chart={chart} series={series} bars={bars} step={step} automatic={automatic}
      settings={{ lookbackMinutes, anchorRatio }} rangeBox={preferences.rangeBox} interactive={!picking && !drawingActive && connected}
      onChange={changes => automatic ? onChangePreferences({ autoLookbackMinutes: changes.lookbackMinutes }) : onChangePreferences(changes)} />}
    {verticalLine && (picking || cutoff !== null) && <VolumeProfileCutoff chart={chart} series={series} bars={bars} step={step}
      cutoff={cutoff} placing={picking} interactive={connected && !drawingActive} onCancel={() => setDrawing(null)}
      onSelect={time => { setLine({ scope, time }); setDrawing(null) }} />}
  </>
}

function BoxSizeEditor({ minutes, onChange }: { minutes: number; onChange: (minutes: number) => void }) {
  const [editing, setEditing] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  useLayoutEffect(() => {
    if (editing) {
      input.current?.focus()
      input.current?.select()
    } else if (restoreFocus.current) {
      restoreFocus.current = false
      trigger.current?.focus()
    }
  }, [editing])

  function finish(field: HTMLInputElement, keyboard: boolean, cancel = false) {
    const value = field.valueAsNumber
    if (!cancel && (!Number.isSafeInteger(value) || value < 1)) {
      if (keyboard) { field.reportValidity(); return }
    } else if (!cancel && value !== minutes) onChange(value)
    restoreFocus.current = keyboard
    setEditing(false)
  }

  return <>{editing ? <input ref={input} className="volume-profile-size-input" aria-label="Box Size in minutes" type="number"
    min={1} max={Number.MAX_SAFE_INTEGER} step={1} required defaultValue={minutes} style={{ width: `${Math.max(5, String(minutes).length)}ch` }}
    onBlur={event => finish(event.currentTarget, false)}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.key !== 'Enter' && event.key !== 'Escape') return
      event.preventDefault()
      finish(event.currentTarget, true, event.key === 'Escape')
    }} />
    : <button ref={trigger} type="button" className="volume-profile-size-trigger" aria-label={`Edit Box Size in minutes, currently ${minutes}`}
      title="Double-click to edit Box Size" onDoubleClick={() => setEditing(true)}
      onClick={event => { if (event.detail === 0) setEditing(true) }}>{minutes}</button>} min</>
}

type Point = { x: number; y: number }
function FixedProfilePicker({ chart, series, bars, step, rangeBox, onSelect, onCancel }: Chart & {
  rangeBox: VolumeProfileStyle['rangeBox']
  onSelect: (window: FixedProfileWindow, box: { lookbackMinutes: number; anchorRatio: number }) => void; onCancel: () => void
}) {
  const ref = useRef<SVGSVGElement>(null)
  const { width, height } = useDrawingViewport(chart, series, ref)
  const start = useRef<{ point: Point; pointer: number }>(null)
  const [preview, setPreview] = useState<{ from: Point; to: Point } | null>(null)
  useEffect(() => {
    ref.current?.focus()
  }, [])
  function point(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: Math.max(0, Math.min(width, event.clientX - rect.left)), y: Math.max(0, Math.min(height, event.clientY - rect.top)) }
  }
  function finish(event: PointerEvent<SVGSVGElement>) {
    const origin = start.current
    if (origin?.pointer !== event.pointerId) return
    start.current = null
    setPreview(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    const end = point(event)
    const scale = chart.timeScale()
    const first = profileBarAt(chart, bars, step, origin.point.x, true), last = profileBarAt(chart, bars, step, end.x, true)
    if (first === null || last === null) return
    const range = profileCandleWindow(bars, Math.round(first), Math.round(last), step)
    const price1 = series.coordinateToPrice(origin.point.y), price2 = series.coordinateToPrice(end.y)
    const right = Math.min(bars.length - 1, Math.round(Math.max(first, last)))
    const left = Math.max(0, Math.round(Math.min(first, last)))
    const rightX = profileBarCoordinate(chart, bars, step, right + 0.5)
    if (range && price1 !== null && price2 !== null && rightX !== null && scale.width() > 0) onSelect({ ...range, price1, price2 }, {
      lookbackMinutes: (right - left + 1) * step / 60,
      anchorRatio: Math.min(1, Math.max(0, rightX / scale.width())),
    })
  }
  return <svg className="volume-profile-picker" aria-label="Draw volume profile range" tabIndex={0} ref={ref}
    style={{ width, height }} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onCancel() } }}
    onPointerDown={event => {
      if (event.button !== 0 || start.current) return
      const from = point(event)
      start.current = { point: from, pointer: event.pointerId }
      setPreview({ from, to: from })
      event.currentTarget.setPointerCapture(event.pointerId)
    }}
    onPointerMove={event => {
      const origin = start.current
      if (origin?.pointer === event.pointerId) setPreview({ from: origin.point, to: point(event) })
    }}
    onPointerUp={finish}
    onLostPointerCapture={() => { start.current = null; setPreview(null) }}
    onPointerCancel={() => { start.current = null; setPreview(null) }}>
    {preview && <rect x={Math.min(preview.from.x, preview.to.x)} y={Math.min(preview.from.y, preview.to.y)}
      fill={rangeBox.color} fillOpacity={rangeBox.opacity / 100} stroke={rangeBox.color} strokeOpacity={0.85}
      width={Math.abs(preview.from.x - preview.to.x)} height={Math.abs(preview.from.y - preview.to.y)} />}
  </svg>
}
