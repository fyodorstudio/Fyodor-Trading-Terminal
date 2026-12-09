import type { IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, Logical, MouseEventParams, Time } from 'lightweight-charts'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { changedRecentBarStart } from '../../mt5-feed/market-snapshots'
import { calculateReactionBands } from './reaction-band-calculation'
import { reactionBandInputKeys, reactionBandMarkerLabels, type ReactionBandPreferences } from './reaction-band-preferences'
import './reaction-band.css'

type Result = ReturnType<typeof calculateReactionBands>
type Range = NonNullable<Result['active']> & { endedAt?: OhlcBar['time'] }
type Band = Range['support']
type Marker = Band['markers'][number]
type BandHit = { band: Band; left: number; right: number; top: number; bottom: number }
type MarkerHit = { band: Band; marker: Marker; number: number; x: number; y: number; radius: number }

function rangesForDisplay(result: Result, history: ReactionBandPreferences['rangeHistory']): Range[] {
  const current = result.active ?? result.history.at(-1)
  if (!current) return []
  if (history === 'all') return result.active ? [...result.history, result.active] : result.history
  if (history === 'previous') return result.active ? [...result.history.slice(-3), result.active] : result.history.slice(-4)
  return [current]
}

function numberColor(color: string) {
  const red = Number.parseInt(color.slice(1, 3), 16), green = Number.parseInt(color.slice(3, 5), 16)
  const blue = Number.parseInt(color.slice(5, 7), 16)
  return (red * 299 + green * 587 + blue * 114) / 1000 >= 128 ? '#111824' : '#ffffff'
}

