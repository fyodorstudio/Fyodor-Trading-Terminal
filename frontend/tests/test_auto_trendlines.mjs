import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { middlewareMode: true, hmr: false },
})

try {
  const root = './src/market-data/indicators/auto-trendlines'
  const { createAutoTrendlineCalculator } = await server.ssrLoadModule(`${root}/auto-trendline-calculation.ts`)
  const { createAutoTrendlineOverlay } = await server.ssrLoadModule(`${root}/auto-trendline-overlay.ts`)
  const { defaultAutoTrendlinePreferences: defaults } = await server.ssrLoadModule(`${root}/auto-trendline-preferences.ts`)
  const { replaceRecentBars } = await server.ssrLoadModule('./src/market-data/mt5-feed/market-snapshots.ts')

  const lows = new Map([[15, 100], [20, 102.5], [25, 105], [30, 110], [35, 114], [40, 118]])
  const bars = Array.from({ length: 46 }, (_, i) => ({
    time: (i + 1) * 60 + (i > 19 ? 3600 : 0), open: 124, high: 130, low: lows.get(i) ?? 120, close: 124,
  }))
  const input = { ...defaults.input, swingStrength: 1, touchSpacing: 5 }
  const empty = { support: undefined, resistance: undefined }
  const expected = index => ({ support: {
    from: bars[15].time, fromPrice: 100, to: bars[index].time, toPrice: 100 + (index - 15) * 0.5,
  }, resistance: undefined })
  const calculate = (data, settings = input, replaying = true) => createAutoTrendlineCalculator().sync(data, settings, replaying)

  assert.deepEqual(calculate(bars.slice(0, 24)), empty, 'Two anchors alone cannot draw a line')
  assert.deepEqual(calculate(bars.slice(0, 27), input, false), empty, 'The live candle cannot confirm the third pivot')
  assert.deepEqual(calculate(bars.slice(0, 27)), expected(26), 'The closed replay candle can confirm the pivot')
  assert.deepEqual(calculate(bars.slice(0, 28), input, false), expected(27), 'The line extends to the live candle by bar index across gaps')
  assert.deepEqual(calculate(bars.slice(0, 27), { ...input, touchSpacing: 6 }), empty, 'Clustered touches do not qualify')
  assert.deepEqual(calculate(bars), expected(45), 'Later valid candidates do not move the original anchors')
  assert.deepEqual(calculate(bars, { ...input, lookback: 30 }), empty, 'The line ages out from its first anchor')

  const mirror = bars.map(({ time, open, high, low, close }) => ({
    time, open: 240 - open, high: 240 - low, low: 240 - high, close: 240 - close,
  }))
  assert.deepEqual(calculate(mirror), { support: undefined, resistance: {
    from: bars[15].time, fromPrice: 140, to: bars[45].time, toPrice: 125,
  } }, 'Falling resistance uses swing highs')

  function revise(data, index, patch) {
    return data.map((bar, i) => i === index ? { ...bar, ...patch } : bar)
  }
  const nearTouch = revise(bars.slice(0, 27), 25, { low: 105.2 })
  assert.deepEqual(calculate(nearTouch), expected(26), 'A near-touch within the ATR tolerance confirms')
  assert.deepEqual(calculate(nearTouch, { ...input, touchAtrPercent: 0 }), empty)
  const crossed = revise(bars.slice(0, 27), 21, { low: 90, close: 94 })
  assert.deepEqual(calculate(crossed), empty, 'A close materially through the line before activation rejects it')

  let breaking = revise(bars.slice(0, 31), 27, { low: 98 })
  breaking = revise(breaking, 28, { low: 98, close: 106.45 })
  breaking = revise(breaking, 29, { low: 98, close: 101 })
  breaking = revise(breaking, 30, { low: 98, close: 101 })
  assert.deepEqual(calculate(breaking.slice(0, 29)), expected(28), 'Wicks and marginal closes leave the line active')
  assert.deepEqual(calculate(breaking.slice(0, 30)), expected(29), 'A marginal close did not start the break count')
  assert.deepEqual(calculate(breaking, input, false), expected(30), 'The live second breach cannot retire the line')
  assert.deepEqual(calculate(breaking), empty, 'Two consecutive confirmed breaches remove the line')
  const recovered = revise(breaking, 29, { close: 124 })
  assert.deepEqual(calculate(recovered), expected(30), 'A recovery resets the break count')

  const calculator = createAutoTrendlineCalculator()
  let live = breaking.slice(0, 27)
  assert.deepEqual(calculator.sync(live, input, false), empty)
  for (let i = 27; i < breaking.length; i++) {
    live = replaceRecentBars(live, breaking.slice(i - 1, i + 1))
    assert.deepEqual(calculator.sync(live, input, false), calculate(live, input, false))
  }
  live = replaceRecentBars(live, [breaking[30], bars[31]])
  assert.deepEqual(calculator.sync(live, input, false), empty, 'A new live candle closes the second breach')
  live = replaceRecentBars(live, [recovered[29], breaking[30], bars[31]])
  assert.deepEqual(calculator.sync(live, input, false), expected(31), 'Revising a closed candle rebuilds earlier decisions')
  assert.deepEqual(calculator.sync(live.slice(0, 25), input, true), empty, 'Seeking back removes a future confirmation')

  let primitive
  const strokes = []
  const overlay = createAutoTrendlineOverlay({ timeScale: () => ({ timeToCoordinate: time => time / 60 }) }, {
    priceToCoordinate: price => price,
    attachPrimitive(value) { primitive = value },
    detachPrimitive(value) { assert.equal(value, primitive); primitive = undefined },
  })
  overlay.sync(bars, { ...defaults, input, style: { ...defaults.style, dashed: true, width: 3 } }, true)
  const context = {
    save() {}, restore() {}, beginPath() {},
    setLineDash(dash) { this.dash = dash }, moveTo(x, y) { this.from = [x, y] }, lineTo(x, y) { this.to = [x, y] },
    stroke() { strokes.push({ from: this.from, to: this.to, color: this.strokeStyle, width: this.lineWidth, dash: this.dash }) },
  }
  primitive.paneViews()[0].renderer().draw({ useMediaCoordinateSpace: fn => fn({ context, mediaSize: { width: 200 } }) })
  assert.deepEqual(strokes, [{ from: [16, 100], to: [106, 115], color: defaults.style.supportColor, width: 3, dash: [8, 4] }])
  overlay.destroy()
  assert.equal(primitive, undefined)

  console.log('✓ Auto Trendlines: swing confirmation, sticky anchors, breakout, replay and price-pane rendering')
} finally {
  await server.close()
}
