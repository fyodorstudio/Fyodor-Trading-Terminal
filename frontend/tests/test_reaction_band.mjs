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
  const base = [[120, 122, 118, 120], [113, 116, 100, 110], [116, 120, 116, 118],
    [119, 123, 117, 121], [115, 118, 100, 110], [116, 121, 115, 118]]
  const scan = (rows, allBarsClosed = true) => calculateReactionBands(fixture(rows), settings, 1, allBarsClosed)
  const support = bands => bands.find(({ lower, upper }) => lower === 100 && upper === 110)
  assert.equal(support(scan(base.slice(0, 5))), undefined, 'A second touch still needs a confirmed reaction')
  assert.equal(support(scan(base, false)), undefined, 'A forming candle cannot confirm a band')
  assert.deepEqual(support(scan(base)), { lower: 100, upper: 110, from: 2, confirmedAt: 6, activity: 6, markers: [] })
  const noDeparture = [base[0], base[1], [110, 115, 107, 115], [112, 115, 100, 110], base[5]]
  assert.equal(support(scan(noDeparture)), undefined, 'A brief move with the candle still overlapping the area is part of one visit')
  const gap = 2 * 86400
  const separateDays = fixture(base).map(bar => bar.time >= 4 ? { ...bar, time: bar.time + gap } : bar)
  const acrossDays = support(calculateReactionBands(separateDays, settings, 1, true))
  assert.equal(acrossDays.from, 2)
  assert.equal(acrossDays.confirmedAt, gap + 6, 'The same price area can connect visits days apart')
  const shifted = scan([...base.slice(0, 4), [115, 118, 102, 112], base[5]])
  assert.ok(shifted.some(({ lower, upper }) => lower === 101 && upper === 111), 'Slightly offset reactions share a tick-aligned band')
  const disjoint = scan([...base, ...base.map(row => row.map(price => price + 24))])
  assert.ok(support(disjoint) && disjoint.some(({ lower, upper }) => lower === 124 && upper === 134),
    'Independent reactions at a different price keep a separate band')
  const oneTail = scan([base[0], [113, 116, 91, 110], [121, 125, 121, 124], ...base.slice(3)])
  assert.ok(support(oneTail), 'A long wick from only one visit cannot pull the bottom edge away from their common prices')

  const chop = [[113, 115, 98, 98], [98, 100, 97, 99], [99, 101, 98, 98], [98, 100, 97, 99], [99, 101, 98, 98]]
  const sweepRows = [...base, ...chop, [98, 119, 98, 115]]
  assert.deepEqual(support(scan([...base, ...chop])).markers, [], 'Several shallow closes beyond support leave the visit unresolved')
  assert.deepEqual(support(scan(sweepRows)).markers, [{ kind: 'sweep', time: 12, price: 115 }])
  assert.deepEqual(support(scan(sweepRows, false)).markers, [], 'A forming recovery cannot emit a sweep')
  assert.deepEqual(support(scan([...base, [118, 119, 99, 115]])).markers, [{ kind: 'rejection', time: 7, price: 115 }],
    'A one-tick poke can still resolve as a rejection')
  assert.deepEqual(support(scan([...base, [118, 119, 89, 98], [98, 115, 97, 113]])).markers, [],
    'An extended wick alone cannot confirm a breakout or sweep')
  const breakaway = [...base, ...chop, [98, 99, 89, 90]]
  assert.deepEqual(support(scan(breakaway)).markers, [], 'Breakaway alone is still tentative')
  const breakout = [...breakaway, [91, 97, 90, 95]]
  assert.deepEqual(support(scan(breakout)).markers, [{ kind: 'breakout', time: 13, price: 95 }])
  assert.deepEqual(support(scan([...breakaway, [92, 101, 91, 97], [98, 117, 98, 115]])).markers,
    [{ kind: 'sweep', time: 14, price: 115 }], 'A close back inside the hold buffer can turn a probe into a sweep')
  const drift = [...base, [118, 119, 91, 92], [92, 93, 90, 91], [91, 92, 89, 90], [90, 94, 90, 93]]
  assert.deepEqual(support(scan(drift)).markers, [], 'A distant close with too little fresh progress cannot arm a breakout')
  const flipped = [...breakout, [95, 106, 92, 95]]
  assert.deepEqual(support(scan(flipped)).markers.map(marker => marker.kind), ['breakout', 'rejection'],
    'A retest from below shares the same band after the break')
  const mirrored = scan(breakout.map(([open, high, low, close]) => [210 - open, 210 - low, 210 - high, 210 - close]))
  assert.deepEqual(support(mirrored).markers, [{ kind: 'breakout', time: 13, price: 115 }], 'Resistance uses mirrored distances')

  const storageKey = 'fyodor.indicators.reaction-band.v1'
  assert.deepEqual(readReactionBandPreferences(), settings)
  const custom = { ...settings, enabled: true, sweepPercent: 35, bandColor: '#1f70c0', showMarkers: false, maxBands: 3 }
  saveReactionBandPreferences(custom)
  assert.deepEqual(readReactionBandPreferences(), custom)
  assert.equal(validReactionBandSettings({ ...settings, holdPercent: 105 }), false)
  dom.localStorage.setItem(storageKey, '{"minimumTicks":0,"bandColor":"red","breakoutPercent":25,"holdPercent":90}')
  assert.equal(readReactionBandPreferences().minimumTicks, settings.minimumTicks)
  assert.equal(readReactionBandPreferences().bandColor, settings.bandColor)
  assert.equal(readReactionBandPreferences().holdPercent, 25)

  const element = dom.document.createElement('div')
  let hover, primitive, updates = 0
  const chart = {
    chartElement: () => element,
    timeScale: () => ({ getVisibleRange: () => ({ from: 1, to: 20 }), timeToCoordinate: time => time * 10 }),
    subscribeCrosshairMove: callback => { hover = callback },
    unsubscribeCrosshairMove: callback => { assert.equal(callback, hover); hover = undefined },
    priceScale: () => ({ width: () => 0 }),
    paneSize: () => ({ height: 150 }),
    options: () => ({ localization: { timeFormatter: time => `Candle ${time}` } }),
  }
  const series = {
    attachPrimitive: attached => { primitive = attached; attached.attached({ requestUpdate: () => updates++ }) },
    detachPrimitive: detached => { assert.equal(detached, primitive); primitive = undefined },
    priceFormatter: () => ({ format: String }),
    priceToCoordinate: price => 160 - price,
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
      useMediaCoordinateSpace: callback => callback({ context, mediaSize: { width: 200, height: 150 } }),
    })
  }
  const sample = fixture(sweepRows)
  overlay.sync(sample, settings, 1, false, 12, 'test')
  draw()
  assert.ok(rectangles.some(rect => String(rect) === '20,50,100,10'), 'The band extends from the first visit through the playhead')
  assert.ok(!dots.some(([x]) => x === 120), 'The last live update does not show a provisional marker')
  const beforeLiveTick = updates
  overlay.sync(replaceRecentBars(sample, [{ ...sample.at(-1), close: 116 }]), settings, 1, false, 12, 'test')
  assert.equal(updates, beforeLiveTick, 'Updates to a forming candle reuse the closed-candle result')
  overlay.sync(sample, settings, 1, true, 12, 'test')
  draw()
  assert.ok(dots.some(dot => String(dot) === `120,45,${settings.markerColors.sweep}`))
  hover({ paneIndex: 0, point: { x: 120, y: 45 } })
  assert.match(element.querySelector('[role="tooltip"]').textContent, /Sweep · 100–110/)
  overlay.sync(sample, { ...settings, showMarkers: false }, 1, true, 12, 'test')
  draw()
  assert.deepEqual(dots, [])
  overlay.sync(sample.slice(0, 5), settings, 1, true, 5, 'test')
  draw()
  assert.deepEqual(rectangles, [], 'Rewind removes a band whose confirming candle is still in the future')
  overlay.destroy()
  assert.equal(element.querySelector('[role="tooltip"]'), null)
  console.log('✓ Reaction Band: separate visits, stable bands, tick distances, breakaway and hold, replay, markers and settings')
} finally {
  await server.close()
  await dom.happyDOM.close()
}
