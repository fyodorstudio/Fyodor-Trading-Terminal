import type { IChartApi, ISeriesApi, ISeriesPrimitive, IPrimitivePaneRenderer, MouseEventParams, Time, UTCTimestamp } from 'lightweight-charts'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { changedRecentBarStart } from '../../mt5-feed/market-snapshots'
import { calculateMarketStructure, swingKey } from './market-structure-calculation'
import { marketStructureSegments } from './market-structure-display'
import { retestsAt, type RetestSnapshot } from './market-structure-retests'
import {
  defaultMarketStructurePreferences, marketStructureMarkerLabels, type MarketStructurePreferences,
} from './market-structure-preferences'
import './market-structure.css'

type Signal = ReturnType<typeof calculateMarketStructure>['signals'][number]
type Marker = { signal: Signal; key: string; events: Signal[]; eventIndex: number }
type Point = { x: number; y: number }
type Hit = Point & { marker: Marker; levelY: number }
type Segment = ReturnType<typeof marketStructureSegments>[number]
type LevelHit = {
  level: Segment['level']; bounds?: NonNullable<Segment['band']>; left: number; right: number; top: number; bottom: number
  beforeActivation?: boolean
}
const noEvents: Signal[] = []
const markerRadius = 3.5
const markerSpacing = 8
const markerOffsets = [0, -8, 8, -16, 16, -24, 24, -32, 32]

const markerKind = (signal: Signal) => signal.kind === 'invalidated' ? 'failed' : signal.kind

function buildMarkers({ signals, zoneMerges }: ReturnType<typeof calculateMarketStructure>) {
  const markers: Marker[] = []
  const levels = new Map<string, Signal[]>()
  const seen = new Set<string>()
  let time: number | undefined
  for (const signal of signals) {
    let key = swingKey(signal)
    const merge = zoneMerges.get(key)
    if (merge) {
      key = swingKey(merge.level)
      if (signal.time !== time) {
        time = signal.time
        seen.clear()
      }
      const event = `${key}:${signal.kind}:${signal.price}`
      if (seen.has(event)) continue
      seen.add(event)
    }
    const events = levels.get(key) ?? []
    const eventIndex = events.length
    events.push(signal)
    levels.set(key, events)
    markers.push({ signal, key, events, eventIndex })
  }
  return { markers, levels }
}

function displayMarkerY(x: number, levelY: number, height: number, hits: Hit[], firstNearby: number) {
  const spacingSquared = markerSpacing ** 2
  for (const offset of markerOffsets) {
    const y = levelY + offset
    if (y < 0 || y > height) continue
    let overlaps = false
    for (let i = firstNearby; i < hits.length; i++) {
      const hit = hits[i]
      if ((hit.x - x) ** 2 + (hit.y - y) ** 2 < spacingSquared) {
        overlaps = true
        break
      }
    }
    if (!overlaps) return y
  }
  return levelY
}

