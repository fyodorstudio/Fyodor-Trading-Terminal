import assert from 'node:assert/strict'
import { Window } from 'happy-dom'
import { createServer } from 'vite'

const dom = new Window({ url: 'http://localhost:5173' })
globalThis.window = dom
const server = await createServer({ server: { middlewareMode: true, hmr: false } })

try {
  const root = '/src/market-data/indicators/reaction-band'
  const { calculateReactionBands } = await server.ssrLoadModule(`${root}/reaction-band-calculation.ts`)
  const { createReactionBandOverlay } = await server.ssrLoadModule(`${root}/reaction-band-overlay.ts`)
  const { replaceRecentBars } = await server.ssrLoadModule('/src/market-data/mt5-feed/market-snapshots.ts')
  const { defaultReactionBandPreferences: settings, readReactionBandPreferences, saveReactionBandPreferences, validReactionBandSettings } =
    await server.ssrLoadModule(`${root}/reaction-band-preferences.ts`)
  const fixture = rows => rows.map(([open, high, low, close], index) => ({ time: index + 1, open, high, low, close }))
  const base = [[150, 153, 148, 150], [151, 153, 100, 105], [107, 155, 107, 150],
    [151, 200, 151, 196], [194, 197, 147, 150], [149, 153, 100, 105],
    [107, 155, 107, 150], [151, 200, 151, 196], [194, 197, 147, 150]]
  const scanResult = (rows, allBarsClosed = true) => calculateReactionBands(fixture(rows), settings, 1, allBarsClosed)
  const currentBands = result => {
    const current = result.active ?? result.history.at(-1)
    return current ? [current.support, current.resistance] : []
  }
  const scan = (rows, allBarsClosed = true) => currentBands(scanResult(rows, allBarsClosed))
  const support = bands => bands.find(({ lower, upper }) => lower === 100 && upper === 110)
  const newSupportMarkers = (rows, allBarsClosed = true) => support(scan(rows, allBarsClosed)).markers
    .filter(marker => marker.touchAt > base.length)
  assert.deepEqual(scan(base.slice(0, -1)), [], 'Both edges need a second confirmed turn')
  assert.deepEqual(scan(base, false), [], 'A forming departure cannot confirm a range')
  const pair = scan(base)
  assert.deepEqual(pair.map(({ lower, upper, from, confirmedAt }) => ({ lower, upper, from, confirmedAt })), [
    { lower: 100, upper: 110, from: 2, confirmedAt: 9 },
    { lower: 190, upper: 200, from: 4, confirmedAt: 9 },
  ])
  const gap = 2 * 86400
  const separateDays = fixture(base).map(bar => bar.time >= 5 ? { ...bar, time: bar.time + gap } : bar)
  const acrossDays = support(currentBands(calculateReactionBands(separateDays, settings, 1, true)))
  assert.equal(acrossDays.from, 2)
  assert.equal(acrossDays.confirmedAt, gap + 9, 'Range confirmation depends on travel rather than a time window')
  const shifted = scan([...base.slice(0, 5), [149, 153, 104, 106], ...base.slice(6)])
  assert.ok(support(shifted), 'Nearby turning wicks belong to one boundary even when their footprints differ')
  const busyMiddle = [[149, 152, 130, 132], [132, 164, 131, 163], [163, 168, 160, 166], [165, 169, 134, 135]]
  assert.deepEqual(scan([...base, ...busyMiddle, ...busyMiddle, ...busyMiddle]), pair,
    'Repeated interior rotations do not add bands or markers')
  const innerFirst = [...base.slice(0, -1).map(row => row.map(price => price / 2 + 75)), [172, 173, 146, 148]]
  assert.deepEqual(scan(innerFirst).map(({ lower, upper }) => [lower, upper]), [[125, 135], [165, 175]])
  assert.deepEqual(scan([...innerFirst, ...base]).map(({ lower, upper }) => [lower, upper]), [[100, 110], [190, 200]],
    'A later, wider established range replaces earlier interior bands')
  assert.ok(scanResult([...innerFirst, ...base]).history.some(range => range.support.lower === 125 && range.endedAt > 9),
    'The superseded pair is retained with its actual endpoint')
  let price = 150
  const driftTo = end => {
    const rows = []
    while (price !== end) {
      const next = price + Math.sign(end - price) * 2
      rows.push([price, Math.max(price, next) + 0.5, Math.min(price, next) - 0.5, next])
      price = next
    }
    return rows
  }
  const slowClimb = driftTo(280)
  assert.deepEqual(scan([...base, ...slowClimb]), pair, 'An orderly drift does not count as a breakaway')
  const relocated = scan([...base, ...slowClimb, ...[220, 280, 220, 280, 248].flatMap(driftTo)])
  assert.equal(relocated.length, 2)
  assert.ok(relocated.every(band => band.lower > 200), 'A newly established range outside the old one can take over after a slow drift')
  const gerLike = base.map(row => row.map(price => price * 3 + 25390))
  const gerPair = currentBands(calculateReactionBands(fixture(gerLike), settings, 0.1, true))
  assert.deepEqual(gerPair.map(({ lower, upper }) => [lower, upper]), [[25690, 25714], [25966, 25990]],
    'Band width follows the scale of the range on an index-sized example')

  const chop = [[113, 115, 98, 98], [98, 100, 97, 99], [99, 101, 98, 98], [98, 100, 97, 99], [99, 101, 98, 98]]
  const sweepRows = [...base, ...chop.slice(0, -1), [99, 101, 95, 97], [98, 119, 98, 115]]
  assert.deepEqual(newSupportMarkers([...base, ...chop]), [], 'Several shallow closes beyond support leave the visit unresolved')
  assert.deepEqual(newSupportMarkers([...base, ...chop, [98, 119, 98, 115]]),
    [{ kind: 'rejection', touchAt: 10, time: 15, price: 115 }], 'Shallow closes recover as a rejection')
  assert.deepEqual(newSupportMarkers(sweepRows), [{ kind: 'sweep', touchAt: 10, time: 15, price: 115 }])
  assert.deepEqual(newSupportMarkers(sweepRows, false), [], 'A forming recovery cannot emit a sweep')
  assert.deepEqual(newSupportMarkers([...base, [118, 119, 91, 115]]), [{ kind: 'rejection', touchAt: 10, time: 10, price: 115 }],
    'A deep wick with a close on the original side is a rejection')
  assert.deepEqual(newSupportMarkers([...base, [118, 119, 89, 98], [98, 115, 97, 113]]), [],
    'An extended wick alone cannot confirm a breakout or sweep')
  const breakaway = [...base, ...chop, [98, 99, 89, 90]]
  assert.deepEqual(newSupportMarkers(breakaway), [], 'Breakaway alone is still tentative')
  const breakout = [...breakaway, [91, 97, 90, 95]]
  assert.deepEqual(newSupportMarkers(breakout), [{ kind: 'breakout', touchAt: 10, time: 16, price: 95 }])
  assert.equal(scanResult(breakout).history.at(-1).endedAt, 16, 'An accepted breakout ends both projections')
  assert.deepEqual(newSupportMarkers([...breakaway, [92, 101, 91, 97], [98, 117, 98, 115]]),
    [{ kind: 'sweep', touchAt: 10, time: 17, price: 115 }], 'A close back inside the hold buffer can turn a probe into a sweep')
  const drift = [...base, [118, 119, 91, 92], [92, 93, 90, 91], [91, 92, 89, 90], [90, 94, 90, 93]]
  assert.deepEqual(newSupportMarkers(drift), [], 'A distant close with too little fresh progress cannot arm a breakout')
  assert.deepEqual(scan([...breakout, [95, 106, 92, 95]]), scan(breakout), 'A broken range stops counting visits')
  const mirrored = scan(breakout.map(([open, high, low, close]) => [300 - open, 300 - low, 300 - high, 300 - close]))
  assert.deepEqual(mirrored[1].markers.at(-1), { kind: 'breakout', touchAt: 10, time: 16, price: 205 }, 'Resistance uses mirrored distances')

  const six = [[150, 153, 148, 150], [151, 153, 104, 106], [107, 139, 107, 136], [136, 137, 100, 105], [107, 155, 107, 150],
    [151, 200, 151, 196], [194, 197, 147, 150], [149, 153, 100, 105], [107, 155, 107, 150], [151, 200, 151, 196],
    [194, 197, 147, 150], [149, 151, 95, 105], [105, 125, 104, 122]]
  const sixPair = scanResult(six).active
  assert.equal(scanResult(six.slice(0, 10)).active, undefined)
  assert.equal(sixPair.support.confirmedAt, 11)
  assert.equal(sixPair.support.from, 2, 'An earlier related touch can start the visible band before the first selected turn')
  assert.deepEqual(sixPair.support.markers.map(marker => [marker.touchAt, marker.kind]),
    [[2, 'rejection'], [4, 'rejection'], [8, 'rejection'], [12, 'rejection']])
  assert.deepEqual(sixPair.resistance.markers.map(marker => [marker.touchAt, marker.kind]),
    [[6, 'rejection'], [10, 'rejection']])
  assert.equal(scanResult(six, false).active.support.markers.length, 3, 'The sixth reaction waits for the recovery candle to close')

  const storageKey = 'fyodor.indicators.reaction-band.v1'
  assert.deepEqual(readReactionBandPreferences(), settings)
  const custom = { ...settings, enabled: true, sweepPercent: 35, bandColor: '#1f70c0', showMarkers: false,
    markerPlacement: 'close', markerSize: 32, showMarkerNumbers: false, numberSize: 18, projectionMinutes: 75, extendBands: false, rangeHistory: 'all' }
  saveReactionBandPreferences(custom)
  assert.deepEqual(readReactionBandPreferences(), custom)
  assert.equal(validReactionBandSettings({ ...settings, holdPercent: 105 }), false)
  dom.localStorage.setItem(storageKey, '{"minimumTicks":0,"bandColor":"red","breakoutPercent":25,"holdPercent":90}')
  assert.equal(readReactionBandPreferences().minimumTicks, settings.minimumTicks)
  assert.equal(readReactionBandPreferences().bandColor, settings.bandColor)
  assert.equal(readReactionBandPreferences().holdPercent, 25)

  const element = dom.document.createElement('div')
  let hover, primitive, updates = 0
  let visibleRange = { from: 1, to: 20 }, spacing = 10, offset = 0
  let priceCoordinate = price => 260 - price
  const chart = {
    chartElement: () => element,
    timeScale: () => ({
      getVisibleRange: () => visibleRange, timeToCoordinate: time => (time - offset) * spacing,
      timeToIndex: time => time, logicalToCoordinate: index => (index - offset) * spacing,
    }),
    subscribeCrosshairMove: callback => { hover = callback },
    unsubscribeCrosshairMove: callback => { assert.equal(callback, hover); hover = undefined },
    priceScale: () => ({ width: () => 0 }),
    paneSize: () => ({ height: 200 }),
    options: () => ({ localization: { timeFormatter: time => `Candle ${time}` } }),
  }
  const series = {
    attachPrimitive: attached => { primitive = attached; attached.attached({ requestUpdate: () => updates++ }) },
    detachPrimitive: detached => { assert.equal(detached, primitive); primitive = undefined },
    priceFormatter: () => ({ format: String }),
    priceToCoordinate: price => priceCoordinate(price),
  }
  const overlay = createReactionBandOverlay(chart, series)
  const rectangles = [], outlineAlphas = [], dots = [], labels = []
  const context = {
    save() {}, restore() {}, beginPath() {}, fill() {},
    fillRect() {}, strokeRect(x, y, w, h) { rectangles.push([x, y, w, h]); outlineAlphas.push(this.globalAlpha) },
    arc(x, y, radius) { dots.push([x, y, this.fillStyle, radius]) },
    measureText(label) { return { width: label.length * 6 } },
    fillText(label, x, y) { labels.push({ label, x, y, font: this.font }) },
  }
  const draw = () => {
    rectangles.length = 0
    outlineAlphas.length = 0
    dots.length = 0
    labels.length = 0
    primitive.paneViews()[0].renderer().draw({
      useMediaCoordinateSpace: callback => callback({ context, mediaSize: { width: 200, height: 200 } }),
    })
  }
  const sample = fixture(sweepRows)
  const sync = (bars, preferences = settings, allBarsClosed = true) =>
    overlay.sync(bars, preferences, 1, allBarsClosed, 'test', bars.at(-1)?.time, 3600)
  sync(sample, settings, false)
  draw()
  assert.deepEqual(rectangles, [[20, 150, 150, 10], [40, 60, 130, 10]], '120 minutes on H1 projects two candle widths')
  assert.ok(!dots.some(([x]) => x === 100), 'The last live update does not show a provisional marker')
  const beforeLiveTick = updates
  sync(replaceRecentBars(sample, [{ ...sample.at(-1), close: 116 }]), settings, false)
  assert.equal(updates, beforeLiveTick, 'Updates to a forming candle reuse the closed-candle result')
  sync(sample)
  draw()
  assert.deepEqual(dots.find(([x]) => x === 100), [100, 171, settings.markerColors.sweep, 8])
  hover({ paneIndex: 0, point: { x: 100, y: 171 } })
  assert.match(element.querySelector('[role="tooltip"]').textContent, /#5 Sweep · 100–110\s+Touch Candle 10 · Confirmed Candle 15/)
  sync(sample, { ...settings, extendBands: false, markerPlacement: 'close', markerSize: 32, numberSize: 16 })
  draw()
  assert.deepEqual(rectangles, [[20, 150, 130, 10], [40, 60, 110, 10]], 'Extension off stops at the last chart candle')
  assert.deepEqual(dots.find(([x]) => x === 150), [150, 145, settings.markerColors.sweep, 16])
  assert.equal(labels.find(({ label }) => label === '5').font, '600 16px sans-serif')
  sync(sample, { ...settings, projectionMinutes: 30 })
  draw()
  assert.deepEqual(rectangles, [[20, 150, 135, 10], [40, 60, 115, 10]], '30 minutes on H1 projects half a candle width')
  sync(sample, { ...settings, showMarkerNumbers: false })
  draw()
  assert.equal(labels.length, 0)
  assert.equal(dots.length, 5)
  sync(sample, { ...settings, showMarkers: false })
  draw()
  assert.deepEqual(dots, [])
  sync(fixture(breakout))
  draw()
  assert.deepEqual(rectangles, [[20, 150, 140, 10], [40, 60, 120, 10]], 'Both bands stop at the confirming breakout candle')
  visibleRange = { from: 17, to: 20 }
  draw()
  assert.deepEqual(rectangles, [])
  offset = 16
  sync(sample)
  draw()
  assert.equal(rectangles.length, 2, 'Active boundaries remain visible in the future area')
  offset = 18
  draw()
  assert.equal(rectangles.length, 0, 'The projection ends before more distant future space')
  offset = 0
  visibleRange = { from: 1, to: 20 }
  sync(sample.slice(0, 8))
  draw()
  assert.deepEqual(rectangles, [], 'Rewind removes a band whose confirming candle is still in the future')
  sync(fixture(six))
  draw()
  assert.deepEqual(labels.sort((a, b) => a.x - b.x).map(({ label, x, y }) => [label, x, y]),
    [['1', 20, 171], ['2', 40, 171], ['3', 60, 49], ['4', 80, 171], ['5', 100, 49], ['6', 120, 171]],
    'Reactions are numbered across both boundaries in touch order, above resistance and below support')

  const many = fixture(Array.from({ length: 5 }, (_, index) => base.map(row => row.map(value => value + 220 * index))).flat())
  visibleRange = { from: 1, to: 50 }
  spacing = 3
  priceCoordinate = price => 190 - price / 7
  sync(many)
  draw()
  assert.equal(rectangles.length, 2, 'Current mode hides the older pairs')
  sync(many, { ...settings, rangeHistory: 'previous' })
  draw()
  assert.equal(rectangles.length, 8)
  sync(many, { ...settings, rangeHistory: 'all' })
  draw()
  assert.equal(rectangles.length, 10, 'All history draws every detected pair in the loaded scan')
  assert.deepEqual(outlineAlphas, [...Array(8).fill(0.34), 0.85, 0.85])
  overlay.destroy()
  assert.equal(element.querySelector('[role="tooltip"]'), null)
  console.log('✓ Reaction Band: separate visits, stable bands, tick distances, breakaway and hold, replay, markers and settings')
} finally {
  await server.close()
  await dom.happyDOM.close()
}
