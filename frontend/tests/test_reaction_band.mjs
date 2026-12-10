import assert from 'node:assert/strict'
import { Window } from 'happy-dom'
import { createServer } from 'vite'

const dom = new Window({ url: 'http://localhost:5173' })
globalThis.window = dom
const server = await createServer({ server: { middlewareMode: true, hmr: false } })

try {
  const root = '/src/market-data/indicators/reaction-band'
  const { createReactionBands, candleObservation } = await server.ssrLoadModule(`${root}/reaction-band-calculation.ts`)
  const { createReactionBandOverlay } = await server.ssrLoadModule(`${root}/reaction-band-overlay.ts`)
  const { defaultReactionBandPreferences: settings, readReactionBandPreferences, saveReactionBandPreferences, validReactionBandSettings } =
    await server.ssrLoadModule(`${root}/reaction-band-preferences.ts`)
  const observe = (engine, points) => points.forEach(([at, price]) => engine.observe({ at, price }))
  const initial = [[1, 120], [2, 100], [2.5, 123], [4, 200], [5, 174], [6, 160], [7, 105], [7.6, 117]]
  const seed = (points = initial) => {
    const engine = createReactionBands(settings, 1)
    observe(engine, points)
    return [engine, engine.bands.find(band => band.lower === 100)]
  }
  const [watching, early] = seed(initial.slice(0, 3))
  assert.ok(early, 'One observed reversal starts a provisional band')
  assert.equal(early.confirmedAt, undefined)
  assert.equal(early.markers[0].touchAt, 2)
  assert.equal(early.markers[0].time, 2.5)
  observe(watching, initial.slice(3))
  assert.equal(early.confirmedAt, 7.6, 'First independent retest confirms within the same second')
  assert.deepEqual(early.markers.map(marker => marker.kind), ['rejection', 'rejection'])

  const [engine, support] = seed()
  observe(engine, [[10, 109], [12, 103], [18, 109], [20, 117]])
  assert.equal(support.markers.length, 3, 'Consolidation around the band forms one visit')
  assert.equal(support.markers.at(-1).inside, 8)
  observe(engine, [[21, 109], [22, 99], [25, 98], [29, 99], [33, 101], [39, 117]])
  assert.equal(support.markers.at(-1).kind, 'rejection', 'Shallow outside chop can resolve as a rejection')
  observe(engine, [[41, 109], [42, 88], [42.9, 118]])
  assert.equal(support.markers.at(-1).kind, 'sweep', 'A deep spike can resolve before anything trades beyond it')
  assert.equal(support.markers.at(-1).breakAt, 42)

  observe(engine, [[45, 105], [50, 88], [54, 83]])
  assert.equal(support.markers.at(-1).kind, 'breakdownAttempt')
  const attempt = support.markers.at(-1)
  const counts = structuredClone(attempt.counts)
  assert.equal(counts.support.length, 4)
  assert.equal(counts.resistance.length, 1)
  observe(engine, [[64, 82], [74, 82], [84, 81]])
  assert.equal(attempt.kind, 'breakdown')
  assert.equal(attempt.acceptedAt, 84)
  observe(engine, [[90, 118], [1_000_000, 106], [1_000_001, 120]])
  assert.equal(attempt.kind, 'failedAuction')
  assert.equal(attempt.breakAt, 50)
  assert.equal(attempt.acceptedAt, 84)
  assert.equal(attempt.time, 90)
  assert.deepEqual(attempt.counts, counts, 'A later rejection does not change the break tally')
  assert.equal(support.markers.at(-1).kind, 'rejection')
  assert.ok(engine.bands.includes(support), 'A far-future revisit uses the original band')

  const [flipping, level] = seed()
  const id = level.id
  observe(flipping, [[10, 105], [11, 87], [12, 81], [16, 103], [17, 90]])
  assert.equal(level.role, 'resistance')
  assert.equal(level.id, id)
  assert.equal(level.markers.at(-1).flippedTo, 'resistance')
  observe(flipping, [[22, 105], [23, 91]])
  assert.equal(level.markers.at(-1).role, 'resistance')
  assert.equal(level.markers.at(-1).kind, 'rejection')
  observe(flipping, [[25, 99], [26, 124], [31, 108], [32, 119]])
  assert.equal(level.role, 'support')
  assert.equal(level.id, id)
  assert.equal(level.markers.at(-1).kind, 'breakout')

  const [gapEngine, gapBand] = seed()
  observe(gapEngine, [[10, 105], [11, 84], [80_000, 83]])
  assert.equal(gapBand.markers.at(-1).kind, 'breakdownAttempt', 'Gaps do not contribute to acceptance')

  const [parked, pastBand] = seed()
  observe(parked, [[10, 105], [11, 37], [22, 34], [33, 35], [45, 32]])
  assert.equal(pastBand.active, false, 'A deep accepted departure stops projecting the band')
  observe(parked, [[100_000, 101], [100_001, 118]])
  assert.equal(pastBand.active, true)
  assert.equal(pastBand.markers.at(-1).kind, 'failedAuction')
  assert.ok(parked.bands.includes(pastBand))

  const [merging, original] = seed()
  observe(merging, [[9, 171], [10, 111], [11, 145]])
  assert.equal(merging.bands.filter(band => band.role === 'support').length, 1)
  assert.equal(original.upper, 121)
  assert.equal(original.markers.at(-1).touchAt, 10, 'A nearby distinct visit belongs to the original level')
  observe(merging, [[13, 160], [14, 112], [15, 160]])
  assert.equal(original.markers.filter(marker => marker.touchAt === 14).length, 1, 'A matching turn does not duplicate a tracked visit')

  const [structure] = seed()
  const established = structure.bands.length
  observe(structure, [[30, 160], [31, 132], [33, 162], [35, 129], [36, 153]])
  assert.equal(structure.bands.length, established, 'Interior stair steps do not introduce new bands')
  observe(structure, [[40, 195], [41, 242], [42, 216]])
  assert.equal(structure.bands.filter(band => band.role === 'resistance').length, 2, 'A separate upper area stays separate')

  const [coarse, coarseBand] = seed()
  coarse.observe(candleObservation({ time: 12, open: 118, high: 120, low: 89, close: 117 }, 60))
  assert.equal(coarseBand.markers.at(-1).kind, 'rejection')
  assert.equal(coarseBand.markers.at(-1).quote, false, 'OHLC evidence does not claim exact sweep order or time')

  const storageKey = 'fyodor.indicators.reaction-band.v1'
  assert.equal(settings.pastOpacity, 100)
  assert.deepEqual(readReactionBandPreferences(), settings)
  dom.localStorage.setItem(storageKey, JSON.stringify({ bandColor: '#1f70c0', enabled: true, markerPlacement: 'close' }))
  assert.equal(readReactionBandPreferences().supportColor, '#1f70c0')
  assert.equal(readReactionBandPreferences().pastOpacity, 100)
  const custom = { ...settings, pastOpacity: 80, fillOpacity: 22, markerPlacement: 'close', supportColor: '#1f70c0' }
  saveReactionBandPreferences(custom)
  assert.deepEqual(readReactionBandPreferences(), custom)
  assert.equal(validReactionBandSettings({ ...settings, holdPercent: 105 }), false)

  const host = dom.document.createElement('div')
  const chartBars = [{ time: 0 }, { time: 60 }]
  let primitive, hover
  const chart = {
    timeScale: () => ({ logicalToCoordinate: index => index * 100 + 20 }),
    chartElement: () => host, subscribeCrosshairMove: callback => { hover = callback }, unsubscribeCrosshairMove() {},
    options: () => ({ localization: { timeFormatter: String } }), priceScale: () => ({ width: () => 0 }),
    paneSize: () => ({ height: 300 }),
  }
  const series = {
    attachPrimitive: item => { primitive = item; item.attached({ requestUpdate() {} }) }, detachPrimitive() {},
    priceToCoordinate: price => 250 - price, priceFormatter: () => ({ format: String }),
  }
  const overlay = createReactionBandOverlay(chart, series)
  const raw = [...initial, [17, 106], [17.45, 117]].map(([at, price]) => [Math.round(at * 1000), price])
  const tape = { quotes: raw, length: raw.length, through: 300_000, offset: 0, source: {} }
  let markers
  const context = { save() {}, restore() {}, fillRect() {}, strokeRect() {}, beginPath() {}, setLineDash() {}, fill() {},
    arc(x, y) { markers.push({ x, y }) }, fillText() {}, measureText: label => ({ width: label.length * 5 }) }
  function render(cutoff, inclusive = true) {
    markers = []
    overlay.sync({ bars: chartBars, timeline: chartBars, cutoff, inclusive, step: 60, scope: 'GER40', tape }, settings, 1)
    primitive.paneViews()[0].renderer().draw({
      useMediaCoordinateSpace: draw => draw({ context, mediaSize: { width: 400, height: 300 } }),
    })
    return markers
  }
  const before = render(17.45, false).length
  const confirmed = render(17.45)
  assert.equal(confirmed.length, before + 1, 'Replay reveals a raw quote on its timestamp within the open candle')
  assert.equal(render(16).length, before, 'Seeking back removes future reactions on the same fetched tape')
  const visible = render(17.45)
  hover({ paneIndex: 0, point: visible.at(-1) })
  assert.match(host.querySelector('[role="tooltip"]').textContent, /Support rejections · 3/)
  overlay.destroy()
  console.log('✓ Reaction Band: causal quotes, visits, acceptance, reclaims, role flips, merging, replay and settings')
} finally {
  await server.close()
  await dom.happyDOM.close()
}
