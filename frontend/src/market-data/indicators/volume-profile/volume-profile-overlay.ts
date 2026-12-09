import type { IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, Logical, Time } from 'lightweight-charts'
import { chartDrawingTimeline, drawingTimeToLogical, projectLogicalSlot, type DrawingTimeline } from '../../chart-drawings/drawing-coordinates'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { movingProfileWindow, type ProfileRow, type ProfileSide, type ProfileValueArea, type ProfileWindow, type TickProfile } from './volume-profile'
import { defaultVolumeProfilePreferences, type VolumeProfileStyle } from './volume-profile-preferences'

export type FixedProfileWindow = ProfileWindow & { price1: number; price2: number }

const tickCount = new Intl.NumberFormat()
const tickDelta = new Intl.NumberFormat(undefined, { signDisplay: 'exceptZero' })
const tickDeltaPercent = new Intl.NumberFormat(undefined, { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' })

export function profileTimeCoordinate(chart: IChartApi, bars: DrawingTimeline, step: number, time: number, offset = 0) {
  const logical = drawingTimeToLogical(time, chartDrawingTimeline(chart, bars), step)
  return logical === null ? null : profileLogicalCoordinate(chart, logical + offset)
}

export function profileLogicalCoordinate(chart: IChartApi, logical: number) {
  const scale = chart.timeScale()
  const zero = scale.logicalToCoordinate(0 as Logical), one = scale.logicalToCoordinate(1 as Logical)
  // Native logical coordinates accept whole bar indices only.
  return zero === null || one === null ? null : zero + logical * (one - zero)
}

export function profileLogicalAt(chart: IChartApi, x: number) {
  const scale = chart.timeScale()
  const zero = scale.logicalToCoordinate(0 as Logical), one = scale.logicalToCoordinate(1 as Logical)
  return zero === null || one === null || one === zero ? null : (x - zero) / (one - zero)
}

export function profileBarAt(chart: IChartApi, bars: DrawingTimeline, step: number, x: number, snap = false) {
  const logical = snap ? chart.timeScale().coordinateToLogical(x) : profileLogicalAt(chart, x)
  return logical === null ? null : projectLogicalSlot(logical, chartDrawingTimeline(chart, bars), bars, step)
}

export function profileBarCoordinate(chart: IChartApi, bars: DrawingTimeline, step: number, index: number) {
  const slot = projectLogicalSlot(index, bars, chartDrawingTimeline(chart, bars), step)
  return slot === null ? null : profileLogicalCoordinate(chart, slot)
}

export function cameraProfileWindow(chart: IChartApi, bars: readonly OhlcBar[], step: number, lookbackMinutes: number, anchorRatio: number) {
  const scale = chart.timeScale()
  const visible = scale.getVisibleLogicalRange()
  if (!visible) return null
  const timeline = chartDrawingTimeline(chart, bars)
  const from = projectLogicalSlot(visible.from, timeline, bars, step), to = projectLogicalSlot(visible.to, timeline, bars, step)
  if (from === null || to === null || from > bars.length - 1 || to < 0) return null
  const right = profileBarAt(chart, bars, step, scale.width() * anchorRatio)
  return right === null ? null : movingProfileWindow(bars, step, lookbackMinutes, right)
}

function histogramPlacement(width: number, side: ProfileSide) {
  const maxWidth = Math.min(168, width * 0.23)
  const direction = side === 'left' ? 1 : -1
  const edge = side === 'left' ? 4 : width - 4
  return { maxWidth, edge, direction, zero: edge + direction * maxWidth / 2 }
}

function volumeWidth(row: ProfileRow, peak: number, maxWidth: number) {
  return Math.max(row.node ? 4 : 1, row.count / peak * maxWidth)
}

function deltaWidth(delta: number, peak: number, maxWidth: number) {
  return delta === 0 ? 0 : Math.sign(delta) * Math.max(1, Math.abs(delta) / peak * maxWidth / 2)
}

function rankProfileNodes({ rows, poc }: TickProfile) {
  const ranks = new Map<ProfileRow, number>()
  const pocIndex = rows.indexOf(poc)
  // Profile rows are ordered from low to high. Count outward from the POC on
  // each side before clipping labels to the visible price range.
  for (const direction of [-1, 1]) {
    const count = { HVN: 0, LVN: 0 }
    for (let index = pocIndex + direction; index >= 0 && index < rows.length; index += direction) {
      const row = rows[index]
      const node = row.node
      if (!node || node === 'POC') continue
      count[node] += direction
      ranks.set(row, count[node])
    }
  }
  return ranks
}

export function createVolumeProfileOverlay(chart: IChartApi, series: ISeriesApi<'Candlestick', Time>) {
  let profile: TickProfile | null = null
  let valueArea: ProfileValueArea | null = null
  let peakDelta = 0
  let nodeRanks = new Map<ProfileRow, number>()
  let style: VolumeProfileStyle = defaultVolumeProfilePreferences
  let fixed: FixedProfileWindow | null = null
  let bars: DrawingTimeline = []
  let step = 60
  let requestUpdate: (() => void) | undefined
  function fixedBounds() {
    if (!fixed) return null
    const left = profileTimeCoordinate(chart, bars, step, fixed.from, -0.5)
    const right = profileTimeCoordinate(chart, bars, step, fixed.to, -0.5)
    const y1 = series.priceToCoordinate(fixed.price1), y2 = series.priceToCoordinate(fixed.price2)
    return left === null || right === null || y1 === null || y2 === null
      ? null : { left, right, top: Math.min(y1, y2), bottom: Math.max(y1, y2) }
  }
  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      if (!profile && !fixed) return
      target.useMediaCoordinateSpace(({ context, mediaSize: { width, height } }) => {
        context.save()
        const bounds = fixedBounds()
        if (bounds) {
          const left = Math.max(0, bounds.left), right = Math.min(width, bounds.right)
          if (right > left) {
            const { color, opacity } = style.rangeBox
            context.fillStyle = context.strokeStyle = color
            context.globalAlpha = opacity / 100
            context.fillRect(left, bounds.top, right - left, bounds.bottom - bounds.top)
            context.globalAlpha = 0.50
            context.strokeRect(left, bounds.top, right - left, bounds.bottom - bounds.top)
          }
        }
        if (profile) {
          const { side, colors, lines, barStyle, labelSize } = style
          const { maxWidth, edge, direction, zero } = histogramPlacement(width, side)
          const deltaMode = barStyle === 'delta'
          const volumeLabels = barStyle === 'split' ? style.splitVolumeLabels : 'off'
          const labelMargin = labelSize / 2 + 3
          const drawLine = (y: number, color: string, opacity: number) => {
            context.strokeStyle = color
            context.globalAlpha = opacity
            context.beginPath()
            context.moveTo(0, y)
            context.lineTo(width, y)
            context.stroke()
          }
          const valueAreaLabels: { level: keyof ProfileValueArea; y: number }[] = []
          if (valueArea) {
            context.setLineDash([6, 4])
            for (const level of ['VAH', 'VAL'] as const) {
              if (!lines[level]) continue
              const y = series.priceToCoordinate(valueArea[level])
              if (y === null || y < 0 || y > height) continue
              drawLine(y, colors[level], 0.7)
              valueAreaLabels.push({ level, y })
            }
          }
          context.setLineDash([4, 4])
          for (const row of profile.rows) {
            if (!row.node || !lines[row.node]) continue
            const y = series.priceToCoordinate((row.low + row.high) / 2)
            if (y === null || y < 0 || y > height) continue
            drawLine(y, colors[row.node], row.node === 'POC' ? 0.75 : 0.45)
          }
          context.setLineDash([])
          if (deltaMode) {
            const top = series.priceToCoordinate(profile.rows[profile.rows.length - 1].high)
            const bottom = series.priceToCoordinate(profile.rows[0].low)
            if (top !== null && bottom !== null) {
              context.strokeStyle = chart.options().layout.textColor
              context.globalAlpha = 0.45
              context.beginPath()
              context.moveTo(zero, top)
              context.lineTo(zero, bottom)
              context.stroke()
            }
          }
          const labels: { row: ProfileRow; distanceFromPoc: number; x: number; y: number }[] = []
          for (const row of profile.rows) {
            if (!row.count && row.node !== 'LVN') continue
            const upper = series.priceToCoordinate(row.high), lower = series.priceToCoordinate(row.low)
            if (upper === null || lower === null || Math.max(upper, lower) < 0 || Math.min(upper, lower) > height) continue
            const span = deltaMode ? deltaWidth(row.up - row.down, peakDelta, maxWidth) : volumeWidth(row, profile.peakCount, maxWidth)
            const x = side === 'left' ? edge : edge - span
            const y = (upper + lower) / 2
            const top = Math.min(upper, lower), barHeight = Math.max(1, Math.abs(lower - upper) - 1)
            if (deltaMode) {
              if (row.count) {
                context.fillStyle = span > 0 ? colors.up : span < 0 ? colors.down : chart.options().layout.textColor
                context.globalAlpha = span === 0 ? 0.6 : 0.85
                context.fillRect(span === 0 ? zero - 1 : zero + Math.min(0, span), top, Math.abs(span) || 2, barHeight)
              }
            } else if (barStyle === 'split' && row.count) {
              const parts = [['up', row.up], ['down', row.down], ['bars', row.count - row.up - row.down]] as const
              let start = edge
              for (const [color, count] of parts) {
                if (!count) continue
                const length = span * count / row.count
                context.fillStyle = colors[color]
                context.globalAlpha = color === 'bars' ? 0.36 : 0.85
                context.fillRect(side === 'left' ? start : start - length, top, length, barHeight)
                start += direction * length
              }
            } else {
              context.fillStyle = row.node ? colors[row.node] : colors.bars
              context.globalAlpha = row.node ? 0.72 : 0.36
              context.fillRect(x, top, span, barHeight)
            }
            if ((row.node || volumeLabels === 'all') && y > labelMargin && y < height - labelMargin) {
              labels.push({ row, distanceFromPoc: Math.abs(row.low - profile.poc.low),
                x: edge + direction * ((deltaMode ? maxWidth : span) + 4), y })
            }
          }
          labels.sort((a, b) => Number(!a.row.node) - Number(!b.row.node) || a.distanceFromPoc - b.distanceFromPoc)
          const printed: number[] = []
          context.globalAlpha = 1
          context.font = `${labelSize}px sans-serif`
          context.textBaseline = 'middle'
          const showVolumes = volumeLabels !== 'off'
          const labelRows = labels.map(label => {
            const { row } = label, rank = nodeRanks.get(row)
            const name = rank === undefined ? row.node ?? '' : `${row.node} ${rank}`
            const delta = row.up - row.down
            return { ...label, name, delta, totalText: showVolumes ? tickCount.format(row.count) : '',
              deltaText: showVolumes ? tickDelta.format(delta) : '', percentText: showVolumes && row.count ? tickDeltaPercent.format(delta / row.count) : '—' }
          })
          const separator = ' | '
          let columns: { name: number; total: number; delta: number; percent: number; separatorWidth: number } | undefined
          if (showVolumes && labelRows.length) {
            const columnWidth = (key: 'name' | 'totalText' | 'deltaText' | 'percentText') =>
              Math.max(...labelRows.map(row => context.measureText(row[key]).width))
            const nameWidth = columnWidth('name'), separatorWidth = context.measureText(separator).width
            const totalEnd = nameWidth + (nameWidth ? separatorWidth : 0) + columnWidth('totalText')
            const deltaEnd = totalEnd + separatorWidth + columnWidth('deltaText')
            const labelWidth = deltaEnd + separatorWidth + columnWidth('percentText')
            const pocAnchor = edge + direction * (volumeWidth(profile.poc, profile.peakCount, maxWidth) + 4)
            // Smoothing can select a POC shorter than another label's bar.
            const anchor = labels.reduce((x, label) => side === 'left' ? Math.max(x, label.x) : Math.min(x, label.x), pocAnchor)
            const left = side === 'left' ? anchor : anchor - labelWidth
            if (left >= 0 && left + labelWidth <= width) {
              columns = { name: left + nameWidth, total: left + totalEnd, delta: left + deltaEnd, percent: left + labelWidth, separatorWidth }
            }
          }
          context.textAlign = columns || side === 'right' ? 'right' : 'left'
          const textColor = columns ? chart.options().layout.textColor : ''
          const host = columns ? chart.chartElement() : undefined
          const theme = host?.ownerDocument.defaultView?.getComputedStyle(host)
          const positive = theme?.getPropertyValue('--positive').trim() || defaultVolumeProfilePreferences.colors.up
          const negative = theme?.getPropertyValue('--negative').trim() || defaultVolumeProfilePreferences.colors.down
          for (const { row: { node }, name, delta, totalText, deltaText, percentText, x, y } of labelRows) {
            if (printed.some(at => Math.abs(at - y) < labelSize + 3)) continue
            if (columns) {
              if (node) {
                context.fillStyle = colors[node]
                context.fillText(name, columns.name, y)
                context.fillStyle = textColor
                context.fillText(separator, columns.name + columns.separatorWidth, y)
              }
              context.fillStyle = textColor
              context.fillText(totalText, columns.total, y)
              context.fillText(separator, columns.total + columns.separatorWidth, y)
              const deltaColor = delta > 0 ? positive : delta < 0 ? negative : textColor
              context.fillStyle = deltaColor
              context.fillText(deltaText, columns.delta, y)
              context.fillStyle = textColor
              context.fillText(separator, columns.delta + columns.separatorWidth, y)
              context.fillStyle = deltaColor
              context.fillText(percentText, columns.percent, y)
            } else if (node) {
              context.fillStyle = colors[node]
              context.fillText(name, x, y)
            } else continue
            printed.push(y)
          }
          // Keep boundary labels on the opposite side from the histogram and its node labels.
          context.textAlign = side === 'left' ? 'right' : 'left'
          for (const { level, y } of valueAreaLabels) {
            const above = level === 'VAH' ? y >= labelSize + 2 : y > height - labelSize - 2
            context.textBaseline = above ? 'bottom' : 'top'
            context.fillStyle = colors[level]
            context.fillText(level, side === 'left' ? width - 4 : 4, y + (above ? -2 : 2))
          }
        }
        context.restore()
      })
    },
  }
  const views = [{ renderer: () => renderer }]
  const primitive: ISeriesPrimitive<Time> = { paneViews: () => views, attached: params => { requestUpdate = params.requestUpdate } }
  series.attachPrimitive(primitive)
  return {
    sync(next: TickProfile | null, appearance: VolumeProfileStyle, selection: FixedProfileWindow | null, timeline: DrawingTimeline, interval: number,
      boundaries: ProfileValueArea | null = null) {
      if (next !== profile) {
        peakDelta = next?.rows.reduce((peak, row) => Math.max(peak, Math.abs(row.up - row.down)), 0) ?? 0
        nodeRanks = next ? rankProfileNodes(next) : new Map()
      }
      profile = next; valueArea = boundaries; style = appearance; fixed = selection; bars = timeline; step = interval
      requestUpdate?.()
    },
    rowAt(x: number, y: number, width: number, height: number) {
      if (!profile || style.barStyle === 'total' || x < 0 || x >= width || y < 0 || y >= height) return
      const { maxWidth, edge, direction, zero } = histogramPlacement(width, style.side)
      const inward = (x - edge) * direction
      if (inward < 0 || inward > maxWidth) return
      const price = series.coordinateToPrice(y)
      if (price === null) return
      const row = profile.rows.find(row => price >= row.low && price < row.high)
      if (!row?.count) return
      if (style.barStyle === 'split') {
        if (inward > Math.max(6, volumeWidth(row, profile.peakCount, maxWidth))) return
      } else {
        const span = deltaWidth(row.up - row.down, peakDelta, maxWidth)
        if (x < zero + Math.min(-3, span) || x > zero + Math.max(3, span)) return
      }
      return { row, digits: profile.digits }
    },
    containsFixed(x: number, y: number) {
      const bounds = fixedBounds()
      return bounds && x >= bounds.left && x <= bounds.right && y >= bounds.top - 2 && y <= bounds.bottom + 2
    },
    destroy() { series.detachPrimitive(primitive) },
  }
}
