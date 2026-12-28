import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { middlewareMode: true, hmr: false },
})

try {
  const root = './src/market-data/indicators/msv2'
  const { calculateMsv2, calculateMsv2Guides } = await server.ssrLoadModule(`${root}/msv2-calculation.ts`)
  const { createMsv2Overlay } = await server.ssrLoadModule(`${root}/msv2-overlay.ts`)
  const { replaceRecentBars } = await server.ssrLoadModule('./src/market-data/mt5-feed/market-snapshots.ts')

  const lineAt = i => 100 + (i - 7) * 0.5
  const candle = (i, low, high, close) => ({ time: (i + 1) * 3600 + (i > 41 ? 86400 : 0), open: (high + low) / 2, low, high, close })
  const bars = Array.from({ length: 86 }, (_, i) => {
    const price = lineAt(i)
    if (i === 7 || i === 23) return candle(i, price, price + 4, price + 2)
    if ((i >= 30 && i <= 32) || i >= 60) {
      if (i === 68) return candle(i, price - 5, price + 0.25, price - 2.5)
      return candle(i, price - 9, price - 4, price - 7)
    }
    const rally = Math.max(0, 14 - Math.abs(46 - i) * 2)
    return candle(i, price + 5 + rally, price + 9 + rally, price + 7 + rally)
  })
  const expected = { startIndex: 7, startPrice: 100, slope: 0.5, breakIndex: 60, retestIndex: 68, confirmedIndex: 69 }
  const geometry = ({ score: _score, ...setup }) => setup

  assert.equal(calculateMsv2(bars.slice(0, 59), 0.01), undefined, 'An early dip that reclaims rising support is not a completed reversal')
  assert.equal(calculateMsv2(bars.slice(0, 68), 0.01), undefined, 'A break alone is not a completed setup')
  assert.equal(calculateMsv2(bars.slice(0, 69), 0.01), undefined, 'A wick at the line waits for rejection follow-through')
  assert.deepEqual(geometry(calculateMsv2(bars, 0.01)), expected, 'Select the original support line through a break and rejection from below')
  const reclaimed = bars.map((bar, i) => i < 68 ? bar : candle(i, lineAt(i) + 3, lineAt(i) + 9, lineAt(i) + 7))
  assert.equal(calculateMsv2(reclaimed, 0.01), undefined, 'A retest that reclaims the original side does not qualify')
  const mirror = bars.map(({ time, open, close, low, high }) => ({ time, open: 500 - open, close: 500 - close, low: 500 - high, high: 500 - low }))
  assert.deepEqual(geometry(calculateMsv2(mirror, 0.01)), { ...expected, startPrice: 400, slope: -0.5 },
    'The same sequence recognizes former falling resistance acting as support')

  const shallowAt = i => 100 + (i - 7) * 0.20
  const competing = Array.from({ length: 108 }, (_, i) => {
    if (i >= 60 && i < 68) return candle(i, bars[i].low - 5, bars[i].high - 5, bars[i].close - 5)
    if (i < 70) return bars[i]
    const price = shallowAt(i)
    if (i < 85) {
      const descent = 8 - (i - 70) * 0.5
      return candle(i, price + descent, price + descent + 4, price + descent + 2)
    }
    if (i === 85) return candle(i, price, price + 4, price + 2)
    if (i === 100) return candle(i, price - 6, price - 0.25, price - 3)
    if (i >= 94 && i < 100) return candle(i, price - 22, price - 16, price - 20)
    if (i >= 94) return candle(i, price - 8, price - 4, price - 6.5)
    return candle(i, price + 1, price + 5, price + 3)
  })
  assert.deepEqual(geometry(calculateMsv2(competing.slice(0, 90), 0.01)), expected,
    'Replay selects the first setup before the competing line has a retest')
  const laterSetup = calculateMsv2(competing, 0.01)
  assert.equal(laterSetup.confirmedIndex, 101, 'The later setup only qualifies after its own confirmed retest')

  const guideBars = Array.from({ length: 49 }, (_, i) => {
    const price = 100 + i * 0.5
    const high = [5, 21].includes(i) ? 12 : i === 13 ? 35 : i === 42 ? 12.5 : 3
    const low = [9, 27].includes(i) ? -7 : -2
    return candle(i, price + low, price + high, price + 0.5)
  })
  const guideSetup = { ...expected, startIndex: 0 }
  assert.deepEqual(calculateMsv2Guides(guideBars.slice(0, 24), guideSetup, 0.01), { upper: undefined, lower: undefined },
    'A second swing requires closed bars to confirm')
  assert.deepEqual(calculateMsv2Guides(guideBars.slice(0, 25), guideSetup, 0.01), { upper: 12, lower: undefined },
    'Show the qualified side independently and ignore an isolated spike')
  assert.deepEqual(calculateMsv2Guides(guideBars, guideSetup, 0.01), { upper: 12, lower: -7 },
    'Parallel guides use independent offsets and stay fixed through later visits')
  const piercedGuide = guideBars.map((bar, i) => i === 21 ? { ...bar, high: bar.high + 1, close: bar.high + 0.5 } : bar)
  assert.deepEqual(calculateMsv2Guides(piercedGuide.slice(0, 25), guideSetup, 0.01), { upper: undefined, lower: undefined },
    'A candle closing through the guide is not a second rejection')

  let primitive, updates = 0
  const strokes = [], outerStrokes = []
  const context = {
    save() {}, restore() {}, beginPath() {},
    moveTo(x, y) { this.start = [x, y] }, lineTo(x, y) { this.end = [x, y] },
    stroke() { (this.lineWidth === 1.5 ? strokes : outerStrokes).push([this.start, this.end]) },
  }
  const chart = { timeScale: () => ({ timeToCoordinate: time => time / 3600 }) }
  const series = {
    priceToCoordinate: price => 500 - price,
    attachPrimitive(value) { primitive = value; value.attached({ requestUpdate: () => updates++ }) },
    detachPrimitive(value) { assert.equal(value, primitive); primitive = undefined },
  }
  const overlay = createMsv2Overlay(chart, series)
  let range = { from: bars[0].time, to: bars.at(-1).time }
  const sync = (data, replaying, scope = 'NAS100:H1', visible = true) => overlay.sync(data, scope, 2, replaying, 'dark', () => range, visible)
  const draw = () => primitive.paneViews()[0].renderer().draw({ useMediaCoordinateSpace: fn => fn({ context, mediaSize: { width: 500 } }) })
  sync(bars.slice(0, 70), false)
  draw()
  assert.deepEqual(strokes, [], 'A forming candle cannot confirm and draw the line')
  sync(bars.slice(0, 70), true)
  draw()
  assert.deepEqual(strokes, [[[8, 400], [94, 369]]], 'Replay can draw the line when the cursor closes the confirming candle')
  range = { from: bars[30].time, to: bars.at(-1).time }
  sync(bars, false)
  draw()
  assert.deepEqual(strokes.at(-1), [[8, 400], [109, 361.5]], 'Keep the original range and anchors as more candles close')
  const priorUpdates = updates
  const tick = replaceRecentBars(bars, [{ ...bars.at(-1), close: bars.at(-1).close + 0.25 }])
  sync(tick, false)
  assert.equal(updates, priorUpdates, 'Revising only an open candle does not redraw a confirmed line')
  strokes.length = 0
  sync(bars.slice(0, 69), true)
  draw()
  assert.deepEqual(strokes, [], 'Seeking before confirmation removes the future line')
  sync(bars, false, 'NAS100:M30')
  draw()
  assert.deepEqual(strokes, [], 'Switching the chart scope captures the new range')
  range = { from: competing[0].time, to: competing.at(-1).time }
  sync(competing.slice(0, 90), true, 'second-window')
  draw()
  assert.equal(strokes.length, 1, 'One confirmed setup is visible')
  strokes.length = 0
  sync(competing, true, 'second-window')
  draw()
  assert.equal(strokes.length, 1, 'A stronger later setup replaces the line without overlaying a second one')
  assert.ok(Math.abs(strokes[0][1][1] - (400 - laterSetup.slope * (competing.length - 1 - laterSetup.startIndex))) < 1e-8)

  const replayBars = competing.map((bar, i) => [16, 36].includes(i) ? { ...bar, high: lineAt(i) + 14 } : bar)
  function replayWithVisibility(scope, toggle) {
    const frames = []
    const fullRange = { from: replayBars[0].time, to: replayBars.at(-1).time }
    range = fullRange
    sync(replayBars.slice(0, 65), true, scope)
    for (let length = 66; length <= replayBars.length; length++) {
      const next = replayBars.slice(0, length)
      strokes.length = 0
      outerStrokes.length = 0
      if (toggle) {
        // Replay can move the screen onward while MSV2 is hidden.
        range = { from: replayBars[30].time, to: replayBars.at(-1).time }
        sync(next, true, scope, false)
        draw()
        assert.deepEqual([...strokes, ...outerStrokes], [], 'Hiding MSV2 clears all three lines')
      }
      sync(next, true, scope)
      draw()
      frames.push([...strokes, ...outerStrokes])
    }
    return frames
  }
  const baseline = replayWithVisibility('visible-run', false)
  assert.ok(baseline.some(frame => frame.length > 1), 'The overlay draws confirmed guides alongside the middle line')
  assert.deepEqual(replayWithVisibility('toggled-run', true), baseline, 'Replay produces identical geometry at every candle with repeated toggles')
  strokes.length = 0
  outerStrokes.length = 0
  let hiddenReads = 0
  const hiddenBars = new Proxy(replayBars, { get(target, key, receiver) {
    hiddenReads++
    return Reflect.get(target, key, receiver)
  } })
  sync(hiddenBars, true, 'toggled-run', false)
  overlay.rescan({ from: replayBars[96].time, to: replayBars.at(-1).time })
  assert.equal(hiddenReads, 0, 'A hidden overlay does not read candle history on data updates or pans')
  sync(replayBars, true, 'toggled-run')
  draw()
  assert.deepEqual([...strokes, ...outerStrokes], [], 'Showing MSV2 applies the viewport chosen while it was hidden')
  overlay.rescan({ from: replayBars[0].time, to: replayBars.at(-1).time })
  draw()
  assert.equal(strokes.length, 1, 'Zooming back out recovers the setup from the wider range')
  overlay.destroy()
  assert.equal(primitive, undefined)

  console.log('✓ MSV2: break and retest, independent parallel guides, replay toggle stability and viewport rescans')
} finally {
  await server.close()
}
