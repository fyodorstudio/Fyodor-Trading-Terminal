import type { IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, Logical, MouseEventParams, Time } from 'lightweight-charts'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { drawingTimeToLogical, type DrawingTimeline } from '../../chart-drawings/drawing-coordinates'
import { changedRecentBarStart } from '../../mt5-feed/market-snapshots'
import { candleObservation, createReactionBands, type Band, type Marker } from './reaction-band-calculation'
import { reactionBandInputKeys, reactionBandMarkerLabels, type ReactionBandPreferences } from './reaction-band-preferences'
import type { ReactionQuoteTape } from './use-reaction-quotes'
import './reaction-band.css'

type BandHit = { band: Band; left: number; right: number; top: number; bottom: number }
type MarkerHit = { band: Band; marker: Marker; x: number; y: number; radius: number }
type Feed = {
  bars: OhlcBar[]; timeline: DrawingTimeline; step: number; cutoff: number; inclusive: boolean
  scope: string; tape?: ReactionQuoteTape
}
const roleName = (role: Band['role']) => role === 'support' ? 'Support' : 'Resistance'

function numberColor(color: string) {
  const red = Number.parseInt(color.slice(1, 3), 16), green = Number.parseInt(color.slice(3, 5), 16), blue = Number.parseInt(color.slice(5, 7), 16)
  return (red * 299 + green * 587 + blue * 114) / 1000 >= 128 ? '#111824' : '#ffffff'
}

function bandsForDisplay(bands: Band[], history: ReactionBandPreferences['rangeHistory']) {
  const past = bands.filter(band => !band.active).sort((a, b) => a.lastAt - b.lastAt)
  return [...(history === 'all' ? past : history === 'previous' ? past.slice(-3) : []), ...bands.filter(band => band.active)]
}

