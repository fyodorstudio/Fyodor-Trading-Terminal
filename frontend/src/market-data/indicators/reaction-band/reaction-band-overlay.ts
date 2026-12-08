import type { IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, MouseEventParams, Time } from 'lightweight-charts'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { changedRecentBarStart } from '../../mt5-feed/market-snapshots'
import { calculateReactionBands } from './reaction-band-calculation'
import { reactionBandInputKeys, reactionBandMarkerLabels, type ReactionBandPreferences } from './reaction-band-preferences'
import './reaction-band.css'

type Band = ReturnType<typeof calculateReactionBands>[number]
type Marker = Band['markers'][number]
type BandHit = { band: Band; left: number; right: number; top: number; bottom: number }
type MarkerHit = { band: Band; marker: Marker; x: number; y: number }

export function createReactionBandOverlay(chart: IChartApi, series: ISeriesApi<'Candlestick', Time>) {
  const scale = chart.timeScale()
  const element = chart.chartElement()
  const tooltip = element.ownerDocument.createElement('div')
  tooltip.className = 'reaction-band-tooltip'
  tooltip.setAttribute('role', 'tooltip')
  tooltip.hidden = true
  element.append(tooltip)
  let bands: Band[] = []
  let previous: OhlcBar[] = []
  let preferences: ReactionBandPreferences | undefined
  let tickSize: number | undefined
  let allBarsClosed = false
  let scope: string | undefined
  let through: OhlcBar['time'] | undefined
  let requestUpdate: (() => void) | undefined
  let pointer: { x: number; y: number } | undefined
  const bandHits: BandHit[] = []
  const markerHits: MarkerHit[] = []

  function refreshTooltip() {
    const point = pointer
    const marker = point && markerHits.findLast(hit => Math.hypot(hit.x - point.x, hit.y - point.y) <= 7)
    const band = marker?.band ?? (point && bandHits.findLast(hit =>
      point.x >= hit.left && point.x <= hit.right && point.y >= hit.top && point.y <= hit.bottom)?.band)
    if (!point || !band) {
      tooltip.hidden = true
      return
    }
    const formatter = series.priceFormatter()
    const priceRange = `${formatter.format(band.lower)}–${formatter.format(band.upper)}`
    const timeLabel = chart.options().localization.timeFormatter?.(band.confirmedAt)
    tooltip.textContent = marker ? `${reactionBandMarkerLabels[marker.marker.kind]} · ${priceRange}` :
      `Reaction Band · ${priceRange}${timeLabel ? ` · Confirmed ${timeLabel}` : ''}`
    tooltip.hidden = false
    const left = point.x + chart.priceScale('left').width() + 10
    tooltip.style.left = `${Math.max(4, Math.min(left, element.clientWidth - tooltip.offsetWidth - 4))}px`
    tooltip.style.top = `${Math.max(4, Math.min(point.y + 12, chart.paneSize(0).height - tooltip.offsetHeight - 4))}px`
  }

  function onHover(event: MouseEventParams<Time>) {
    pointer = event.paneIndex === 0 ? event.point : undefined
    refreshTooltip()
  }
  chart.subscribeCrosshairMove(onHover)

  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      bandHits.length = 0
      markerHits.length = 0
      const range = scale.getVisibleRange()
      const settings = preferences
      if (!range || !settings || through === undefined || !bands.length) {
        refreshTooltip()
        return
      }
      const from = Number(range.from), to = Number(range.to)
      const end = scale.timeToCoordinate(through)
      if (end === null || through < from) {
        refreshTooltip()
        return
      }
      target.useMediaCoordinateSpace(({ context, mediaSize }) => {
        context.save()
        context.lineWidth = 1
        context.strokeStyle = context.fillStyle = settings.bandColor
        const shown: Band[] = []
        for (const band of bands) {
          if (band.from > to) continue
          const start = scale.timeToCoordinate(band.from)
          const upper = series.priceToCoordinate(band.upper), lower = series.priceToCoordinate(band.lower)
          if (start === null || upper === null || lower === null || lower < 0 || upper > mediaSize.height) continue
          const height = Math.max(1, lower - upper), width = Math.max(1, end - start)
          context.globalAlpha = 0.12
          context.fillRect(start, upper, width, height)
          context.globalAlpha = 0.85
          context.strokeRect(start, upper, width, height)
          bandHits.push({ band, left: start, right: start + width, top: upper, bottom: upper + height })
          shown.push(band)
          if (shown.length >= settings.maxBands) break
        }
        if (settings.showMarkers) {
          context.globalAlpha = 1
          for (const band of shown) {
            for (const marker of band.markers) {
              if (marker.time < from || marker.time > to) continue
              const x = scale.timeToCoordinate(marker.time), y = series.priceToCoordinate(marker.price)
              if (x === null || y === null || x < 0 || x > mediaSize.width || y < 0 || y > mediaSize.height) continue
              context.fillStyle = settings.markerColors[marker.kind]
              context.beginPath()
              context.arc(x, y, 3.5, 0, Math.PI * 2)
              context.fill()
              markerHits.push({ band, marker, x, y })
            }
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
    sync(bars: OhlcBar[], next: ReactionBandPreferences, nextTickSize: number, nextAllBarsClosed: boolean,
      nextThrough: OhlcBar['time'] | undefined, nextScope: string) {
      const formingOnly = !nextAllBarsClosed && bars.length === previous.length &&
        changedRecentBarStart(bars, previous) === bars.length - 1
      const recalculate = (bars !== previous && !formingOnly) || nextTickSize !== tickSize || nextAllBarsClosed !== allBarsClosed || nextScope !== scope ||
        reactionBandInputKeys.some(key => preferences?.[key] !== next[key])
      if (recalculate) {
        bands = calculateReactionBands(bars, next, nextTickSize, nextAllBarsClosed)
          .sort((a, b) => b.activity - a.activity || b.confirmedAt - a.confirmedAt)
      }
      const changed = recalculate || next !== preferences || nextThrough !== through
      previous = bars
      preferences = next
      tickSize = nextTickSize
      allBarsClosed = nextAllBarsClosed
      through = nextThrough
      scope = nextScope
      if (changed) requestUpdate?.()
    },
    destroy() {
      chart.unsubscribeCrosshairMove(onHover)
      series.detachPrimitive(primitive)
      tooltip.remove()
    },
  }
}