export function createMarketStructureOverlay(chart: IChartApi, series: ISeriesApi<'Candlestick', Time>) {
  const scale = chart.timeScale()
  const container = chart.chartElement()
  const tooltip = container.ownerDocument.createElement('div')
  tooltip.className = 'market-structure-tooltip'
  tooltip.setAttribute('role', 'tooltip')
  tooltip.hidden = true
  container.append(tooltip)
  let bars: OhlcBar[] = []
  let allBarsClosed = false
  let preferences: MarketStructurePreferences | undefined
  let result = calculateMarketStructure([], defaultMarketStructurePreferences)
  let { markers, levels } = buildMarkers(result)
  let segments: Segment[] = []
  let activeKeys = new Set<string>()
  const hits: Hit[] = []
  const levelHits: LevelHit[] = []
  let pointer: Point | undefined
  let pointerTime: number | undefined
  let pointerCandle: Pick<OhlcBar, 'high' | 'low'> | undefined
  let hovered: Signal[] | undefined
  let hoveredSignal: Signal | undefined
  let hoveredLevel: Segment['level'] | undefined
  let hoveredBounds: LevelHit['bounds']
  let hoveredRetests: RetestSnapshot | undefined
  let hoveredActivationNote: string | undefined
  let formatTime: ((time: Time) => string) | undefined
  let requestUpdate: (() => void) | undefined

  function refreshTooltip() {
    const point = pointer
    let hit: Hit | undefined
    if (point) {
      let closest = 7
      for (const candidate of hits) {
        const distance = Math.hypot(point.x - candidate.x, point.y - candidate.y)
        if (distance <= closest) {
          hit = candidate
          closest = distance
        }
      }
    }
    const level = hit?.marker.signal
    let levelHit: LevelHit | undefined
    if (!level && pointer) {
      for (let index = levelHits.length - 1; index >= 0; index--) {
        const candidate = levelHits[index]
        if (pointer.x >= candidate.left && pointer.x <= candidate.right && pointer.y >= candidate.top && pointer.y <= candidate.bottom) {
          levelHit = candidate
          break
        }
      }
    }
    const source = level ?? levelHit?.level
    const anchor = hit ?? pointer
    if (!source || !anchor) {
      tooltip.hidden = true
      return
    }
    const sourceKey = swingKey(source)
    const merge = result.zoneMerges.get(sourceKey)
    const selected = merge?.level ?? source
    const key = swingKey(selected)
    const events = hit?.marker.events ?? (merge ? levels.get(key) : undefined) ?? noEvents
    const formatter = chart.options().localization.timeFormatter
    const bounds = merge?.level.zone ?? levelHit?.bounds
    const retests = retestsAt(result.retestHistory?.get(sourceKey), level?.time ?? pointerTime ?? Infinity)
    const touchesBand = pointerCandle && bounds && pointerCandle.high >= bounds.lower && pointerCandle.low <= bounds.upper
    const activationNote = levelHit?.beforeActivation
      ? selected.reactivatedAt !== undefined ? 'Before zone reactivation'
        : touchesBand ? 'Touch before zone activation' : 'Before zone activation'
      : undefined
    if (hovered !== events || hoveredSignal !== level || hoveredLevel !== selected || hoveredBounds !== bounds || hoveredRetests !== retests ||
      hoveredActivationNote !== activationNote || formatTime !== formatter) {
      hovered = events
      hoveredSignal = level
      hoveredLevel = selected
      hoveredBounds = bounds
      hoveredRetests = retests
      hoveredActivationNote = activationNote
      formatTime = formatter
      const title = tooltip.ownerDocument.createElement('strong')
      const sweeps = events.filter(event => event.kind === 'sweep').length
      const sweepCount = sweeps > 1 ? ` · ${sweeps} sweeps` : ''
      const price = series.priceFormatter()
      const zoneLabel = (bounds: NonNullable<Segment['band']>) => `${price.format(bounds.lower)}–${price.format(bounds.upper)}`
      const zoneName = selected.side === 'high' ? 'Resistance zone' : 'Support zone'
      title.textContent = selected.zone ? `${zoneName} · ${zoneLabel(selected.zone)}${sweepCount}`
        : `Swing ${selected.side} · ${price.format(selected.price)}${sweepCount}`
      tooltip.replaceChildren(title)
      if (bounds && selected.zone && (bounds.lower !== selected.zone.lower || bounds.upper !== selected.zone.upper)) {
        const grouped = tooltip.ownerDocument.createElement('small')
        grouped.textContent = `Grouped band · ${zoneLabel(bounds)}`
        tooltip.append(grouped)
      }
      const timing = result.levelTiming.get(key)
      if (timing) {
        const dates = tooltip.ownerDocument.createElement('small')
        const label = (time: number) => formatter?.(time as UTCTimestamp) ?? String(time)
        const activation = selected.reactivatedAt === undefined ? 'Active' : 'Reactivated'
        dates.textContent = `Swing ${label(selected.start)} · Confirmed ${label(timing.confirmedAt)}` +
          (timing.activeFrom === timing.confirmedAt ? '' : ` · ${activation} ${label(timing.activeFrom)}`) +
          (merge ? ` · Merged ${label(merge.mergedAt)}` : '')
        tooltip.append(dates)
      }
      if (activationNote) {
        const status = tooltip.ownerDocument.createElement('small')
        status.textContent = activationNote
        tooltip.append(status)
      }
      if (retests) {
        const status = tooltip.ownerDocument.createElement('small')
        const { visits, weakRetests } = retests
        status.textContent = `${visits} sweep ${visits === 1 ? 'visit' : 'visits'}` +
          (weakRetests >= 2 ? ' · Under pressure' : '') +
          (weakRetests ? ` · ${weakRetests} weak ${weakRetests === 1 ? 'retest' : 'retests'}` : '')
        tooltip.append(status)
      }
      const list = tooltip.ownerDocument.createElement('ul')
      const selectedIndex = hit?.marker.eventIndex ?? (merge ? events.length - 1 : 0)
      const firstEvent = Math.max(0, Math.min(events.length - 10, selectedIndex - 4))
      const visibleEvents = events.slice(firstEvent, firstEvent + 10)
      const eventCountRow = (count: number, when: 'earlier' | 'later') => {
        const row = tooltip.ownerDocument.createElement('li')
        row.textContent = `${count} ${when} ${count === 1 ? 'event' : 'events'}`
        return row
      }
      if (firstEvent > 0) list.append(eventCountRow(firstEvent, 'earlier'))
      for (const event of visibleEvents) {
        const row = tooltip.ownerDocument.createElement('li')
        const bounds = event.zone && (event.zone.lower !== selected.zone?.lower || event.zone.upper !== selected.zone?.upper)
          ? ` · ${zoneLabel(event.zone)}` : ''
        const context = event.breakoutContext
        let label: string = marketStructureMarkerLabels[markerKind(event)]
        if (context?.kind === 'internal') {
          const { olderLevel } = context
          const olderName = olderLevel.side === 'low' ? 'Older support below' : 'Older resistance above'
          const olderPrice = olderLevel.zone ? zoneLabel(olderLevel.zone) : price.format(olderLevel.price)
          label = `Internal break · ${olderName} ${olderPrice}`
        } else if (context?.kind === 'outer') {
          label = 'Outer break confirmed'
        }
        row.textContent = `${formatter?.(event.time) ?? String(event.time)} · ${label}${bounds}`
        if (event === level) row.setAttribute('aria-current', 'true')
        list.append(row)
      }
      const laterEvents = events.length - firstEvent - visibleEvents.length
      if (laterEvents > 0) list.append(eventCountRow(laterEvents, 'later'))
      if (events.length) tooltip.append(list)
    }
    tooltip.hidden = false
    const anchorX = anchor.x + chart.priceScale('left').width()
    const maxLeft = container.clientWidth - tooltip.offsetWidth - 6
    const top = anchor.y + 13
    tooltip.style.left = `${Math.max(6, Math.min(anchorX, maxLeft))}px`
    tooltip.style.top = `${Math.max(6, top + tooltip.offsetHeight <= chart.paneSize(0).height
      ? top : anchor.y - tooltip.offsetHeight - 8)}px`
  }

  const onHover = (param: MouseEventParams<Time>) => {
    pointer = param.paneIndex === 0 ? param.point : undefined
    pointerTime = typeof param.time === 'number' ? param.time : undefined
    const candle = param.seriesData?.get(series)
    pointerCandle = candle && 'high' in candle ? candle : undefined
    refreshTooltip()
  }
  chart.subscribeCrosshairMove(onHover)

  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      hits.length = 0
      levelHits.length = 0
      const lastTime = bars.at(-1)?.time
      const range = scale.getVisibleRange()
      if (!preferences || lastTime === undefined || !range) {
        refreshTooltip()
        return
      }
      const { highColor, lowColor, lineWidth, showMarkers, markerColors, levelHistory } = preferences
      const from = Number(range.from)
      const to = Number(range.to)

      target.useMediaCoordinateSpace(({ context, mediaSize }) => {
        const drawBand = (level: Segment['level'], band: NonNullable<Segment['band']>, left: number, right: number,
          faint: boolean, beforeActivation = false) => {
          const upper = series.priceToCoordinate(band.upper)
          const lower = series.priceToCoordinate(band.lower)
          if (upper === null || lower === null) return
          const top = Math.min(upper, lower), bottom = Math.max(upper, lower)
          if (top > mediaSize.height || bottom < 0) return
          const width = Math.max(1, right - left), height = Math.max(1, bottom - top)
          context.save()
          context.fillStyle = context.strokeStyle
          context.globalAlpha = beforeActivation ? 0.04 : faint ? 0.07 : 0.18
          context.fillRect(left, top, width, height)
          context.globalAlpha = beforeActivation ? 0.25 : faint ? 0.4 : 1
          context.strokeRect(left, top, width, height)
          context.restore()
          levelHits.push({ level, bounds: band, left, right: left + width, top, bottom: top + height, beforeActivation })
        }

        const drawSegment = ({ level, origin, start, end, dashed, faint, outer, band, merged }: Segment) => {
          if (end < from || start > to) return
          const x1 = scale.timeToCoordinate(start as UTCTimestamp)
          const x2 = scale.timeToCoordinate(end as UTCTimestamp)
          if (x1 === null || x2 === null) return

          const color = level.side === 'high' ? highColor : lowColor
          context.setLineDash(dashed ? outer ? [8, 4] : [4, 3] : [])
          context.strokeStyle = color
          context.globalAlpha = faint ? 0.4 : 1
          if (band) {
            if (merged) {
              drawBand(level, band, x1, x2, faint)
              return
            }
            const activeFrom = result.levelTiming.get(swingKey(origin))?.activeFrom ?? start
            const activeX = activeFrom > start ? scale.timeToCoordinate(activeFrom as UTCTimestamp) ?? x1 : x1
            if (activeX > x1) drawBand(origin, origin.zone ?? band, x1, Math.min(activeX, x2), faint, true)
            if (activeX <= x2) drawBand(level, band, activeX, x2, faint)
            return
          }
          const y = series.priceToCoordinate(level.price)
          if (y === null || y < 0 || y > mediaSize.height) return

          context.beginPath()
          context.moveTo(x1, y)
          context.lineTo(x2, y)
          context.stroke()
          if (result.retestHistory?.has(swingKey(level))) {
            levelHits.push({ level, left: x1, right: x2, top: y - 3, bottom: y + 3 })
          }
        }
        context.save()
        context.lineWidth = lineWidth
        segments.forEach(drawSegment)
        context.globalAlpha = 1
        if (preferences?.showAutoTrendlines) {
          const { trendlineLookback } = preferences
          const drawTrendline = (line: (typeof result.trendlines)[number]) => {
            const start = bars[line.startIndex].time
            const end = bars[line.endIndex].time
            if (end < from || start > to) return
            const x1 = scale.timeToCoordinate(start)
            const x2 = scale.timeToCoordinate(end)
            const y1 = series.priceToCoordinate(line.startPrice)
            const y2 = series.priceToCoordinate(line.endPrice)
            if (x1 === null || x2 === null || y1 === null || y2 === null) return

            context.strokeStyle = line.side === 'high' ? highColor : lowColor
            context.setLineDash(line.broken ? [] : [8, 4])
            context.beginPath()
            context.moveTo(x1, y1)
            context.lineTo(x2, y2)
            context.stroke()
          }
          if (preferences.showHistoricalTrendlines) {
            const history = result.historicalTrendlines
            let first = 0
            let limit = history.length
            while (first < limit) {
              const middle = Math.floor((first + limit) / 2)
              if (bars[history[middle].endIndex].time < from) first = middle + 1
              else limit = middle
            }
            context.save()
            context.globalAlpha = 0.55
            for (let index = first; index < history.length; index++) {
              const line = history[index]
              // Each retired line starts within its final detection window.
              if (bars[Math.max(0, line.endIndex - trendlineLookback)].time > to) break
              drawTrendline(line)
            }
            context.restore()
          }
          result.trendlines.forEach(drawTrendline)
        }
        if (showMarkers) {
          let first = 0, limit = markers.length
          while (first < limit) {
            const middle = Math.floor((first + limit) / 2)
            if (markers[middle].signal.time < from) first = middle + 1
            else limit = middle
          }
          let firstNearby = 0
          for (let i = first; i < markers.length; i++) {
            const marker = markers[i]
            const { signal } = marker
            if (signal.time > to) break
            if (levelHistory === 'active' && !activeKeys.has(marker.key)) continue
            const x = scale.timeToCoordinate(signal.time)
            const levelY = series.priceToCoordinate(signal.price)
            if (x === null || levelY === null || x < 0 || x > mediaSize.width || levelY < 0 || levelY > mediaSize.height) continue

            while (firstNearby < hits.length && x - hits[firstNearby].x >= markerSpacing) firstNearby++
            const y = displayMarkerY(x, levelY, mediaSize.height, hits, firstNearby)
            hits.push({ x, y, levelY, marker })
          }

          context.setLineDash([])
          context.lineWidth = 1
          context.globalAlpha = 0.5
          for (const { x, y, levelY, marker } of hits) {
            if (y === levelY) continue
            context.strokeStyle = markerColors[markerKind(marker.signal)]
            context.beginPath()
            context.moveTo(x, levelY)
            context.lineTo(x, y)
            context.stroke()
          }
          context.globalAlpha = 1
          for (const { x, y, marker } of hits) {
            context.fillStyle = markerColors[markerKind(marker.signal)]
            context.beginPath()
            context.arc(x, y, markerRadius, 0, Math.PI * 2)
            context.fill()
          }
        }
        context.restore()
      })
      refreshTooltip()
    },
  }
  const views = [{ renderer: () => renderer }]
  const primitive: ISeriesPrimitive<Time> = {
    paneViews: () => views,
    attached: params => { requestUpdate = params.requestUpdate },
  }
  series.attachPrimitive(primitive)

  return {
    sync(nextBars: OhlcBar[], next: MarketStructurePreferences, nextAllBarsClosed = false) {
      const unchangedClosedBars = nextBars === bars || (!nextAllBarsClosed && nextBars.length === bars.length &&
        (changedRecentBarStart(nextBars, bars) ?? -1) >= nextBars.length - 1)
      const recalculate = !unchangedClosedBars || allBarsClosed !== nextAllBarsClosed || preferences?.swingStrength !== next.swingStrength ||
        preferences.trendlineLookback !== next.trendlineLookback ||
        preferences.confirmationCloses !== next.confirmationCloses || preferences.atrBufferPercent !== next.atrBufferPercent ||
        preferences.zoneTolerancePercent !== next.zoneTolerancePercent ||
        preferences.decisiveClosePercent !== next.decisiveClosePercent || preferences.rejectionMode !== next.rejectionMode ||
        preferences.rejectionWindow !== next.rejectionWindow ||
        preferences.rejectionTouchPercent !== next.rejectionTouchPercent || preferences.rejectionMovePercent !== next.rejectionMovePercent ||
        preferences.keepOuterLevels !== next.keepOuterLevels || preferences.secondarySwingStrength !== next.secondarySwingStrength ||
        preferences.reactivateRetestedZones !== next.reactivateRetestedZones ||
        preferences.failureWindow !== next.failureWindow || preferences.showAutoTrendlines !== next.showAutoTrendlines ||
        preferences.showHistoricalTrendlines !== next.showHistoricalTrendlines ||
        preferences.showMajorTrendlines !== next.showMajorTrendlines || preferences.showMinorTrendlines !== next.showMinorTrendlines
      if (recalculate) {
        result = calculateMarketStructure(nextBars, next, { allBarsClosed: nextAllBarsClosed, includeBreakoutContext: true, includeRetestPressure: true })
        const nextMarkers = buildMarkers(result)
        markers = nextMarkers.markers
        levels = nextMarkers.levels
        activeKeys = new Set([result.high, result.low, ...result.outerLevels, ...result.reactivatedLevels]
          .filter(level => level !== undefined).map(swingKey))
      } else if (preferences === next && nextBars === bars) {
        return
      }
      const lastTime = nextBars.at(-1)?.time
      if (recalculate || preferences !== next || lastTime !== bars.at(-1)?.time) {
        segments = lastTime === undefined ? [] : marketStructureSegments(result, next, lastTime)
        hoveredLevel = undefined
      }
      bars = nextBars
      allBarsClosed = nextAllBarsClosed
      preferences = next
      requestUpdate?.()
    },
    destroy() {
      chart.unsubscribeCrosshairMove(onHover)
      series.detachPrimitive(primitive)
      tooltip.remove()
    },
  }
}
