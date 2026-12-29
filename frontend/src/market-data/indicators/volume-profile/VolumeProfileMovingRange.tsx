import { useRef, useState, type PointerEvent } from 'react'
import type { IChartApi, ISeriesApi, Time } from 'lightweight-charts'
import { useDrawingViewport } from '../../chart-drawings/useDrawingViewport'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { movingProfileWindow } from './volume-profile'
import { cameraProfileWindow, profileBarAt, profileBarCoordinate } from './volume-profile-overlay'
import type { VolumeProfilePreferences, VolumeProfileStyle } from './volume-profile-preferences'

type WindowSettings = Pick<VolumeProfilePreferences, 'lookbackMinutes' | 'anchorRatio'>
type Edge = 'lookbackMinutes' | 'anchorRatio'

export function VolumeProfileMovingRange({ chart, series, bars, step, settings, rangeBox, automatic, interactive, onChange }: {
  chart: IChartApi; series: ISeriesApi<'Candlestick', Time>; bars: readonly OhlcBar[]; step: number
  settings: WindowSettings; automatic: boolean; interactive: boolean
  rangeBox: VolumeProfileStyle['rangeBox']
  onChange: (changes: Partial<WindowSettings>) => void
}) {
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<{ id: number; edge: Edge } | null>(null)
  const [draft, setDraft] = useState<Partial<WindowSettings> | null>(null)
  const { width, height } = useDrawingViewport(chart, series, svg, 'time')
  const { lookbackMinutes, anchorRatio } = { ...settings, ...draft }
  const paneWidth = chart.timeScale().width()
  const range = automatic ? movingProfileWindow(bars, step, lookbackMinutes) : cameraProfileWindow(chart, bars, step, lookbackMinutes, anchorRatio)
  const right = range && profileBarCoordinate(chart, bars, step, range.right)
  const left = range && profileBarCoordinate(chart, bars, step, range.left)

  function change(event: PointerEvent<SVGSVGElement>, edge: Edge): Partial<WindowSettings> | null {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left
    if (edge === 'anchorRatio') return paneWidth > 0 ? { anchorRatio: Math.min(1, Math.max(0, x / paneWidth)) } : null
    const logical = profileBarAt(chart, bars, step, x)
    return logical === null || !range ? null
      : { lookbackMinutes: Math.max(1, Math.round((range.right - logical) * step / 60)) }
  }
  function clear() { drag.current = null; setDraft(null) }

  return <svg ref={svg} className="volume-profile-cutoff volume-profile-moving" aria-label="Moving Volume Profile window"
    style={{ width, height }}
    onPointerDown={event => {
      const edge = (event.target as SVGElement).getAttribute('data-edge')
      if (!interactive || (edge !== 'lookbackMinutes' && edge !== 'anchorRatio') || event.button !== 0 || drag.current) return
      event.stopPropagation()
      drag.current = { id: event.pointerId, edge }
      event.currentTarget.setPointerCapture(event.pointerId)
    }}
    onPointerMove={event => {
      if (drag.current?.id === event.pointerId) setDraft(change(event, drag.current.edge))
    }}
    onPointerUp={event => {
      const pointer = drag.current
      if (!pointer || pointer.id !== event.pointerId) return
      const next = draft ? change(event, pointer.edge) : null
      clear()
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      if (next) onChange(next)
    }}
    onPointerCancel={clear} onLostPointerCapture={clear}>
    {left !== null && right !== null && right > left && <rect className="volume-profile-moving-box"
      fill={rangeBox.color} fillOpacity={rangeBox.opacity / 100} stroke={rangeBox.color} strokeOpacity={0.55}
      x={left} y={0} width={right - left} height={height} />}
    {interactive && ([['lookbackMinutes', left, 'Resize Volume Profile window'],
      ['anchorRatio', right, 'Set Volume Profile window position']] as const).map(([edge, x, name]) =>
      (edge !== 'anchorRatio' || !automatic) && x !== null && x >= 0 && x <= width && <rect key={edge} className="volume-profile-cutoff-handle"
        data-edge={edge} aria-label={name} role="slider" aria-valuemin={edge === 'lookbackMinutes' ? 1 : 0}
        aria-valuemax={edge === 'anchorRatio' ? 100 : undefined}
        aria-valuenow={edge === 'anchorRatio' ? Math.round(anchorRatio * 100) : lookbackMinutes}
        aria-valuetext={edge === 'lookbackMinutes' ? `${lookbackMinutes} chart minutes` : undefined}
        tabIndex={0} x={x - 5} y={0} width={10} height={height}
        onKeyDown={event => {
          const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
          if (!direction) return
          event.preventDefault()
          event.stopPropagation()
          if (edge === 'anchorRatio') {
            const nextX = range && profileBarCoordinate(chart, bars, step, range.right + direction)
            if (nextX !== null && paneWidth > 0) onChange({ anchorRatio: Math.max(0, Math.min(1, nextX / paneWidth)) })
          }
          else onChange({ lookbackMinutes: Math.max(1, lookbackMinutes - direction * step / 60) })
        }} />)}
  </svg>
}
