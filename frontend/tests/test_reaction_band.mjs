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
  const scan = (rows, allBarsClosed = true) => calculateReactionBands(fixture(rows), settings, 1, allBarsClosed)
  const support = bands => bands.find(({ lower, upper }) => lower === 100 && upper === 110)
  assert.deepEqual(scan(base.slice(0, -1)), [], 'Both edges need a second confirmed turn')
  assert.deepEqual(scan(base, false), [], 'A forming departure cannot confirm a range')
  const pair = scan(base)
  assert.deepEqual(pair.map(({ lower, upper, from, confirmedAt }) => ({ lower, upper, from, confirmedAt })), [
    { lower: 100, upper: 110, from: 2, confirmedAt: 9 },
    { lower: 190, upper: 200, from: 4, confirmedAt: 9 },
  ])
  const gap = 2 * 86400
  const separateDays = fixture(base).map(bar => bar.time >= 5 ? { ...bar, time: bar.time + gap } : bar)
  const acrossDays = support(calculateReactionBands(separateDays, settings, 1, true))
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
  const gerPair = calculateReactionBands(fixture(gerLike), settings, 0.1, true)
  assert.deepEqual(gerPair.map(({ lower, upper }) => [lower, upper]), [[25690, 25714], [25966, 25990]],
    'Band width follows the scale of the range on an index-sized example')

  const chop = [[113, 115, 98, 98], [98, 100, 97, 99], [99, 101, 98, 98], [98, 100, 97, 99], [99, 101, 98, 98]]
  const sweepRows = [...base, ...chop, [98, 119, 98, 115]]
  assert.deepEqual(support(scan([...base, ...chop])).markers, [], 'Several shallow closes beyond support leave the visit unresolved')
  assert.deepEqual(support(scan(sweepRows)).markers, [{ kind: 'sweep', time: 15, price: 115 }])
  assert.deepEqual(support(scan(sweepRows, false)).markers, [], 'A forming recovery cannot emit a sweep')
  assert.deepEqual(support(scan([...base, [118, 119, 99, 115]])).markers, [{ kind: 'rejection', time: 10, price: 115 }],
    'A one-tick poke can still resolve as a rejection')
  assert.deepEqual(support(scan([...base, [118, 119, 89, 98], [98, 115, 97, 113]])).markers, [],
    'An extended wick alone cannot confirm a breakout or sweep')
  const breakaway = [...base, ...chop, [98, 99, 89, 90]]
  assert.deepEqual(support(scan(breakaway)).markers, [], 'Breakaway alone is still tentative')
  const breakout = [...breakaway, [91, 97, 90, 95]]
  assert.deepEqual(support(scan(breakout)).markers, [{ kind: 'breakout', time: 16, price: 95 }])
  assert.deepEqual(scan(breakout).map(band => band.until), [16, 16], 'An accepted breakout ends both projections')
  assert.deepEqual(support(scan([...breakaway, [92, 101, 91, 97], [98, 117, 98, 115]])).markers,
    [{ kind: 'sweep', time: 17, price: 115 }], 'A close back inside the hold buffer can turn a probe into a sweep')
  const drift = [...base, [118, 119, 91, 92], [92, 93, 90, 91], [91, 92, 89, 90], [90, 94, 90, 93]]
  assert.deepEqual(support(scan(drift)).markers, [], 'A distant close with too little fresh progress cannot arm a breakout')
  assert.deepEqual(scan([...breakout, [95, 106, 92, 95]]), scan(breakout), 'A broken range stops counting visits')
  const mirrored = scan(breakout.map(([open, high, low, close]) => [300 - open, 300 - low, 300 - high, 300 - close]))
  assert.deepEqual(mirrored[1].markers, [{ kind: 'breakout', time: 16, price: 205 }], 'Resistance uses mirrored distances')

  const storageKey = 'fyodor.indicators.reaction-band.v1'
  assert.deepEqual(readReactionBandPreferences(), settings)
  const custom = { ...settings, enabled: true, sweepPercent: 35, bandColor: '#1f70c0', showMarkers: false }
  saveReactionBandPreferences(custom)
  assert.deepEqual(readReactionBandPreferences(), custom)
  assert.equal(validReactionBandSettings({ ...settings, holdPercent: 105 }), false)
  dom.localStorage.setItem(storageKey, '{"minimumTicks":0,"bandColor":"red","breakoutPercent":25,"holdPercent":90}')
  assert.equal(readReactionBandPreferences().minimumTicks, settings.minimumTicks)
  assert.equal(readReactionBandPreferences().bandColor, settings.bandColor)
  assert.equal(readReactionBandPreferences().holdPercent, 25)

  const element = dom.document.createElement('div')
  let hover, primitive, updates = 0
  let visibleRange = { from: 1, to: 20 }
  const chart = {
    chartElement: () => element,
    timeScale: () => ({ getVisibleRange: () => visibleRange, timeToCoordinate: time => time * 10 }),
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
    priceToCoordinate: price => 260 - price,
  }
  const overlay = createReactionBandOverlay(chart, series)
  const rectangles = [], dots = []
  const context = {
    save() {}, restore() {}, beginPath() {}, fill() {},
    fillRect() {}, strokeRect(x, y, w, h) { rectangles.push([x, y, w, h]) },
    arc(x, y) { dots.push([x, y, this.fillStyle]) },
  }
  const draw = () => {
    rectangles.length = 0
    dots.length = 0
    primitive.paneViews()[0].renderer().draw({
      useMediaCoordinateSpace: callback => callback({ context, mediaSize: { width: 200, height: 200 } }),
    })
  }
  const sample = fixture(sweepRows)
  overlay.sync(sample, settings, 1, false, 'test')
  draw()
  assert.deepEqual(rectangles, [[20, 150, 180, 10], [40, 60, 160, 10]], 'Both active boundaries extend to the visible right edge')
  assert.ok(!dots.some(([x]) => x === 150), 'The last live update does not show a provisional marker')
  const beforeLiveTick = updates
  overlay.sync(replaceRecentBars(sample, [{ ...sample.at(-1), close: 116 }]), settings, 1, false, 'test')
  assert.equal(updates, beforeLiveTick, 'Updates to a forming candle reuse the closed-candle result')
  overlay.sync(sample, settings, 1, true, 'test')
  draw()
  assert.ok(dots.some(dot => String(dot) === `150,145,${settings.markerColors.sweep}`))
  hover({ paneIndex: 0, point: { x: 150, y: 145 } })
  assert.match(element.querySelector('[role="tooltip"]').textContent, /Sweep · 100–110/)
  overlay.sync(sample, { ...settings, showMarkers: false }, 1, true, 'test')
  draw()
  assert.deepEqual(dots, [])
  overlay.sync(fixture(breakout), settings, 1, true, 'test')
  draw()
  assert.deepEqual(rectangles, [[20, 150, 140, 10], [40, 60, 120, 10]], 'Both bands stop at the confirming breakout candle')
  visibleRange = { from: 17, to: 20 }
  draw()
  assert.deepEqual(rectangles, [])
  overlay.sync(sample, settings, 1, true, 'test')
  draw()
  assert.equal(rectangles.length, 2, 'Active boundaries remain visible in the future area')
  visibleRange = { from: 1, to: 20 }
  overlay.sync(sample.slice(0, 8), settings, 1, true, 'test')
  draw()
  assert.deepEqual(rectangles, [], 'Rewind removes a band whose confirming candle is still in the future')
  overlay.destroy()
  assert.equal(element.querySelector('[role="tooltip"]'), null)
  console.log('✓ Reaction Band: separate visits, stable bands, tick distances, breakaway and hold, replay, markers and settings')
} finally {
  await server.close()
  await dom.happyDOM.close()
}
