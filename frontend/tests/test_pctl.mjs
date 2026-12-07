import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { middlewareMode: true, hmr: false },
})

try {
  const root = './src/market-data/indicators/pctl'
  const { calculatePctl } = await server.ssrLoadModule(`${root}/pctl-calculation.ts`)
  const { createPctlOverlay } = await server.ssrLoadModule(`${root}/pctl-overlay.ts`)
  const { replaceRecentBars } = await server.ssrLoadModule('./src/market-data/mt5-feed/market-snapshots.ts')

  const bar = (index, low, high) => ({ time: (index + 1) * 60, low, high, open: low + 1, close: high - 1 })
  const lows = new Map([[12, 100], [30, 109], [48, 118.25]])
  const highs = new Map([[120, 190], [140, 178], [160, 166]])
  const bars = Array.from({ length: 170 }, (_, i) => {
    const rising = 100 + (i - 12) / 2
    if (i < 54) return bar(i, lows.get(i) ?? rising + 5, rising + 10)
    if (i < 85) return bar(i, rising - 10, i === 68 ? 128.25 : rising - 5)
    const falling = 190 - (i - 120) * 0.6
    return bar(i, falling - 10, highs.get(i) ?? falling - 5)
  })
  const rising = { from: bars[12].time, fromPrice: 100, to: bars[68].time, toPrice: 128, halfWidth: 1 }
  const falling = { from: bars[120].time, fromPrice: 190, to: bars[160].time, toPrice: 166, halfWidth: 1 }

  assert.deepEqual(calculatePctl(bars.slice(0, 51), 2, 0.01, false), [], 'A forming candle cannot confirm a third visit')
  assert.deepEqual(calculatePctl(bars.slice(0, 51), 2, 0.01, true), [
    { ...rising, to: bars[48].time, toPrice: 118 },
  ], 'A third swing inside the band confirms it without touching its center')
  assert.deepEqual(calculatePctl(bars.slice(0, 79), 2, 0.01, true), [rising], 'A later resistance visit extends the original rising support band')
  assert.deepEqual(calculatePctl(bars, 2, 0.01, false), [rising, falling], 'Both historical bands stay visible')
  assert.deepEqual(calculatePctl(bars, 99, 0.01, false), [], 'Increasing swing strength recalculates historical bands')
  const crossedBeforeSetup = bars.slice(0, 51).map((candle, i) => {
    const price = 100 + (i - 12) / 2
    return i >= 17 && i <= 26 ? bar(i, price - 8, price - 2) : candle
  })
  assert.ok(!calculatePctl(crossedBeforeSetup, 2, 0.01, true).some(band => band.from === rising.from),
    'Three aligned pivots cannot confirm a band that cut through the move before its second anchor')

  const repeated = Array.from({ length: 106 }, (_, i) => {
    const price = 100 + i / 2
    return bar(i, i >= 12 && (i - 12) % 18 === 0 ? price : price + 5, price + 10)
  })
  assert.deepEqual(calculatePctl(repeated, 2, 0.01, false), [{
    from: repeated[12].time, fromPrice: 106, to: repeated[102].time, toPrice: 151, halfWidth: 1,
  }], 'Overlapping repeated contacts extend a single band')

  const longLows = new Set([110, 430, 750])
  const longHistory = Array.from({ length: 852 }, (_, i) => {
    const price = 100 + i / 8
    const candle = bar(i, longLows.has(i) ? price : price + 20, price + 28)
    return { ...candle, time: candle.time + (i > 250 ? 3600 : 0), closeOnly: i === 500 }
  })
  assert.deepEqual(calculatePctl(longHistory, 99, 0.01, false), [{
    from: longHistory[110].time, fromPrice: 113.75, to: longHistory[750].time, toPrice: 193.75, halfWidth: 1,
  }], 'A band can span more than 500 closed candles and still follows chart spacing across gaps')

  let primitive, updates = 0
  let visible = { from: bars[0].time, to: bars.at(-1).time }
  const strokes = []
  const context = {
    save() {}, restore() {}, closePath() {}, fill() {},
    beginPath() { this.path = [] }, moveTo(x, y) { this.path.push([x, y]) }, lineTo(x, y) { this.path.push([x, y]) },
    stroke() { strokes.push(this.path) },
  }
  const overlay = createPctlOverlay({ timeScale: () => ({ getVisibleRange: () => visible, timeToCoordinate: time => time / 60 }) }, {
    priceToCoordinate: price => 200 - price,
    attachPrimitive(value) { primitive = value; value.attached({ requestUpdate: () => updates++ }) },
    detachPrimitive(value) { assert.equal(value, primitive); primitive = undefined },
  })
  const draw = () => primitive.paneViews()[0].renderer().draw({ useMediaCoordinateSpace: fn => fn({ context }) })
  overlay.sync(bars, 2, 2, false, 'dark')
  draw()
  assert.deepEqual(strokes, [
    [[13, 99], [69, 71], [69, 73], [13, 101]],
    [[121, 9], [161, 33], [161, 35], [121, 11]],
  ], 'Draw both parallel outlines in price coordinates')
  const updated = replaceRecentBars(bars, [{ ...bars.at(-1), close: 140 }])
  overlay.sync(updated, 2, 2, false, 'dark')
  assert.equal(updates, 1, 'Changing only the live candle does not recalculate confirmed geometry')
  visible = { from: bars[110].time, to: bars.at(-1).time }
  strokes.length = 0
  draw()
  assert.equal(strokes.length, 1, 'Draw only intersecting historical bands when panning')
  overlay.sync(updated, 99, 2, false, 'dark')
  assert.equal(updates, 2)
  strokes.length = 0
  draw()
  assert.deepEqual(strokes, [])
  overlay.destroy()
  assert.equal(primitive, undefined)

  console.log('✓ PCTL: near-touch confirmation, support-to-resistance, distinct historical bands, long history and slider recalculation')
} finally {
  await server.close()
}