export function createReactionBandOverlay(chart: IChartApi, series: ISeriesApi<'Candlestick', Time>) {
  const scale = chart.timeScale()
  const element = chart.chartElement()
  const tooltip = element.ownerDocument.createElement('div')
  tooltip.className = 'reaction-band-tooltip'
  tooltip.setAttribute('role', 'tooltip')
  tooltip.hidden = true
  element.append(tooltip)
  let result: Result = { history: [] }
  let previous: OhlcBar[] = []
  let preferences: ReactionBandPreferences | undefined
  let tickSize: number | undefined
  let allBarsClosed = false
  let scope: string | undefined
  let through: OhlcBar['time'] | undefined
  let step = 60
  let requestUpdate: (() => void) | undefined
  let pointer: { x: number; y: number } | undefined
  const bandHits: BandHit[] = []
  const markerHits: MarkerHit[] = []

  function refreshTooltip() {
    const point = pointer
    const marker = point && markerHits.findLast(hit => Math.hypot(hit.x - point.x, hit.y - point.y) <= hit.radius + 3)
    const band = marker?.band ?? (point && bandHits.findLast(hit =>
      point.x >= hit.left && point.x <= hit.right && point.y >= hit.top && point.y <= hit.bottom)?.band)
    if (!point || !band) {
      tooltip.hidden = true
      return
    }
    const formatter = series.priceFormatter()
    const priceRange = `${formatter.format(band.lower)}–${formatter.format(band.upper)}`
    const timeFormatter = chart.options().localization.timeFormatter
    const stamp = (time: OhlcBar['time']) => timeFormatter?.(time) ?? String(time)
    tooltip.textContent = marker
      ? `#${marker.number} ${reactionBandMarkerLabels[marker.marker.kind]} · ${priceRange}\nTouch ${stamp(marker.marker.touchAt)} · Confirmed ${stamp(marker.marker.time)}`
      : `Reaction Band · ${priceRange} · Confirmed ${stamp(band.confirmedAt)}`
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

  function projectionEnd(settings: ReactionBandPreferences) {
    if (through === undefined) return null
    if (settings.extendBands && step > 0) {
      const index = scale.timeToIndex(through)
      if (index !== null) {
        // Chart minutes are fractional candle slots, including in replay.
        const end = scale.logicalToCoordinate((index + settings.projectionMinutes * 60 / step) as Logical)
        if (end !== null) return end
      }
    }
    return scale.timeToCoordinate(through)
  }

  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      bandHits.length = 0
      markerHits.length = 0
      const range = scale.getVisibleRange()
      const settings = preferences
      if (!range || !settings || (!result.active && !result.history.length)) {
        refreshTooltip()
        return
      }
      const from = Number(range.from), to = Number(range.to)
      target.useMediaCoordinateSpace(({ context, mediaSize }) => {
        context.save()
        context.lineWidth = 1
        context.font = `600 ${settings.numberSize}px sans-serif`
        context.textAlign = 'center'
        context.textBaseline = 'middle'
        for (const pair of rangesForDisplay(result, settings.rangeHistory)) {
          const ended = pair.endedAt !== undefined
          if (pair.endedAt !== undefined && pair.endedAt < from) continue
          const end = pair.endedAt === undefined ? projectionEnd(settings) : scale.timeToCoordinate(pair.endedAt)
          if (end === null || end < 0) continue
          const ordered = [...pair.support.markers, ...pair.resistance.markers]
            .sort((a, b) => a.touchAt - b.touchAt || a.time - b.time)
          const numbers = new Map(ordered.map((marker, index) => [marker, index + 1]))
          for (const side of ['support', 'resistance'] as const) {
            const band = pair[side]
            const start = scale.timeToCoordinate(band.from)
            const upper = series.priceToCoordinate(band.upper), lower = series.priceToCoordinate(band.lower)
            if (band.from > to || start === null || start >= mediaSize.width || upper === null || lower === null) continue
            if (lower >= 0 && upper <= mediaSize.height) {
              const height = Math.max(1, lower - upper), width = Math.max(1, Math.min(mediaSize.width, end) - start)
              context.strokeStyle = context.fillStyle = settings.bandColor
              context.globalAlpha = ended ? 0.045 : 0.12
              context.fillRect(start, upper, width, height)
              context.globalAlpha = ended ? 0.34 : 0.85
              context.strokeRect(start, upper, width, height)
              bandHits.push({ band, left: start, right: start + width, top: upper, bottom: upper + height })
            }

            if (!settings.showMarkers) continue
            context.globalAlpha = ended ? 0.55 : 1
            for (const marker of band.markers) {
              const at = settings.markerPlacement === 'touch' ? marker.touchAt : marker.time
              if (at < from || at > to) continue
              const number = numbers.get(marker)!
              const label = String(number)
              const radius = settings.showMarkerNumbers
                ? Math.max(settings.markerSize / 2, (context.measureText(label).width + 4) / 2, settings.numberSize / 2 + 2)
                : settings.markerSize / 2
              const x = scale.timeToCoordinate(at)
              const y = settings.markerPlacement === 'close' ? series.priceToCoordinate(marker.price) :
                side === 'support' ? lower + radius + 3 : upper - radius - 3
              if (x === null || y === null || x < 0 || x > mediaSize.width || y + radius < 0 || y - radius > mediaSize.height) continue
              const color = settings.markerColors[marker.kind]
              context.fillStyle = color
              context.beginPath()
              context.arc(x, y, radius, 0, Math.PI * 2)
              context.fill()
              if (settings.showMarkerNumbers) {
                context.fillStyle = numberColor(color)
                context.fillText(label, x, y)
              }
              markerHits.push({ band, marker, number, x, y, radius })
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
      nextScope: string, nextThrough: OhlcBar['time'] | undefined, nextStep: number) {
      const formingOnly = !nextAllBarsClosed && bars.length === previous.length &&
        changedRecentBarStart(bars, previous) === bars.length - 1
      const recalculate = (bars !== previous && !formingOnly) || nextTickSize !== tickSize || nextAllBarsClosed !== allBarsClosed || nextScope !== scope ||
        reactionBandInputKeys.some(key => preferences?.[key] !== next[key])
      if (recalculate) result = calculateReactionBands(bars, next, nextTickSize, nextAllBarsClosed)
      const changed = recalculate || next !== preferences || nextThrough !== through || nextStep !== step
      previous = bars
      preferences = next
      tickSize = nextTickSize
      allBarsClosed = nextAllBarsClosed
      scope = nextScope
      through = nextThrough
      step = nextStep
      if (changed) requestUpdate?.()
    },
    destroy() {
      chart.unsubscribeCrosshairMove(onHover)
      series.detachPrimitive(primitive)
      tooltip.remove()
    },
  }
}
