import type { IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, Logical, MouseEventParams, Time } from 'lightweight-charts'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { drawingLogicalToTime, drawingTimeToLogical, type DrawingTimeline } from '../../chart-drawings/drawing-coordinates'
import { changedRecentBarStart } from '../../mt5-feed/market-snapshots'
import { candleObservation, createReactionBands, type Band, type BandSelection, type Marker } from './reaction-band-calculation'
import { reactionBandInputKeys, reactionBandMarkerLabels, type ReactionBandPreferences } from './reaction-band-preferences'
import type { ReactionQuoteTape } from './use-reaction-quotes'
import './reaction-band.css'

type VisitNumbers = Map<Marker, number>
type DisplayBand = BandSelection & {
  from: number; to?: number; numbers: VisitNumbers; markers: Marker[]; joinsLeft?: boolean; joinsRight?: boolean
}
type BandHit = { view: DisplayBand; left: number; right: number; top: number; bottom: number }
type MarkerHit = { view: DisplayBand; marker: Marker; x: number; y: number; radius: number }
type Feed = {
  bars: OhlcBar[]; timeline: DrawingTimeline; step: number; historyStep?: number; cutoff: number; inclusive: boolean
  scope: string; tape?: ReactionQuoteTape
}
const roleName = (role: Band['role']) => role === 'support' ? 'Support' : 'Resistance'
const markerTouch = (marker: Marker) => marker.retouchAt ?? marker.touchAt

function numberColor(color: string) {
  const red = Number.parseInt(color.slice(1, 3), 16), green = Number.parseInt(color.slice(3, 5), 16), blue = Number.parseInt(color.slice(5, 7), 16)
  return (red * 299 + green * 587 + blue * 114) / 1000 >= 128 ? '#111824' : '#ffffff'
}

function numberVisits(numbers: VisitNumbers, visits: Marker[]) {
  visits.sort((a, b) => markerTouch(a) - markerTouch(b) || a.id - b.id)
  for (const marker of visits) if (!numbers.has(marker)) numbers.set(marker, numbers.size + 1)
}

