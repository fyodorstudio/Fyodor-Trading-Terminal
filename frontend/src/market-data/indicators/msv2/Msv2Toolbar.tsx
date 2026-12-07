import type { TrendAlertOptions } from '../../../price-alerts/trend-alert'
import { trendAlertPoints, trendAlertPrice } from '../../../price-alerts/trend-alert'
import type { ChartDrawingPoint, ChartDrawingRecord } from '../../chart-drawings/chart-drawing-record'
import type { DrawingToolId } from '../../chart-drawings/drawing-tool'
import { useFloatingToolbar } from '../../chart-drawings/use-floating-toolbar'
import type { ChartTimeframe } from '../../contracts/ChartTimeframe'
import type { Msv2Lines } from './msv2-overlay'
import '../../chart-drawings/floating-drawing-toolbar.css'
import './msv2-toolbar.css'

const rows = [['upper', 'Upper'], ['middle', 'Middle'], ['lower', 'Lower']] as const

export function Msv2Toolbar({ lines, drawings, timeframe, precision, alertsAvailable, onCreate }: {
  lines?: Msv2Lines
  drawings: ChartDrawingRecord[]
  timeframe?: ChartTimeframe
  precision: number
  alertsAvailable: boolean
  onCreate: (tool: DrawingToolId, points: ChartDrawingPoint[], options?: TrendAlertOptions) => string
}) {
  const { toolbarRef, position, startDragging } = useFloatingToolbar('fyodor.msv2-toolbar-position.v1', { x: 14, y: 62 })

  return <div ref={toolbarRef} className="floating-drawing-toolbar msv2-toolbar"
    role="group" aria-label="MSV2 line actions" style={{ transform: `translate(${position.x}px, ${position.y}px)` }}>
    <div className="msv2-toolbar-heading">
      <button type="button" className="drawing-toolbar-handle" aria-label="Move MSV2 toolbar" title="Drag MSV2 toolbar"
        onPointerDown={startDragging}><span aria-hidden="true">⠿</span></button>
      <strong>MSV2</strong>
    </div>
    <div className="msv2-toolbar-lines">
      {rows.map(([key, label]) => {
        const line = lines?.[key]
        const saved = line && drawings.some(drawing => drawing.tool === 'trend-line' && drawing.timeframe === timeframe &&
          drawing.points.length === 2 && drawing.points.every((point, i) => point.time === line[i].time && point.price === line[i].price))
        const armed = line && drawings.some(drawing => {
          if (drawing.tool !== 'trend-price-alert' || !drawing.trendRay || drawing.timeframe !== timeframe) return false
          const trend = trendAlertPoints(drawing.points)
          return trend && trend[0].time === line[0].time && trend[0].price === line[0].price &&
            Math.abs(trendAlertPrice(trend, line[1].time, drawing.trendScale) - line[1].price) < 0.5 * 10 ** -precision
        })
        return <div className="msv2-toolbar-row" key={key}>
          <span>{label}</span>
          <span className="msv2-toolbar-price" title={line ? 'Price at the last candle of this line' : 'Waiting for a confirmed line'}>
            {line ? line[1].price.toFixed(precision) : '—'}
          </span>
          <button type="button" disabled={!line || saved} aria-label={`Save MSV2 ${key} as trend line`}
            title={saved ? 'Trend line saved' : 'Save a fixed trend line drawing'}
            onClick={() => { if (line) onCreate('trend-line', line) }}>{saved ? 'Saved' : 'Save'}</button>
          <button type="button" disabled={!line || !trendAlertPoints(line) || !alertsAvailable || armed}
            aria-label={`Create MSV2 ${key} trend price alert`}
            title={armed ? 'Trend price alert already added' : alertsAvailable ? 'Arm a live price alert along this line' : 'Live broker candles are required'}
            onClick={() => { if (line) onCreate('trend-price-alert', line, { trendRay: true, name: `MSV2 ${label}` }) }}>
            {armed ? 'Added' : 'Alert'}
          </button>
        </div>
      })}
    </div>
  </div>
}