export function createReactionBandOverlay(chart: IChartApi, series: ISeriesApi<'Candlestick', Time>) {
  const scale = chart.timeScale()
  const element = chart.chartElement()
  const tooltip = element.ownerDocument.createElement('div')
  tooltip.className = 'reaction-band-tooltip'
  tooltip.setAttribute('role', 'tooltip')
  tooltip.hidden = true
  element.append(tooltip)
  let engine: ReturnType<typeof createReactionBands> | undefined
  let feed: Feed | undefined
  let preferences: ReactionBandPreferences | undefined
  let priceStep: number | undefined
  let quoteSource: ReactionQuoteTape['source'] | undefined
  let barIndex = 0, quoteIndex = 0
  let lastQuoteAt = -Infinity
  let through: number | undefined
  let requestUpdate: (() => void) | undefined
  let pointer: { x: number; y: number } | undefined
  const bandHits: BandHit[] = [], markerHits: MarkerHit[] = []

  function refreshTooltip() {
    const point = pointer
    const hit = point && markerHits.findLast(marker => Math.hypot(marker.x - point.x, marker.y - point.y) <= marker.radius + 3)
    const band = hit?.band ?? (point && bandHits.findLast(box => point.x >= box.left && point.x <= box.right &&
      point.y >= box.top && point.y <= box.bottom)?.band)
    if (!point || !band || !engine) {
      tooltip.hidden = true
      return
    }
    const format = (price: number) => series.priceFormatter().format(price)
    const timeFormatter = chart.options().localization.timeFormatter
    const stamp = (at: number) => timeFormatter?.(Math.floor(at) as Time) ?? new Date(at * 1000).toISOString()
    const interval = `${format(band.lower)}–${format(band.upper)}`
    const marker = hit?.marker
    const lines = [marker ? `#${marker.id} ${reactionBandMarkerLabels[marker.kind]} · ${interval}` :
      `${roleName(band.role)} Band · ${interval}`]
    if (marker) {
      lines.push(`Touch ${stamp(marker.touchAt)} · ${marker.quote ? 'Updated' : 'Candle evidence through'} ${stamp(marker.time)}`)
      if (marker.kind === 'breakdown') lines.push('Price moved below support')
      if (marker.kind === 'breakout') lines.push('Price moved above resistance')
      if (marker.breakAt !== undefined) lines.push(`Break attempt ${stamp(marker.breakAt)}`)
      if (marker.acceptedAt !== undefined) lines.push(`Price acceptance ${stamp(marker.acceptedAt)}`)
      if (marker.kind === 'failedAuction') lines.push(`Reclaimed ${stamp(marker.time)}`)
      if (marker.flippedTo) lines.push(`Retest held · Became ${roleName(marker.flippedTo).toLowerCase()}`)
      if (marker.quote) lines.push(`Observed in band ${marker.inside.toFixed(1)}s · Beyond buffer ${marker.outside.toFixed(1)}s`)
      if (marker.depth > 0) lines.push(`Maximum penetration ${format(marker.depth)}`)
    } else {
      const status = engine.status(band)
      lines.push(status ?? (band.confirmedAt === undefined ? 'Watching for a retest' : `Confirmed ${stamp(band.confirmedAt)}`))
    }
    const counts = marker?.counts ?? engine.counts(band, true)
    for (const role of ['resistance', 'support'] as const) {
      const visits = counts[role]
      lines.push(`${roleName(role)} rejections · ${visits.length}${visits.length ? ` (${visits.map(id => `#${id}`).join('/')})` : ''}`)
    }
    tooltip.textContent = lines.join('\n')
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

  function xAt(at: number) {
    if (!feed) return null
    const logical = drawingTimeToLogical(at, feed.timeline, feed.step)
    if (logical === null) return null
    const index = Math.floor(logical)
    const left = scale.logicalToCoordinate(index as Logical)
    if (left === null || index === logical) return left
    const right = scale.logicalToCoordinate((index + 1) as Logical)
    return right === null ? null : left + (right - left) * (logical - index)
  }

  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      bandHits.length = 0
      markerHits.length = 0
      const settings = preferences
      if (!settings || through === undefined || !engine?.bands.length) {
        refreshTooltip()
        return
      }
      const end = xAt(through + (settings.extendBands ? settings.projectionMinutes * 60 : 0))
      const bands = bandsForDisplay(engine.bands, settings.rangeHistory)
      target.useMediaCoordinateSpace(({ context, mediaSize }) => {
        context.save()
        context.lineWidth = 1
        context.font = `600 ${settings.numberSize}px sans-serif`
        context.textAlign = 'center'
        context.textBaseline = 'middle'
        for (const band of bands) {
          const left = xAt(band.from), right = band.active ? end : xAt(band.lastAt)
          const upper = series.priceToCoordinate(band.upper), lower = series.priceToCoordinate(band.lower)
          if (left === null || right === null || upper === null || lower === null || right < 0 || left >= mediaSize.width) continue
          const opacity = band.active ? 1 : settings.pastOpacity / 100
          if (!opacity) continue
          const start = Math.max(-1, left)
          const height = Math.max(1, lower - upper), width = Math.max(1, Math.min(mediaSize.width + 1, right) - start)
          const color = band.role === 'support' ? settings.supportColor : settings.resistanceColor
          context.strokeStyle = context.fillStyle = color
          context.globalAlpha = opacity * settings.fillOpacity / 100
          context.fillRect(start, upper, width, height)
          context.globalAlpha = opacity
          context.setLineDash(band.confirmedAt === undefined ? [4, 3] : [])
          context.strokeRect(start, upper, width, height)
          bandHits.push({ band, left: start, right: start + width, top: upper, bottom: upper + height })

          if (!settings.showMarkers) continue
          for (const marker of band.markers) {
            const label = String(marker.id)
            const radius = settings.showMarkerNumbers
              ? Math.max(settings.markerSize / 2, (context.measureText(label).width + 4) / 2, settings.numberSize / 2 + 2)
              : settings.markerSize / 2
            const x = xAt(settings.markerPlacement === 'touch' ? marker.touchAt : marker.time)
            const y = settings.markerPlacement === 'close' ? series.priceToCoordinate(marker.price) :
              marker.role === 'support' ? lower + radius + 3 : upper - radius - 3
            if (x === null || y === null || x < 0 || x > mediaSize.width || y + radius < 0 || y - radius > mediaSize.height) continue
            const markerColor = settings.markerColors[marker.kind]
            context.fillStyle = markerColor
            context.beginPath()
            context.arc(x, y, radius, 0, Math.PI * 2)
            context.fill()
            if (settings.showMarkerNumbers) {
              context.fillStyle = numberColor(markerColor)
              context.fillText(label, x, y)
            }
            markerHits.push({ band, marker, x, y, radius })
          }
        }
        context.restore()
      })
      refreshTooltip()
    },
  }
  const primitive: ISeriesPrimitive<Time> = {
    paneViews: () => [{ renderer: () => renderer }],
    attached: params => { requestUpdate = params.requestUpdate },
  }
  series.attachPrimitive(primitive)

  return {
    sync(nextFeed: Feed, next: ReactionBandPreferences, tick: number) {
      const { bars, cutoff, inclusive, step, tape } = nextFeed
      const limit = Math.round(cutoff * 1000) + Number(inclusive)
      const firstQuote = tape?.quotes[0]?.[0]
      const nextTape = firstQuote !== undefined && firstQuote < limit ? tape : undefined
      const changedBar = feed && feed.bars !== bars ? changedRecentBarStart(bars, feed.bars) : null
      const seedChanged = feed && barIndex > 0 && feed.bars !== bars &&
        (feed.bars[0] !== bars[0] || feed.bars[barIndex - 1] !== bars[barIndex - 1])
      const reset = !engine || nextFeed.scope !== feed?.scope || step !== feed?.step || cutoff < feed.cutoff ||
        cutoff === feed.cutoff && feed.inclusive && !inclusive || quoteSource !== nextTape?.source || priceStep !== tick ||
        reactionBandInputKeys.some(key => preferences?.[key] !== next[key]) ||
        seedChanged || (changedBar !== null && changedBar < barIndex)
      if (reset) {
        engine = createReactionBands(next, tick)
        barIndex = Math.max(0, bars.length - next.lookback)
        quoteIndex = nextTape?.offset ?? 0
        lastQuoteAt = -Infinity
        through = undefined
      }
      const scan = engine!
      const previousThrough = through
      const startBar = barIndex, startQuote = quoteIndex
      const coarseEnd = nextTape ? Math.min(cutoff, nextTape.through / 1000) : cutoff
      if (nextTape) quoteIndex = Math.max(quoteIndex, nextTape.offset)
      // A candle with no quotes can fill a history gap. Once a quote is observed
      // in a candle, the engine only uses that candle's observed quote path.
      while (true) {
        const bar = bars[barIndex]
        const closeAt = bar ? bar.time + step : Infinity
        const offset = nextTape ? quoteIndex - nextTape.offset : 0
        const nextQuote = nextTape && offset < nextTape.length ? nextTape.quotes[offset] : undefined
        if (closeAt <= coarseEnd && (!nextQuote || closeAt * 1000 <= nextQuote[0])) {
          barIndex++
          if (!bar.closeOnly && lastQuoteAt < bar.time) {
            scan.observe(candleObservation(bar, step))
            through = closeAt
          }
        } else if (nextQuote && nextQuote[0] < limit) {
          const [at, price] = nextQuote
          scan.observe({ at: at / 1000, price })
          lastQuoteAt = through = at / 1000
          quoteIndex++
        } else break
      }
      const changed = reset || startBar !== barIndex || startQuote !== quoteIndex || previousThrough !== through || next !== preferences
      feed = nextFeed
      preferences = next
      priceStep = tick
      quoteSource = nextTape?.source
      if (changed) requestUpdate?.()
    },
    destroy() {
      chart.unsubscribeCrosshairMove(onHover)
      series.detachPrimitive(primitive)
      tooltip.remove()
    },
  }
}