function bandsForDisplay(engine: ReturnType<typeof createReactionBands>, history: ReactionBandPreferences['rangeHistory']) {
  const displayed: DisplayBand[] = []
  const episodes = new Map<number, { numbers: VisitNumbers; markers: Marker[] }>()
  const previous = new Map<Band, DisplayBand>()
  for (const [index, period] of engine.structure.entries()) {
    const to = engine.structure[index + 1]?.from
    if (to === period.from) continue
    const group = episodes.get(period.episode) ?? { numbers: new Map<Marker, number>(), markers: [] as Marker[] }
    episodes.set(period.episode, group)
    for (const { band, role, separation = 0 } of period.levels) {
      const prior = previous.get(band)
      const origin = band.markers[0]
      // A newly visible band can start at the wick that formed it even when
      // an unrelated boundary changed during the wait for confirmation.
      const forming = !prior && origin?.role === role && origin.time >= period.from && origin.time <= (to ?? Infinity)
      const from = forming ? band.from : Math.max(band.from, period.from)
      const markers: Marker[] = []
      let last = prior?.numbers === group.numbers ? prior.markers.at(-1) : undefined
      for (const marker of band.markers) {
        if (markerTouch(marker) < from || (to !== undefined && markerTouch(marker) >= to)) continue
        // Repeated taps without a move at the structure's scale share a marker.
        if (marker.kind === 'rejection' && last?.kind === 'rejection' && marker.role === last.role &&
          marker.separation < separation) continue
        markers.push(marker)
        last = marker
      }
      for (const marker of markers) group.markers.push(marker)
      const contiguous = prior?.role === role && prior.to === from
      if (contiguous && prior.numbers === group.numbers) {
        prior.to = to
        for (const marker of markers) prior.markers.push(marker)
      } else {
        if (contiguous) prior.joinsRight = true
        const segment = { band, role, from, to, markers, numbers: group.numbers, joinsLeft: contiguous }
        displayed.push(segment)
        previous.set(band, segment)
      }
    }
  }
  for (const group of episodes.values()) numberVisits(group.numbers, group.markers)
  if (history === 'current') return displayed
  const extras = engine.bands.filter(band => !previous.has(band)).sort((a, b) => a.lastAt - b.lastAt)
  const additional: DisplayBand[] = []
  for (const band of history === 'previous' ? extras.slice(-3) : engine.bands) {
    const occupied = displayed.filter(segment => segment.band === band)
    const numbers: VisitNumbers = new Map()
    numberVisits(numbers, [...band.markers])
    let from = band.from
    let role = band.markers[0]?.role ?? band.role
    function addGap(start: number, end: number) {
      function add(left: number, right: number) {
        additional.push({ band, role, from: left, to: right, numbers,
          markers: band.markers.filter(marker => markerTouch(marker) >= left && markerTouch(marker) < right) })
      }
      for (const segment of occupied) {
        if (segment.from >= end) break
        if ((segment.to ?? Infinity) <= start) continue
        if (segment.from > start) add(start, segment.from)
        start = Math.max(start, segment.to ?? Infinity)
      }
      if (end > start) add(start, end)
    }
    for (const marker of band.markers.filter(marker => marker.flippedTo).sort((a, b) => a.time - b.time)) {
      addGap(from, marker.time)
      from = marker.time
      role = marker.flippedTo!
    }
    addGap(from, band.lastAt)
  }
  return [...additional, ...displayed]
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
  let display: DisplayBand[] = []
  let requestUpdate: (() => void) | undefined
  let pointer: { x: number; y: number } | undefined
  const bandHits: BandHit[] = [], markerHits: MarkerHit[] = []

  function refreshTooltip() {
    const point = pointer
    let hit: MarkerHit | undefined
    let nearest = Infinity
    if (point) for (const marker of markerHits) {
      const distance = Math.hypot(marker.x - point.x, marker.y - point.y)
      if (distance > marker.radius + 3 || distance > nearest) continue
      hit = marker
      nearest = distance
    }
    const view = hit?.view ?? (point && bandHits.findLast(box => point.x >= box.left && point.x <= box.right &&
      point.y >= box.top && point.y <= box.bottom)?.view)
    if (!point || !view || !engine || !feed) {
      tooltip.hidden = true
      return
    }
    const format = (price: number) => series.priceFormatter().format(price)
    const timeFormatter = chart.options().localization.timeFormatter
    const stamp = (at: number) => timeFormatter?.(Math.floor(at) as Time) ?? new Date(at * 1000).toISOString()
    const { band, role, numbers } = view
    const interval = `${format(band.lower)}–${format(band.upper)}`
    const marker = hit?.marker
    const lines = [marker ? `#${numbers.get(marker)} ${reactionBandMarkerLabels[marker.kind]} · ${interval}` :
      `${roleName(role)} Band · ${interval}`]
    if (marker) {
      lines.push(`Touch ${stamp(marker.touchAt)} · ${marker.quote ? 'Updated' : 'Candle evidence through'} ${stamp(marker.time)}`)
      if (marker.kind === 'breakdown') lines.push('Price moved below support')
      if (marker.kind === 'breakout') lines.push('Price moved above resistance')
      if (marker.breakAt !== undefined) lines.push(`Break attempt ${stamp(marker.breakAt)}`)
      if (marker.acceptedAt !== undefined) lines.push(`Price acceptance ${stamp(marker.acceptedAt)}`)
      if (marker.retouchAt !== undefined && marker.retouchPrice !== undefined) {
        lines.push(`Retest ${stamp(marker.retouchAt)} · ${format(marker.retouchPrice)}`)
      }
      if (marker.kind === 'failedAuction') lines.push(`Reclaimed ${stamp(marker.time)}`)
      if (marker.flippedTo) lines.push(`Retest held · Became ${roleName(marker.flippedTo).toLowerCase()}`)
      if (marker.quote) lines.push(`Observed in band ${marker.inside.toFixed(1)}s · Beyond buffer ${marker.outside.toFixed(1)}s`)
      if (marker.depth > 0) lines.push(`Maximum penetration ${format(marker.depth)}`)
    } else {
      const status = view.to === undefined ? engine.status(band) : undefined
      lines.push(status ?? (band.confirmedAt === undefined ? 'Watching for a retest' : `Confirmed ${stamp(band.confirmedAt)}`))
    }
    const logical = scale.coordinateToLogical?.(point.x)
    const cursorTime = logical == null ? undefined : drawingLogicalToTime(logical, feed.timeline, feed.step)
    const asOf = marker?.breakAt ?? marker?.time ?? Math.min(view.to ?? through ?? Infinity, cursorTime ?? Infinity)
    for (const role of ['resistance', 'support'] as const) {
      const frozen = marker?.counts?.[role]
      const visits = [...numbers].filter(([visit]) => visit.kind === 'rejection' && visit.role === role &&
        visit.time <= asOf && (frozen === undefined || frozen.includes(visit.id))).map(([, number]) => number)
      lines.push(`${roleName(role)} rejections · ${visits.length}${visits.length ? ` (${visits.map(number => `#${number}`).join('/')})` : ''}`)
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
      target.useMediaCoordinateSpace(({ context, mediaSize }) => {
        context.save()
        context.lineWidth = 1
        context.font = `600 ${settings.numberSize}px sans-serif`
        context.textAlign = 'center'
        context.textBaseline = 'middle'
        for (const view of display) {
          const { band, role, numbers } = view
          const left = xAt(view.from), right = view.to === undefined && band.active ? end : xAt(view.to ?? band.lastAt)
          const upper = series.priceToCoordinate(band.upper), lower = series.priceToCoordinate(band.lower)
          if (left === null || right === null || upper === null || lower === null || right <= 0 || left >= mediaSize.width ||
            lower < 0 || upper > mediaSize.height) continue
          const opacity = view.to === undefined ? 1 : settings.pastOpacity / 100
          if (!opacity) continue
          const start = Math.max(-1, left)
          const height = Math.max(1, lower - upper), width = Math.max(1, Math.min(mediaSize.width + 1, right) - start)
          const color = role === 'support' ? settings.supportColor : settings.resistanceColor
          context.strokeStyle = context.fillStyle = color
          context.globalAlpha = opacity * settings.fillOpacity / 100
          context.fillRect(start, upper, width, height)
          context.globalAlpha = opacity
          context.setLineDash(band.confirmedAt === undefined ? [4, 3] : [])
          const joinsLeft = view.joinsLeft && settings.pastOpacity > 0
          if (joinsLeft || view.joinsRight) {
            const stop = start + width, bottom = upper + height
            context.beginPath()
            context.moveTo(start, upper)
            context.lineTo(stop, upper)
            if (view.joinsRight) context.moveTo(stop, bottom)
            else context.lineTo(stop, bottom)
            context.lineTo(start, bottom)
            if (!joinsLeft) context.lineTo(start, upper)
            context.stroke()
          } else context.strokeRect(start, upper, width, height)
          bandHits.push({ view, left: start, right: start + width, top: upper, bottom: upper + height })

          if (!settings.showMarkers) continue
          for (const marker of view.markers) {
            const label = String(numbers.get(marker))
            const radius = settings.showMarkerNumbers
              ? Math.max(settings.markerSize / 2, (context.measureText(label).width + 4) / 2, settings.numberSize / 2 + 2)
              : settings.markerSize / 2
            const x = xAt(settings.markerPlacement === 'touch' ? markerTouch(marker) : marker.time)
            const touch = series.priceToCoordinate(marker.retouchPrice ?? marker.touchPrice)
            const anchor = settings.markerPlacement === 'close' ? series.priceToCoordinate(marker.price) : touch === null ? null :
              touch + ((marker.flippedTo ?? marker.role) === 'support' ? radius + 3 : -radius - 3)
            if (x === null || anchor === null || x < 0 || x > mediaSize.width || 2 * radius + 2 > mediaSize.height) continue
            const y = Math.max(radius + 1, Math.min(anchor, mediaSize.height - radius - 1))
            const markerColor = settings.markerColors[marker.kind]
            context.fillStyle = markerColor
            context.beginPath()
            context.arc(x, y, radius, 0, Math.PI * 2)
            context.fill()
            if (settings.showMarkerNumbers) {
              context.fillStyle = numberColor(markerColor)
              context.fillText(label, x, y)
            }
            markerHits.push({ view, marker, x, y, radius })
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
      const historyStep = nextFeed.historyStep ?? step
      const limit = Math.round(cutoff * 1000) + Number(inclusive)
      const firstQuote = tape?.quotes[0]?.[0]
      const nextTape = firstQuote !== undefined && firstQuote < limit ? tape : undefined
      const changedBar = feed && feed.bars !== bars ? changedRecentBarStart(bars, feed.bars) : null
      const seedChanged = feed && barIndex > 0 && feed.bars !== bars &&
        (feed.bars[0] !== bars[0] || feed.bars[barIndex - 1] !== bars[barIndex - 1])
      const reset = !engine || !feed || nextFeed.scope !== feed.scope || historyStep !== (feed.historyStep ?? feed.step) || cutoff < feed.cutoff ||
        cutoff === feed.cutoff && feed.inclusive && !inclusive || quoteSource !== nextTape?.source || priceStep !== tick ||
        reactionBandInputKeys.some(key => preferences?.[key] !== next[key]) ||
        seedChanged || (changedBar !== null && changedBar < barIndex)
      if (reset) {
        engine = createReactionBands(next, tick)
        barIndex = 0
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
        const closeAt = bar ? bar.time + historyStep : Infinity
        const offset = nextTape ? quoteIndex - nextTape.offset : 0
        const nextQuote = nextTape && offset < nextTape.length ? nextTape.quotes[offset] : undefined
        if (closeAt <= coarseEnd && (!nextQuote || closeAt * 1000 <= nextQuote[0])) {
          barIndex++
          if (!bar.closeOnly && lastQuoteAt < bar.time) {
            scan.observe(candleObservation(bar, historyStep))
            through = closeAt
          }
        } else if (nextQuote && nextQuote[0] < limit) {
          const [at, price] = nextQuote
          scan.observe({ at: at / 1000, price })
          lastQuoteAt = through = at / 1000
          quoteIndex++
        } else break
      }
      const changed = reset || startBar !== barIndex || startQuote !== quoteIndex || previousThrough !== through ||
        next !== preferences || feed?.timeline !== nextFeed.timeline || feed?.step !== step
      feed = nextFeed
      preferences = next
      priceStep = tick
      quoteSource = nextTape?.source
      if (changed) {
        display = bandsForDisplay(scan, next.rangeHistory)
        requestUpdate?.()
      }
    },
    destroy() {
      chart.unsubscribeCrosshairMove(onHover)
      series.detachPrimitive(primitive)
      tooltip.remove()
    },
  }
}
