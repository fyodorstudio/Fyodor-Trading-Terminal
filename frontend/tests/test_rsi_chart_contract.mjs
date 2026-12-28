import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { createServer } from 'vite'
import { Window } from 'happy-dom'

// Real installed chart and production chart component; no-op canvas painting.
// These are terminal contract tests, with no visual or browser inspection.
const dom = new Window({ url: 'http://localhost:5173' })
const globals = { window: dom, document: dom.document, HTMLElement: dom.HTMLElement, Node: dom.Node,
  navigator: dom.navigator, location: dom.location, ResizeObserver: dom.ResizeObserver,
  getComputedStyle: dom.getComputedStyle.bind(dom), IS_REACT_ACT_ENVIRONMENT: true }
const previous = new Map([...Object.keys(globals), '__rsiChartLibrary'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
const frames = new Map(), contexts = new WeakMap(), paintedText = [], paintedFills = [], volumeLayers = [], upcomingStrokes = [], forecastStrokes = [], forecastRings = []; let frameId = 0, captureVolumeLayers = false
const forecastCurveStrokes = [], forecastCurveRings = []
const numberLabels = [], laneDots = [], releaseBadges = [], releaseConnections = []
dom.requestAnimationFrame = fn => { frames.set(++frameId, fn); return frameId }
dom.cancelAnimationFrame = id => frames.delete(id)
dom.HTMLCanvasElement.prototype.getContext = function () {
  if (!contexts.has(this)) contexts.set(this, new Proxy({ canvas: this,
    fillText(text, x, y) {
      paintedText.push(String(text))
      if (this.font === '10px sans-serif' && this.textBaseline === 'middle' && this.fixtureReleaseBadge) releaseBadges.push({ ...this.fixtureReleaseBadge, text: String(text), alpha: this.globalAlpha, textColor: this.fillStyle })
      if (this.font === '11px sans-serif' && this.textBaseline === 'bottom' && this.textAlign === 'center')
        numberLabels.push({ text: String(text), x, y, color: this.fillStyle })
    },
    setLineDash(dash) { this.fixtureDash = [...dash] },
    beginPath() { this.fixtureStart = undefined; this.fixtureEnd = undefined },
    moveTo(x, y) { this.fixtureStart = [x, y] }, lineTo(x, y) { this.fixtureEnd = [x, y] },
    arc(x, y, radius) {
      if (radius === 4) laneDots.push({ x, y, color: this.fillStyle, stroke: this.strokeStyle })
      if (radius === 6.5) forecastRings.push({ x, y, radius })
      if (radius === 6) forecastCurveRings.push({ x, y, radius, color: this.strokeStyle, alpha: this.globalAlpha })
    },
    ellipse(x, y, rx, ry) { this.fixtureReleaseBadge = { x, y, rx, ry, color: this.strokeStyle } },
    rect(x, y, width, height) { if (height === 16 && width >= 22) this.fixtureReleaseBadge = { x: x + width / 2, y: y + height / 2, rx: width / 2, ry: height / 2, color: this.strokeStyle } },
    stroke() {
      if (this.globalAlpha === 0.25 && this.fixtureDash?.length === 0 && this.fixtureStart && this.fixtureEnd) releaseConnections.push({ color: this.strokeStyle, from: this.fixtureStart, to: this.fixtureEnd, alpha: this.globalAlpha })
      if (captureVolumeLayers) volumeLayers.push({ kind: 'line', color: this.strokeStyle })
      if (this.fixtureDash?.join(',') === '4,4' && this.fixtureStart?.[0] === this.fixtureEnd?.[0] && this.fixtureStart?.[1] === 0)
        upcomingStrokes.push({ color: this.strokeStyle, from: this.fixtureStart, to: this.fixtureEnd })
      if (this.fixtureDash?.join(',') === '3,3' && this.fixtureStart?.[0] === this.fixtureEnd?.[0])
        forecastStrokes.push({ color: this.strokeStyle, from: this.fixtureStart, to: this.fixtureEnd })
      if (this.fixtureStart && this.fixtureEnd && (this.fixtureDash?.join(',') === '5,4' || (this.fixtureDash?.length === 0 && this.globalAlpha === 0.6)))
        forecastCurveStrokes.push({ color: this.strokeStyle, from: this.fixtureStart, to: this.fixtureEnd, alpha: this.globalAlpha, dash: this.fixtureDash })
    },
    fillRect(x, y, width, height) { if (captureVolumeLayers) volumeLayers.push({ kind: 'bar', color: this.fillStyle }); paintedFills.push({ x, y, width, height, color: this.fillStyle, alpha: this.globalAlpha }) },
    measureText: text => ({ width: String(text).length * 7, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 3 }),
  }, { get: (target, key) => target[key] ?? (() => {}), set: (target, key, value) => { target[key] = value; return true } }))
  return contexts.get(this)
}
for (const [key, value] of Object.entries({ '--chart-grid': '#eeeeee', '--chart-background': '#ffffff', '--text-muted': '#555555',
  '--text-strong': '#222222', '--chart-crosshair': '#888888', '--chart-label': '#555555', '--chart-axis': '#cccccc', '--border-strong': '#cccccc' }))
  document.documentElement.style.setProperty(key, value)
const library = await import('../node_modules/lightweight-charts/dist/lightweight-charts.development.mjs')
let chart, creates = 0
const nativeClickListeners = new Set(), nativeCrosshairListeners = new Set()
globalThis.__rsiChartLibrary = { ...library, createChart: (element, options) => {
  creates++
  chart = library.createChart(element, { ...options, autoSize: false, width: 900, height: 480,
    layout: { ...options.layout, colorParsers: [color => /^#[\da-f]{6}$/i.test(color) ? [1,3,5].map(i => parseInt(color.slice(i, i + 2), 16)).concat(1) : null] } })
  const subscribeClick = chart.subscribeClick.bind(chart), unsubscribeClick = chart.unsubscribeClick.bind(chart)
  chart.subscribeClick = handler => { nativeClickListeners.add(handler); subscribeClick(handler) }
  chart.unsubscribeClick = handler => { nativeClickListeners.delete(handler); unsubscribeClick(handler) }
  const subscribeCrosshair = chart.subscribeCrosshairMove.bind(chart), unsubscribeCrosshair = chart.unsubscribeCrosshairMove.bind(chart)
  chart.subscribeCrosshairMove = handler => { nativeCrosshairListeners.add(handler); subscribeCrosshair(handler) }
  chart.unsubscribeCrosshairMove = handler => { nativeCrosshairListeners.delete(handler); unsubscribeCrosshair(handler) }
  return chart
} }
const server = await createServer({ root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  ssr: { noExternal: ['lightweight-charts'] },
  server: { middlewareMode: true, hmr: false }, plugins: [{ name: 'real-rsi-chart', enforce: 'pre',
    resolveId(source) { if (source === 'lightweight-charts') return '\0rsi-chart-library' },
    load(id) { if (id === '\0rsi-chart-library') return 'export const { CandlestickSeries, HistogramSeries, LineSeries, LineStyle, LineType, ColorType, CrosshairMode, TickMarkType, createChart } = globalThis.__rsiChartLibrary' },
  }] })
const { createRoot } = await import('react-dom/client')
const host = document.createElement('div'), dialogHost = document.createElement('div'); document.body.append(host, dialogHost)
const root = createRoot(host), dialogRoot = createRoot(dialogHost)
const close = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} vs ${expected}`)
const closeRange = (actual, expected, message = 'Chart dates remain unchanged') => assert.ok(Math.abs(actual.from - expected.from) < 1e-9 && Math.abs(actual.to - expected.to) < 1e-9, message)
async function paint(inspect, updates = 1) {
  for (let update = 0; update < updates; update++) {
    await React.act(async () => {
      for (let pass = 0; frames.size && pass < 20; pass++) {
        const pending = [...frames]; frames.clear(); for (const [, fn] of pending) fn(performance.now())
        inspect?.()
      }
    })
    if (!frames.size) break
  }
  assert.equal(frames.size, 0, 'The pane, label and price overlays settle without a redraw loop')
}
const reactProps = element => element[Object.getOwnPropertyNames(element).find(key => key.startsWith('__reactProps$'))]
try {
  const { MarketCandlestickChart } = await server.ssrLoadModule('./src/market-data/candlestick-chart/MarketCandlestickChart.tsx')
  const { defaultChartAppearance } = await server.ssrLoadModule('./src/market-data/chart-settings/chart-appearance-preference.ts')
  const { defaultRsiPreferences } = await server.ssrLoadModule('./src/market-data/indicators/rsi/rsi-preferences.ts')
  const { defaultVolumePreferences } = await server.ssrLoadModule('./src/market-data/indicators/volume/volume-preferences.ts')
  const { defaultAtrPreferences } = await server.ssrLoadModule('./src/market-data/indicators/atr/atr-preferences.ts')
  const { defaultEfficiencyRatioPreferences } = await server.ssrLoadModule('./src/market-data/indicators/efficiency-ratio/efficiency-ratio-preferences.ts')
  const { RsiSettingsDialog } = await server.ssrLoadModule('./src/market-data/indicators/rsi/RsiSettingsDialog.tsx')
  const { BridgeConnectionContext } = await server.ssrLoadModule('./src/system-connectivity/bridge-status/bridge-status-context.ts')
  const { replaceRecentBars } = await server.ssrLoadModule('./src/market-data/mt5-feed/market-snapshots.ts')
  const makeBars = (start, step = 3600) => Array.from({ length: 100 }, (_, i) => ({ time: start + i * step,
    open: 100, high: 106, low: 94, close: 100 + Math.sin(i / 3) * 4 }))
  let bars = makeBars(1700000000), rsi = defaultRsiPreferences
  const traces = []
  let props = { bars, rsi, fitContentKey: 'EURUSD:H1', symbol: 'EURUSD', precision: 5, theme: 'light', appearance: defaultChartAppearance,
    onChartTrace: trace => traces.push(JSON.parse(trace)),
    timeDisplay: { mode: 'utc', utcOffsetMinutes: 0 }, timeframe: 'H1', activeDrawingTool: null, drawings: [], selectedDrawingId: null,
    onSelectDrawing() {}, onCreateDrawing() { return '' }, onUpdateDrawingPoint() {}, onUpdatePositionWidth() {},
    onExitDrawingMode() {}, onDataApplied() {}, hasOlderData: false, isLoadingOlderData: false, onRequestOlderData() {} }
  let bridge = null
  const render = async (next = {}) => {
    props = { ...props, ...next }
    const element = React.createElement(MarketCandlestickChart, props)
    await React.act(async () => root.render(bridge ? React.createElement(BridgeConnectionContext.Provider, { value: bridge }, element) : element))
    await paint(undefined, props.ma?.lines.some(line => line.timeframe) ? 4 : 1)
  }
  await render()
  assert.equal(traces.length, 1, 'A scope change captures one post-paint trace')
  assert.ok(traces[0].samples.every(sample => sample.index === sample.logical && JSON.stringify(sample.ohlc) === JSON.stringify(sample.native)), 'The trace compares raw candles with native timeline samples')
  assert.equal(chart.panes().length, 1)
  chart.timeScale().setVisibleLogicalRange({ from: 65, to: 110 }); await paint()
  const viewport = chart.timeScale().getVisibleLogicalRange()
  const tradingViewLogo = () => host.querySelector('a[title="Charting by TradingView"]')
  assert.ok(tradingViewLogo(), 'The installed chart library shows its logo by default')
  await render({ appearance: { ...defaultChartAppearance, showTradingViewLogo: false } })
  assert.equal(tradingViewLogo(), null, 'The installed chart library hides the logo after applying the option')
  await render({ appearance: defaultChartAppearance })
  assert.ok(tradingViewLogo(), 'The logo can be restored on the same chart')
  assert.equal(creates, 1, 'Toggling the logo does not recreate the chart')
  closeRange(chart.timeScale().getVisibleLogicalRange(), viewport)
  const candles = chart.panes()[0].getSeries()[0]
  const priceSnapshot = candles.data()
  let atr = { ...defaultAtrPreferences, enabled: true }
  const initialHoverListeners = nativeCrosshairListeners.size
  await render({ atr })
  assert.equal(chart.panes().length, 2, 'ATR creates a native shared-time pane')
  assert.equal(creates, 1, 'ATR keeps the existing price chart')
  assert.deepEqual(chart.timeScale().getVisibleLogicalRange(), viewport)
  const atrLine = chart.panes()[1].getSeries()[0]
  assert.equal(atrLine.data().length, 87, 'ATR warms up over the first fourteen true ranges')
  close(atrLine.data().at(-1).value, 12, 'ATR reports a constant high-low range')
  assert.match(host.querySelector('[aria-label="ATR values"]').textContent, /ATR 14 RMA12\.00000/)
  const atrLiveBars = replaceRecentBars(bars, [{ ...bars.at(-1), high: 120 }])
  await render({ bars: atrLiveBars })
  close(atrLine.data().at(-1).value, 13, 'Live ATR updates the current candle once')
  for (const handler of nativeCrosshairListeners) handler({ time: bars[20].time, point: { x: 100, y: 100 } })
  await paint()
  assert.match(host.querySelector('[aria-label="ATR values"]').textContent, /12\.00000$/, 'ATR legend follows the hovered candle')
  for (const handler of nativeCrosshairListeners) handler({})
  await paint()
  assert.match(host.querySelector('[aria-label="ATR values"]').textContent, /13\.00000$/)
  atr = { ...atr, length: 7, lineColor: '#123456', lineWidth: 3 }
  await render({ atr, precision: 3 })
  assert.equal(atrLine.options().color, '#123456'); assert.equal(atrLine.options().lineWidth, 3)
  assert.equal(atrLine.options().priceFormat.precision, 3)
  assert.equal(atrLine.data().length, 94)
  await render({ bars: [], fitContentKey: 'USDJPY:M5', symbol: 'USDJPY' })
  assert.equal(atrLine.data().length, 0, 'ATR clears old values during symbol loading')
  assert.match(host.querySelector('[aria-label="ATR values"]').textContent, /Waiting for 7 candles/)
  await render({ bars, fitContentKey: 'EURUSD:H1', symbol: 'EURUSD', precision: 5 })
  close(atrLine.data().at(-1).value, 12)
  await render({ rsi: { ...rsi, enabled: true } })
  assert.equal(chart.panes().length, 3, 'ATR coexists with RSI')
  await render({ atr: { ...atr, enabled: false }, rsi })
  assert.equal(chart.panes().length, 1)
  assert.equal(host.querySelector('[aria-label="ATR values"]'), null)
  assert.equal(nativeCrosshairListeners.size, initialHoverListeners, 'ATR removes its crosshair listener')
  assert.deepEqual(candles.data(), priceSnapshot, 'ATR never changes price candles')
  chart.timeScale().setVisibleLogicalRange(viewport); await paint()
  console.log('✓ ATR real chart: shared pane/dates, live and hover values, period/style/precision, empty scope, coexistence and cleanup')
  let efficiencyRatio = { ...defaultEfficiencyRatioPreferences, enabled: true }
  await render({ efficiencyRatio })
  assert.equal(chart.panes().length, 2, 'ER creates a native shared-time pane')
  assert.equal(creates, 1)
  closeRange(chart.timeScale().getVisibleLogicalRange(), viewport)
  const erLine = chart.panes()[1].getSeries()[0]
  const erLegend = () => host.querySelector('[aria-label="Efficiency Ratio values"]')
  assert.equal(erLine.data().length, 80, 'ER warms up over 20 close-to-close changes')
  efficiencyRatio = { ...efficiencyRatio, length: 2, lineColor: '#123456', lineWidth: 3 }
  const erBars = replaceRecentBars(bars, [100, 105, 102].map((close, i) => ({ ...bars.at(i - 3), close })))
  await render({ bars: erBars, efficiencyRatio, precision: 5 })
  close(erLine.data().at(-1).value, 0.25, 'ER divides net movement by total travel')
  assert.equal(erLine.options().color, '#123456')
  assert.equal(erLine.options().lineWidth, 3)
  assert.equal(erLine.options().priceFormat.precision, 2, 'ER uses ratio precision independent of the symbol')
  assert.deepEqual(erLine.options().autoscaleInfoProvider().priceRange, { minValue: 0, maxValue: 1 })
  const erLiveBars = replaceRecentBars(erBars, [{ ...erBars.at(-1), close: 104 }])
  await render({ bars: erLiveBars })
  close(erLine.data().at(-1).value, 4 / 6, 'ER recalculates the forming candle')
  await render({ bars: erLiveBars.slice(0, -1) })
  assert.equal(erLine.data().at(-1).time, erLiveBars.at(-2).time, 'ER drops future values when the chart rewinds')
  for (const handler of nativeCrosshairListeners) handler({ time: bars[0].time, point: { x: 100, y: 100 } })
  await paint()
  assert.equal(erLegend().textContent, 'ER 2—', 'Hovering before warmup shows no ratio')
  for (const handler of nativeCrosshairListeners) handler({})
  await paint()
  assert.match(erLegend().textContent, /^ER 2\d\.\d{2}$/)
  await render({ bars, atr })
  assert.equal(chart.panes().length, 3, 'ER and ATR can coexist')
  await render({ efficiencyRatio: { ...efficiencyRatio, enabled: false } })
  assert.equal(chart.panes().length, 2, 'Hiding ER leaves ATR in place')
  assert.equal(erLegend(), null)
  await render({ atr: { ...atr, enabled: false } })
  assert.equal(nativeCrosshairListeners.size, initialHoverListeners)
  assert.deepEqual(candles.data(), priceSnapshot)
  chart.timeScale().setVisibleLogicalRange(viewport); await paint()
  const pricePane = chart.panes()[0]
  const existingPriceSeries = pricePane.getSeries()
  const ma = { enabled: true, lines: [
    { id: 0, mode: 'simple', length: 3, color: '#4079e2', lineWidth: 1 },
    { id: 1, mode: 'exponential', length: 2, color: '#cf7831', lineWidth: 2 },
  ] }
  await render({ ma })
  assert.equal(chart.panes().length, 1, 'MA lines share the candle pane')
  const [sma, ema] = pricePane.getSeries().slice(existingPriceSeries.length)
  assert.notEqual(sma.options().color, ema.options().color)
  assert.deepEqual([sma.options().lineWidth, ema.options().lineWidth], [1, 2])
  assert.equal(sma.options().priceScaleId, 'right')
  assert.equal(ema.options().priceScaleId, 'right')
  assert.equal(sma.data()[0].time, bars[2].time)
  assert.equal(ema.data()[0].time, bars[1].time)
  const seed = (bars[0].close + bars[1].close) / 2
  close(ema.data()[0].value, seed, 'EMA starts with the simple average')
  close(ema.data()[1].value, seed + 2 / 3 * (bars[2].close - seed), 'EMA weights the next close')
  closeRange(chart.timeScale().getVisibleLogicalRange(), viewport)
  const coloredEma = { ...ma.lines[1], color: '#9050a0' }
  await render({ ma: { ...ma, lines: [ma.lines[0], coloredEma] } })
  assert.equal(ema.options().color, '#9050a0')
  assert.equal(sma.options().color, ma.lines[0].color, 'Changing one line color leaves the other line alone')
  const emaData = ema.data()
  await render({ ma: { ...ma, lines: [ma.lines[0], { ...coloredEma, lineWidth: 4 }] } })
  assert.deepEqual([sma.options().lineWidth, ema.options().lineWidth], [1, 4], 'Changing EMA thickness leaves SMA thickness alone')
  assert.deepEqual(ema.data(), emaData)
  const previousEma = ema.data().at(-2).value
  let maBars = bars
  for (const closePrice of [105, 97]) {
    maBars = replaceRecentBars(maBars, [{ ...maBars.at(-1), close: closePrice }])
    await render({ bars: maBars })
    close(sma.data().at(-1).value, (bars.at(-3).close + bars.at(-2).close + closePrice) / 3, 'SMA rolls over the latest closes')
    close(ema.data().at(-1).value, previousEma + 2 / 3 * (closePrice - previousEma), 'EMA updates the live candle without applying it twice')
  }
  await render({ bars: maBars.slice(0, -3) })
  assert.equal(ema.data().at(-1).time, bars.at(-4).time, 'MA discards future points when replay rewinds')
  await render({ bars, ma: { ...ma, lines: [{ ...ma.lines[1], length: 1 }] } })
  assert.deepEqual(pricePane.getSeries(), [...existingPriceSeries, ema], 'Removing a line preserves the remaining native series')
  assert.deepEqual(ema.data().map(point => point.value), bars.map(bar => bar.close))
  await render({ ma: { ...ma, enabled: false } })
  assert.deepEqual(pricePane.getSeries(), existingPriceSeries)
  assert.deepEqual(candles.data(), priceSnapshot)
  chart.timeScale().setVisibleLogicalRange(viewport); await paint()
  console.log('✓ MA real chart: independent SMA and EMA lines, live candle updates, replay rewind and removal')

  const fixedMaBase = props
  rsi = { ...rsi, enabled: true }; await render({ rsi })
  assert.equal(creates, 1, 'Enabling RSI keeps the price chart instance')
  assert.equal(chart.panes().length, 2)
  assert.deepEqual(chart.timeScale().getVisibleLogicalRange(), viewport, 'Enabling RSI preserves shared dates and future space')
  assert.deepEqual(candles.data(), priceSnapshot)
  chart.applyOptions({ autoSize: false })
  chart.priceScale('right').setVisibleRange({ from: 90, to: 110 }); await paint()
  const resizePriceRange = chart.priceScale('right').getVisibleRange()
  for (const width of [650, 1100, 900, 650, 900]) {
    chart.resize(width, 480); await paint()
    const resizedWindow = chart.timeScale().getVisibleLogicalRange()
    close(resizedWindow.from, viewport.from, 'Market Watch-sized resizes retain the left viewport date')
    close(resizedWindow.to, viewport.to, 'Market Watch-sized resizes retain the right viewport date')
    assert.deepEqual(chart.priceScale('right').getVisibleRange(), resizePriceRange, 'Resizing preserves the manual price range')
  }
  const switchWindow = chart.timeScale().getVisibleLogicalRange(), eurPriceBounds = chart.priceScale('right').getVisibleRange()
  const eurLastPrice = bars.at(-1).close
  const zoomPairBars = bars.map(bar => ({ ...bar, open: bar.open * 1.5, high: bar.high * 1.5, low: bar.low * 1.5, close: bar.close * 1.5 }))
  await render({ bars: [], symbol: 'USDJPY', fitContentKey: 'USDJPY:H1', precision: 3 })
  await render({ bars: zoomPairBars })
  const inheritedPrice = chart.priceScale('right').getVisibleRange()
  close((inheritedPrice.to - inheritedPrice.from) / zoomPairBars.at(-1).close, (eurPriceBounds.to - eurPriceBounds.from) / eurLastPrice, 'A newly opened pair inherits relative vertical zoom instead of autoscaling')
  assert.deepEqual(chart.timeScale().getVisibleLogicalRange(), switchWindow, 'Pair switches preserve horizontal zoom and dates')
  chart.priceScale('right').setVisibleRange({ from: 140, to: 160 }); await paint()
  await render({ bars: [], symbol: 'EURUSD', fitContentKey: 'EURUSD:H1', precision: 5 }); await render({ bars })
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), eurPriceBounds, 'Returning to a pair restores its bounded manual price range through empty loading states')
  await render({ bars: [], symbol: 'USDJPY', fitContentKey: 'USDJPY:H1', precision: 3 }); await render({ bars: zoomPairBars })
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), { from: 140, to: 160 }, 'Each pair keeps its own zoom and vertical position')
  await render({ bars: [], symbol: 'EURUSD', fitContentKey: 'EURUSD:H1', precision: 5 }); await render({ bars })
  chart.priceScale('right').applyOptions({ autoScale: true }); await paint()
  const [line, average] = chart.panes()[1].getSeries()
  assert.equal(line.data().length, 86); assert.equal(average.data().length, 73)
  assert.equal(line.dataByIndex(13), null); assert.ok('value' in line.dataByIndex(14))
  assert.equal(average.dataByIndex(26), null); assert.ok('value' in average.dataByIndex(27))
  assert.equal(line.options().color, '#7e57c2')
  assert.ok(line.priceToCoordinate(0) > line.priceToCoordinate(100), 'RSI has an independent 0–100 scale')
  const indicatorSnapshot = line.data()
  paintedFills.length = 0
  chart.timeScale().setVisibleLogicalRange({ from: 115, to: 160 }); await paint()
  assert.equal(line.priceToCoordinate(70), null, 'The native RSI API has no coordinate reference after every sample leaves view')
  assert.ok(paintedFills.some(fill => fill.color === rsi.fillColor && fill.alpha === rsi.fillOpacity / 100 && fill.width > 0 && fill.height > 0),
    'RSI background continues painting with all candles and RSI samples offscreen')
  const scaleReference = chart.panes()[1].getSeries()[2]
  assert.equal(scaleReference.options().lineVisible, false, 'The scale reference never paints a future RSI line')
  assert.equal(scaleReference.data()[0].time, chart.panes()[0].getSeries()[1].data().at(-1).time,
    'The RSI scale reference reuses the existing future horizon without extending the shared timeline')
  chart.panes()[1].priceScale('right').setVisibleRange({ from: -20, to: 120 })
  paintedFills.length = 0
  chart.panes()[1].setHeight(150); await paint()
  const futureFill = paintedFills.find(fill => fill.color === rsi.fillColor && fill.alpha === rsi.fillOpacity / 100)
  close(futureFill.y, scaleReference.priceToCoordinate(70), 'Future fill follows RSI scaling and pane resizing')
  close(futureFill.height, scaleReference.priceToCoordinate(30) - scaleReference.priceToCoordinate(70),
    'Future fill remains between the configured RSI bands')
  assert.deepEqual(scaleReference.priceLines().map(band => band.options().price), [70, 50, 30],
    'Guide bands share the persistent coordinate reference')
  assert.deepEqual(line.data(), indicatorSnapshot, 'Empty-space background rendering never adds future RSI samples')
  chart.panes()[1].priceScale('right').applyOptions({ autoScale: true })
  chart.timeScale().setVisibleLogicalRange(viewport); await paint()
  chart.panes()[1].setHeight(130); await paint()
  close(parseFloat(host.querySelector('.chart-price-pane-overlays').style.height), chart.paneSize(0).height,
    'Divider resizing clips every price overlay at the actual price pane boundary')
  const canvasHost = host.querySelector('.market-chart-canvas')
  canvasHost.getBoundingClientRect = () => ({ left: 0, top: 0, right: 900, bottom: 480, width: 900, height: 480 })
  const priceRange = chart.priceScale('right').getVisibleRange()
  const rsiY = chart.paneSize(0).height + chart.paneSize(1).height / 2
  await React.act(async () => {
    canvasHost.dispatchEvent(new dom.PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 100, clientY: chart.paneSize(0).height + 20 }))
    dom.dispatchEvent(new dom.PointerEvent('pointermove', { clientX: 110, clientY: 460 }))
    dom.dispatchEvent(new dom.PointerEvent('pointerup'))
    canvasHost.dispatchEvent(new dom.MouseEvent('dblclick', { bubbles: true, clientX: 100, clientY: rsiY }))
  })
  await paint()
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), priceRange, 'RSI pointer gestures never move/reset the candle price scale')
  assert.deepEqual(chart.timeScale().getVisibleLogicalRange(), viewport, 'RSI double-click never resets the shared date window')
  chart.timeScale().setVisibleLogicalRange({ from: 115, to: 160 }); await paint()
  await React.act(async () => canvasHost.dispatchEvent(new dom.MouseEvent('dblclick',
    { bubbles: true, clientX: 100, clientY: 480 - chart.timeScale().height() / 2 })))
  await paint()
  assert.equal(chart.timeScale().getVisibleLogicalRange().to, bars.length + 7,
    'The real chart resets the time axis to the candles after navigating into the future')
  chart.timeScale().setVisibleLogicalRange(viewport); await paint()
  const paneCanvas = chart.panes()[1].getHTMLElement().querySelector('canvas:last-of-type')
  paneCanvas.getBoundingClientRect = () => ({ left: 0, top: 0 })
  const hoverAt = async time => {
    const x = chart.timeScale().timeToCoordinate(time)
    for (const type of ['mouseenter', 'mousemove']) paneCanvas.dispatchEvent(new dom.MouseEvent(type, { clientX: x, clientY: 60, view: dom }))
    await paint()
  }
  await hoverAt(bars[85].time)
  assert.equal(host.querySelector('.rsi-legend span:nth-child(2)').textContent, line.dataByIndex(85).value.toFixed(2), 'Native RSI hover shows the selected candle value')
  await hoverAt(bars.at(-1).time + 5 * 3600)
  assert.equal(host.querySelector('.rsi-legend span:nth-child(2)').textContent, '—', 'Empty future space never fabricates RSI values')
  const tracesBeforeTick = traces.length
  bars = replaceRecentBars(bars, [{ ...bars.at(-1), close: 105 }]); await render({ bars })
  assert.equal(traces.length, tracesBeforeTick, 'Live ticks never create diagnostic history scans or repeated trace entries')
  assert.equal(line.data().length, 86)
  bars = [ { ...bars[0], time: bars[0].time - 3600 }, ...bars ]; await render({ bars })
  assert.equal(line.data().length, 87, 'Paging reseeds and replaces the indicator history')
  const beforeSwitch = chart.timeScale().getVisibleLogicalRange()
  bars = makeBars(1700000000, 14400)
  await render({ bars, timeframe: 'H4', fitContentKey: 'GBPUSD:H4', symbol: 'GBPUSD' })
  assert.deepEqual(line.data().map(row => row.time), bars.slice(14).map(row => row.time), 'No RSI timestamps from the previous symbol/timeframe survive')
  assert.equal(chart.panes().length, 2); assert.equal(creates, 1)
  assert.ok(beforeSwitch)
  const resized = chart.panes()[1].getHeight()
  rsi = { ...rsi, lineColor: '#ff0000', averageVisible: false, smoothing: 'None', fillVisible: false }
  await render({ rsi })
  assert.equal(line.options().color, '#ff0000'); assert.equal(average.options().lineVisible, false)
  assert.equal(chart.panes()[1].getHeight(), resized, 'Style/input edits preserve the resized pane')
  await render({ bars: [] })
  assert.equal(line.data().length, 0); assert.equal(average.data().length, 0)
  assert.match(host.querySelector('.rsi-legend').textContent, /Waiting for 14 price changes/)
  await render({ rsi: { ...rsi, enabled: false } })
  assert.equal(chart.panes().length, 1); assert.equal(host.querySelector('.rsi-legend'), null)
  assert.equal(host.querySelector('.chart-price-pane-overlays').style.height, '')

  bars = makeBars(1700000000, 14400)
  const futureDrawing = { id: 'future-price', symbol: 'GBPUSD', timeframe: 'H4', tool: 'horizontal-line',
    createdAt: 1, points: [{ time: bars.at(-1).time + 20 * 14400, price: 100 }] }
  await render({ bars, drawings: [futureDrawing], selectedDrawingId: futureDrawing.id })
  chart.timeScale().setVisibleLogicalRange({ from: 65, to: 110 }); await paint()
  const usefulRange = chart.priceScale('right').getVisibleRange()
  paintedText.length = 0
  chart.timeScale().setVisibleLogicalRange({ from: 115, to: 160 }); await paint()
  assert.equal(candles.priceToCoordinate(100), null, 'The installed candle API reproduces its empty-future coordinate limitation')
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), usefulRange, 'Empty future space retains the last useful price range')
  assert.ok(paintedText.some(text => /^\d+\.\d+$/.test(text) && Number(text) > 90 && Number(text) < 110), 'The native Y axis continues painting actual price labels in empty future space')
  const futureHandle = host.querySelector('.drawing-resize-handle')
  assert.ok(futureHandle, 'Saved drawings remain projected and editable with every candle off screen')
  assert.ok(Number.isFinite(Number(futureHandle.getAttribute('cy'))))
  const futurePrice = chart.panes()[0].getSeries()[1]
  close(Number(futureHandle.getAttribute('cy')), futurePrice.priceToCoordinate(100), 'Drawing prices use the same native Y scale as its labels')
  chart.priceScale('right').setVisibleRange({ from: 90, to: 110 }); await paint()
  close(Number(host.querySelector('.drawing-resize-handle').getAttribute('cy')), futurePrice.priceToCoordinate(100), 'Manual price-scale edits still update future-space drawings')
  let createdPoint
  await render({ activeDrawingTool: 'horizontal-line', onCreateDrawing: (_tool, points) => { createdPoint = points[0]; return 'new-future' } })
  await React.act(async () => host.querySelector('.chart-drawing-overlay').dispatchEvent(new dom.PointerEvent('pointerdown', {
    bubbles: true, button: 0, clientX: 100, clientY: futurePrice.priceToCoordinate(102), pointerId: 1,
  })))
  assert.ok(createdPoint.time > bars.at(-1).time, 'A drawing can be created at an actual future timestamp')
  close(createdPoint.price, 102, 'Empty-space drawing input retains the native price-coordinate round trip')
  await render({ activeDrawingTool: null })
  const panWindow = chart.timeScale().getVisibleLogicalRange(), candlesBeforeFocus = candles.data()
  await render({ refocusRequest: 1 })
  const focusedWindow = chart.timeScale().getVisibleLogicalRange()
  close(focusedWindow.to - focusedWindow.from, panWindow.to - panWindow.from, 'Refocus retains horizontal zoom')
  close(focusedWindow.to, bars.length - 1 + 8, 'Refocus returns to the last actual candle with a small right margin')
  assert.equal(chart.priceScale('right').options().autoScale, true, 'Refocus restores automatic price scaling')
  assert.deepEqual(candles.data(), candlesBeforeFocus, 'Refocus never adds or replaces candles')
  assert.equal(creates, 1, 'Refocus keeps the chart and saved drawing lifecycle')
  assert.equal(futureDrawing.points[0].price, 100)
  chart.timeScale().setVisibleLogicalRange({ from: 115, to: 160 }); await paint()
  const yenBars = bars.map(bar => ({ ...bar, open: bar.open * 1.5, high: bar.high * 1.5, low: bar.low * 1.5, close: bar.close * 1.5 }))
  await render({ bars: yenBars, fitContentKey: 'USDJPY:H4', symbol: 'USDJPY', precision: 3, drawings: [], selectedDrawingId: null })
  const yenRange = chart.priceScale('right').getVisibleRange()
  assert.ok(yenRange.from >= 140 && yenRange.to <= 160, 'A symbol loaded directly in empty future space seeds its own price units')
  assert.equal(chart.panes()[0].getSeries()[1].options().priceFormat.precision, 3, 'The future price axis uses the selected symbol precision')
  paintedFills.length = 0
  await render({ rsi: { ...defaultRsiPreferences, enabled: true } })
  assert.ok(paintedFills.some(fill => fill.color === defaultRsiPreferences.fillColor && fill.alpha === 0.1 && fill.height > 0),
    'Enabling RSI directly in empty future space also paints its background')
  paintedFills.length = 0
  await render({ rsi: { ...defaultRsiPreferences, enabled: true, fillVisible: false } })
  assert.ok(!paintedFills.some(fill => fill.color === defaultRsiPreferences.fillColor && fill.alpha === 0.1),
    'The background visibility preference still works in empty future space')

  await render({ bars: [], fitContentKey: 'EURUSD:H4', symbol: 'EURUSD', refocusRequest: 2 })
  await render({ bars: bars.map(bar => ({ ...bar, time: bar.time + 40 * 86400 })) })
  close(chart.timeScale().getVisibleLogicalRange().to, bars.length - 1 + 8,
    'A refocus requested during a symbol switch waits for its own candles before returning to live')
  assert.equal(chart.priceScale('right').options().autoScale, true)

  let saved = null, closed = 0
  const trigger = document.createElement('button'); document.body.append(trigger); trigger.focus()
  const onClose = () => { closed++ }
  const openDialog = async () => React.act(async () => dialogRoot.render(React.createElement(RsiSettingsDialog, { preferences: { ...defaultRsiPreferences, enabled: true }, onSave: next => { saved = next }, onClose })))
  await openDialog()
  const select = dialogHost.querySelector('select')
  await React.act(async () => { select.value = 'HLC3'; select.dispatchEvent(new dom.Event('change', { bubbles: true })) })
  await React.act(async () => dialogHost.querySelector('form').dispatchEvent(new dom.Event('submit', { bubbles: true, cancelable: true })))
  assert.equal(saved.source, 'HLC3'); assert.equal(saved.enabled, true); assert.equal(closed, 1)
  await React.act(async () => dialogRoot.render(null)); assert.equal(document.activeElement, trigger)
  saved = null; await openDialog()
  await React.act(async () => reactProps(dialogHost.querySelector('[aria-label="RSI length"]')).onChange({ target: { value: '0' } }))
  await React.act(async () => dialogHost.querySelector('form').dispatchEvent(new dom.Event('submit', { bubbles: true, cancelable: true })))
  assert.equal(saved, null); assert.match(dialogHost.querySelector('[role="alert"]').textContent, /Lengths/)
  await React.act(async () => [...dialogHost.querySelectorAll('button')].find(button => button.textContent === 'Reset defaults').click())
  assert.equal(dialogHost.querySelector('[aria-label="RSI length"]').value, '14')
  await React.act(async () => [...dialogHost.querySelectorAll('button')].find(button => button.textContent === 'Cancel').click())
  assert.equal(saved, null, 'Cancel never commits the draft')
  await React.act(async () => dialogRoot.render(null))

  await React.act(async () => root.render(null)); await paint()
  props = { ...props, bars, rsi: { ...defaultRsiPreferences, enabled: true } }
  await React.act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(MarketCandlestickChart, props))))
  await paint()
  assert.equal(chart.panes().length, 2); assert.equal(host.querySelectorAll('.rsi-legend').length, 1, 'StrictMode retains one live RSI pane')
  await React.act(async () => root.render(null)); await paint()
  const viewportBars = Array.from({ length: 2000 }, (_, i) => ({ ...bars[0], time: 1700000000 + i * 3600 }))
  props = { ...props, bars: viewportBars, timeframe: 'H1', fitContentKey: 'EURUSD:H1', symbol: 'EURUSD',
    rsi: { ...defaultRsiPreferences, enabled: true }, drawings: [], selectedDrawingId: null, refocusRequest: 0 }
  await React.act(async () => root.render(React.createElement(MarketCandlestickChart, props)))
  // Quotes/clock/parent updates can arrive before the native chart paints its
  // queued range. A synchronous canvas fixture cannot reproduce this race.
  props = { ...props, precision: 4 }
  await React.act(async () => root.render(React.createElement(MarketCandlestickChart, props)))
  await paint()
  let actualWindow = chart.timeScale().getVisibleLogicalRange()
  assert.ok(actualWindow.from < 1999 && actualWindow.to >= 1999, `Fresh load must contain actual candles after deferred native updates: ${JSON.stringify(actualWindow)}`)
  assert.ok(actualWindow.to - actualWindow.from < 150, 'Fresh load preserves useful candle spacing')
  const { captureDateWindow, projectDateWindow } = await server.ssrLoadModule('./src/market-data/candlestick-chart/chart-viewport.ts')
  const { drawingCoordinates } = await server.ssrLoadModule('./src/market-data/chart-drawings/drawing-coordinates.ts')
  const pairWindow = captureDateWindow(actualWindow, viewportBars, 3600)
  const pairBars = viewportBars.slice(-1500)
  props = { ...props, bars: [], symbol: 'USDJPY', fitContentKey: 'USDJPY:H1' }
  await React.act(async () => root.render(React.createElement(MarketCandlestickChart, props)))
  props = { ...props, bars: pairBars }
  await React.act(async () => root.render(React.createElement(MarketCandlestickChart, props)))
  props = { ...props, precision: 3 }
  await React.act(async () => root.render(React.createElement(MarketCandlestickChart, props)))
  await paint()
  actualWindow = chart.timeScale().getVisibleLogicalRange()
  assert.ok(actualWindow.from < pairBars.length - 1 && actualWindow.to >= pairBars.length - 1, 'A pair switch keeps actual candles visible through deferred updates')
  const pairDates = captureDateWindow(actualWindow, pairBars, 3600)
  close(pairDates.from, pairWindow.from, 'Pair switches preserve the selected start time')
  close(pairDates.to, pairWindow.to, 'Pair switches preserve the selected end time')
  const framesToTest = [['M1', 60], ['M5', 300], ['M15', 900], ['M30', 1800], ['H1', 3600], ['H4', 14400], ['D1', 86400]]
  const endTime = viewportBars.at(-1).time
  const frameBars = step => viewportBars.map((bar, index) => ({ ...bar, time: endTime - (1999 - index) * step }))
  const changeFrame = async (frame, nextBars, settle = true) => {
    props = { ...props, bars: [], symbol: 'EURX', timeframe: frame, fitContentKey: `EURX:${frame}` }
    await React.act(async () => root.render(React.createElement(MarketCandlestickChart, props)))
    props = { ...props, bars: nextBars }
    await React.act(async () => root.render(React.createElement(MarketCandlestickChart, props)))
    props = { ...props, precision: props.precision === 3 ? 4 : 3 }
    await React.act(async () => root.render(React.createElement(MarketCandlestickChart, props)))
    if (settle) await paint()
  }
  // Revisiting a timeframe must use the view just left, rather than resurrecting
  // that timeframe's older zoom. Exercise empty loading states and both directions.
  await changeFrame('H1', frameBars(3600))
  chart.priceScale('right').setVisibleRange({ from: 85, to: 115 }); await paint()
  for (const [frame, step] of [...framesToTest, ...framesToTest.slice().reverse()]) {
    await changeFrame(frame, frameBars(step))
    assert.deepEqual(chart.priceScale('right').getVisibleRange(), { from: 85, to: 115 }, `${frame}: timeframe changes preserve exact vertical bounds`)
  }
  chart.priceScale('right').setVisibleRange({ from: 70, to: 95 }); await paint()
  await changeFrame('H4', frameBars(14400)); await changeFrame('M1', frameBars(60))
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), { from: 70, to: 95 }, 'An old timeframe cannot restore a superseded vertical view')
  chart.priceScale('right').setAutoScale(true); await paint()
  const automaticFrameBounds = chart.priceScale('right').getVisibleRange()
  await changeFrame('D1', frameBars(86400))
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), automaticFrameBounds, 'Switching timeframe also binds a previously automatic price view')
  const scaledPairBars = frameBars(14400).map(bar => ({ ...bar, open: bar.open / 100, high: bar.high / 100, low: bar.low / 100, close: bar.close / 100 }))
  const pairViewDates = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), props.bars, 86400)
  await render({ bars: [], symbol: 'AUDCAD', timeframe: 'H4', fitContentKey: 'AUDCAD:H4' }); await render({ bars: scaledPairBars })
  const scaledPairBounds = chart.priceScale('right').getVisibleRange()
  close(scaledPairBounds.from, automaticFrameBounds.from / 100, 'A new pair preserves proportional vertical position in its own price units')
  close(scaledPairBounds.to, automaticFrameBounds.to / 100, 'A new pair preserves proportional vertical zoom in its own price units')
  const scaledPairDates = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), scaledPairBars, 14400)
  close(scaledPairDates.from, pairViewDates.from, 'Changing pair and timeframe together preserves the left date')
  close(scaledPairDates.to, pairViewDates.to, 'Changing pair and timeframe together preserves the right date')
  await changeFrame('H1', frameBars(3600))
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), automaticFrameBounds, 'Returning to an instrument restores its view across a different timeframe')
  chart.priceScale('right').setVisibleRange({ from: 80, to: 92 }); await paint()
  await changeFrame('M5', frameBars(300))
  const scaledDailyPairBars = frameBars(86400).map(bar => ({ ...bar, open: bar.open / 100, high: bar.high / 100, low: bar.low / 100, close: bar.close / 100 }))
  await render({ bars: [], symbol: 'AUDCAD', timeframe: 'D1', fitContentKey: 'AUDCAD:D1' }); await render({ bars: scaledDailyPairBars })
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), scaledPairBounds, 'Revisiting another pair on a new timeframe retains its own bound price view')
  await changeFrame('H1', frameBars(3600))
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), { from: 80, to: 92 }, 'A changed view survives both pair and timeframe round trips')
  // Test both directions with date spans that the native chart can display at
  // either timeframe, including historical pans and deliberate future space.
  for (let i = 0; i < framesToTest.length - 1; i++) {
    const [lower, lowStep] = framesToTest[i], [higher, highStep] = framesToTest[i + 1]
    const lowBars = frameBars(lowStep), highBars = frameBars(highStep)
    for (const future of [false, true]) {
      await changeFrame(lower, lowBars)
      const dates = future ? { from: endTime + 8 * highStep, to: endTime + 16 * highStep }
        : { from: endTime - 16 * highStep, to: endTime - 8 * highStep }
      await React.act(async () => {
        host.querySelector('.market-chart-canvas').dispatchEvent(new dom.Event('wheel', { bubbles: true }))
        chart.timeScale().setVisibleLogicalRange(projectDateWindow(dates, lowBars, lowStep))
      })
      await paint()
      const verticalBounds = chart.priceScale('right').getVisibleRange()
      await changeFrame(higher, highBars)
      let visibleDates = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), highBars, highStep)
      close(visibleDates.from, dates.from, `${lower}→${higher}, future=${future}: retain start time`)
      close(visibleDates.to, dates.to, `${lower}→${higher}, future=${future}: retain end time`)
      assert.deepEqual(chart.priceScale('right').getVisibleRange(), verticalBounds, `${lower}→${higher}: retain vertical bounds`)
      await changeFrame(lower, lowBars)
      visibleDates = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), lowBars, lowStep)
      close(visibleDates.from, dates.from, `${higher}→${lower}, future=${future}: retain start time on return`)
      close(visibleDates.to, dates.to, `${higher}→${lower}, future=${future}: retain end time on return`)
      assert.deepEqual(chart.priceScale('right').getVisibleRange(), verticalBounds, `${higher}→${lower}: retain vertical bounds on return`)
    }
  }
  // A single narrow M1 view must survive the entire chain, including native
  // zoom limits on H4/D1. Do not reset the window between timeframe changes.
  for (const [rsiEnabled, volumeEnabled] of [[false, false], [true, false], [false, true], [true, true]]) {
    await React.act(async () => root.render(null)); await paint()
    props = { ...props, bars: frameBars(60), timeframe: 'M1', fitContentKey: 'EURX:M1',
      rsi: { ...defaultRsiPreferences, enabled: rsiEnabled }, volume: { ...defaultVolumePreferences, enabled: volumeEnabled } }
    await render()
    const dates = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), props.bars, 60)
    const assertDates = (step, label) => {
      const actual = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), props.bars, step)
      close(actual.from, dates.from, `${label}: left edge`)
      close(actual.to, Math.max(dates.to, dates.from + 2 * step), `${label}: right edge (native minimum zoom)`)
      const nativeCoordinates = drawingCoordinates(chart, chart.panes()[0].getSeries()[0], props.bars, props.timeframe)
      assert.ok(Math.abs(nativeCoordinates.timeToX(dates.from) + 1) < 1e-3, `${label}: the saved date stays at the plot's left border`)
    }
    for (const [frame, step] of [...framesToTest.slice(1), ...framesToTest.slice(0, -1).reverse()]) {
      await changeFrame(frame, frameBars(step), false)
      await paint(() => assertDates(step, `M1 round trip ${frame}, RSI=${rsiEnabled}, Volume=${volumeEnabled}, every frame`))
    }
    // Multiple scopes arrive before the chart can commit a native frame.
    for (const [frame, step] of framesToTest.slice(1)) await changeFrame(frame, frameBars(step), false)
    await paint(() => assertDates(86400, `Rapid M1→D1, RSI=${rsiEnabled}, Volume=${volumeEnabled}, every frame`))
    await changeFrame('M1', frameBars(60), false)
    await paint(() => assertDates(60, `Rapid return to M1, RSI=${rsiEnabled}, Volume=${volumeEnabled}, every frame`))
    await changeFrame('D1', frameBars(86400))
    await React.act(async () => {
      host.querySelector('.market-chart-canvas').dispatchEvent(new dom.Event('wheel', { bubbles: true }))
      chart.timeScale().setVisibleLogicalRange({ from: 1995, to: 2005 })
    })
    await paint()
    const manualDates = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), props.bars, 86400)
    await changeFrame('M1', frameBars(60))
    const afterManual = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), props.bars, 60)
    close(afterManual.from, manualDates.from, 'A new user pan replaces the saved left date')
    close(afterManual.to, manualDates.to, 'A new user zoom replaces the saved right date')
    // The opposite extreme must also survive: a broad D1 viewport reprojected
    // to M1 exceeds the default minimum pixel spacing. Keep the same dates even
    // while earlier history is unavailable, and recover them on return to D1.
    await React.act(async () => root.render(null)); await paint()
    props = { ...props, bars: frameBars(86400), timeframe: 'D1', fitContentKey: 'EURX:D1' }
    await render()
    const broadDates = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), props.bars, 86400)
    for (const [frame, step] of [...framesToTest.slice(0, -1).reverse(), ...framesToTest.slice(1)]) {
      await changeFrame(frame, frameBars(step), false)
      await paint(() => {
        const actual = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), props.bars, step)
        close(actual.from, broadDates.from, `D1 round trip ${frame}: left edge`)
        close(actual.to, broadDates.to, `D1 round trip ${frame}: right edge`)
      })
    }
  }
  // Manual navigation pins both dates even when a higher-timeframe view still
  // contains the newest candle. New data must not silently resume following.
  await React.act(async () => root.render(null)); await paint()
  props = { ...props, bars: frameBars(60), timeframe: 'M1', fitContentKey: 'EURX:M1' }
  await render()
  const liveDates = { from: endTime - 26 * 3600, to: endTime + 480 }
  await React.act(async () => {
    host.querySelector('.market-chart-canvas').dispatchEvent(new dom.Event('wheel', { bubbles: true }))
    // Admit this dense manual fixture with either one or two visible axes,
    // just as production restoration lowers the native spacing floor.
    chart.applyOptions({ timeScale: { minBarSpacing: 0.1 } })
    chart.timeScale().setVisibleLogicalRange(projectDateWindow(liveDates, props.bars, 60))
  })
  await paint()
  close(captureDateWindow(chart.timeScale().getVisibleLogicalRange(), props.bars, 60).from, liveDates.from, 'Live-follow fixture starts at its requested date with the separate axis')
  await changeFrame('D1', frameBars(86400))
  const currentDay = props.bars.at(-1)
  await render({ bars: replaceRecentBars(props.bars, [...props.bars.slice(-2), { ...currentDay, time: currentDay.time + 86400 }]) })
  await changeFrame('M1', frameBars(60).map(bar => ({ ...bar, time: bar.time + 86400 })))
  const followedDates = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), props.bars, 60)
  close(followedDates.from, liveDates.from, 'A new candle cannot move the saved left date after manual navigation')
  close(followedDates.to, liveDates.to, 'A new candle cannot move the saved right date after manual navigation')
  await render({ refocusRequest: (props.refocusRequest ?? 0) + 1 })
  const beforeAppend = chart.timeScale().getVisibleLogicalRange(), lastFocused = props.bars.at(-1)
  await render({ bars: replaceRecentBars(props.bars, [...props.bars.slice(-2), { ...lastFocused, time: lastFocused.time + 60 }]) })
  close(chart.timeScale().getVisibleLogicalRange().from, beforeAppend.from + 1, 'Refocus explicitly resumes live following')
  close(chart.timeScale().getVisibleLogicalRange().to, beforeAppend.to + 1, 'Resumed live following keeps the chosen zoom')
  const beforeSpacing = chart.timeScale().getVisibleLogicalRange()
  const requestedSpacing = 11
  const spacingDates = captureDateWindow({ from: beforeSpacing.to - chart.timeScale().width() / requestedSpacing + 1, to: beforeSpacing.to }, props.bars, 60)
  props = { ...props, appearance: { ...props.appearance, barSpacing: requestedSpacing } }
  await React.act(async () => root.render(React.createElement(MarketCandlestickChart, props)))
  await changeFrame('M15', frameBars(900).map(bar => ({ ...bar, time: bar.time + 86400 })))
  const afterSpacing = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), props.bars, 900)
  close(afterSpacing.from, spacingDates.from, 'Explicit spacing replaces the saved left date before native paint')
  close(afterSpacing.to, spacingDates.to, 'Explicit spacing replaces the saved zoom before native paint')

  await React.act(async () => root.render(null)); await paint()
  const decemberLast = Date.UTC(2026, 11, 24) / 1000
  const decemberBars = Array.from({ length: 160 }, (_, i) => ({ ...viewportBars[0], time: decemberLast - (159 - i) * 86400 }))
  await render({ bars: decemberBars, timeframe: 'D1', fitContentKey: 'EURUSD:D1', symbol: 'EURUSD', appearance: defaultChartAppearance })
  const axisYear = () => host.querySelector('.chart-axis-year').textContent
  const currentDates = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), decemberBars, 86400)
  assert.ok(currentDates.to >= Date.UTC(2027, 0, 1) / 1000, 'The default right margin crosses the new year')
  assert.equal(axisYear(), '2026', 'Blank January margin does not change the year of the visible candles')
  const futureAxis = chart.panes()[0].getSeries()[1]
  const anchorTime = futureAxis.data().at(-1).time
  const anchorIndex = chart.timeScale().timeToIndex(anchorTime)
  await React.act(async () => {
    host.querySelector('.market-chart-canvas').dispatchEvent(new dom.Event('wheel', { bubbles: true }))
    chart.timeScale().setVisibleLogicalRange({ from: anchorIndex - 20, to: anchorIndex })
  })
  await paint()
  assert.equal(axisYear(), '2027', 'An explicit pan into the future still shows its year')
  const futureView = chart.timeScale().getVisibleLogicalRange()
  // The native series read omits whitespace. Recreate those slots as the
  // publisher of the timeline does when it moves the invisible anchor.
  const futureSlots = Array.from({ length: (anchorTime - decemberLast) / 86400 }, (_, i) => ({ time: decemberLast + (i + 1) * 86400 }))
  futureAxis.setData([...futureSlots, { time: anchorTime + 86400, value: 0 }])
  await paint()
  closeRange(chart.timeScale().getVisibleLogicalRange(), futureView, 'Moving the invisible future anchor does not move the viewport')

  props = { ...props, appearance: defaultChartAppearance }
  for (const enabled of [false, true]) for (const strict of [false, true]) {
    await React.act(async () => root.render(null)); await paint()
    props = { ...props, bars: [], timeframe: 'H1', fitContentKey: 'EURUSD:H1', symbol: 'EURUSD', rsi: { ...defaultRsiPreferences, enabled } }
    const element = () => strict ? React.createElement(React.StrictMode, null, React.createElement(MarketCandlestickChart, props)) : React.createElement(MarketCandlestickChart, props)
    await React.act(async () => root.render(element()))
    props = { ...props, bars: viewportBars }
    await React.act(async () => root.render(element()))
    props = { ...props, timeDisplay: { ...props.timeDisplay }, precision: 5 }
    await React.act(async () => root.render(element()))
    await paint()
    actualWindow = chart.timeScale().getVisibleLogicalRange()
    assert.ok(actualWindow.from < 1999 && actualWindow.to >= 1999, `Refresh RSI=${enabled}, StrictMode=${strict}: actual candles are visible`)
    assert.ok(actualWindow.to - actualWindow.from < 150, 'Refresh keeps configured candle spacing')
    const nativeCandles = chart.panes()[0].getSeries()[0]
    assert.equal(nativeCandles.data().length, viewportBars.length)
    const candleY = nativeCandles.priceToCoordinate(viewportBars.at(-1).close)
    assert.ok(candleY !== null && candleY >= 0 && candleY <= chart.paneSize(0).height, 'The latest actual candle also has a visible native price coordinate')
  }
  const { VolumeSettingsDialog } = await server.ssrLoadModule('./src/market-data/indicators/volume/VolumeSettingsDialog.tsx')
  await React.act(async () => root.render(null)); await paint()
  bars = viewportBars.map((bar, i) => ({ ...bar, tickVolume: 100 + i % 24, high: 105 + i / 1000 }))
  let volume = { ...defaultVolumePreferences, enabled: true }
  props = { ...props, bars, volume, rsi: { ...defaultRsiPreferences, enabled: true }, activeDrawingTool: null,
    timeframe: 'H1', fitContentKey: 'EURUSD:H1',
    onChangeVolumeAxis: axisTarget => { volume = { ...volume, axisTarget }; props = { ...props, volume } },
    onToggleVolumeLayer: layer => { volume = { ...volume, [layer]: !volume[layer] }; props = { ...props, volume } } }
  await render()
  assert.equal(chart.panes().length, 3)
  const volumePane = chart.panes()[1], volumeSeries = volumePane.getSeries()[0]
  assert.equal(volumeSeries.seriesType(), 'Histogram', 'Volume is always above RSI')
  assert.equal(chart.panes()[2].getSeries()[0].seriesType(), 'Line')
  assert.equal(volumeSeries.data().length, bars.length)
  assert.equal(volumeSeries.data().at(-1).value, bars.at(-1).tickVolume)
  const relativeLine = volumePane.getSeries()[2]
  const volumeAverage = volumePane.getSeries()[1]
  const layerToggle = async label => { await React.act(async () => host.querySelector(`[aria-label="Show ${label}"]`).click()); await render({ volume }) }
  assert.deepEqual([...host.querySelectorAll('.volume-controls button')].map(button => button.textContent), ['Axis: Volume','Bars','Relative','Average'])
  for (const label of ['Select A','Select B','Clear','Load older']) assert.ok(!host.querySelector('.volume-controls').textContent.includes(label))
  const layerPriceSeries = chart.panes()[0].getSeries()[0]
  const layerWindow = chart.timeScale().getVisibleLogicalRange(), layerCandles = layerPriceSeries.data(), layerMainHeight = chart.panes()[0].getHeight()
  await layerToggle('volume bars')
  assert.equal(volumeSeries.options().visible, false)
  assert.equal(relativeLine.options().visible, true)
  assert.equal(relativeLine.options().priceScaleId, 'right', 'A lone Relative line gets the usable right axis')
  await layerToggle('average line')
  assert.equal(volumeAverage.options().visible, true)
  assert.ok(volumeAverage.data().some(point => point.value > 0), 'The average can be shown without bars')
  await layerToggle('relative line')
  assert.equal(relativeLine.options().visible, false)
  assert.equal(volumeAverage.options().visible, true, 'Hiding Relative leaves the average independent')
  await layerToggle('average line')
  assert.ok([volumeSeries, relativeLine, volumeAverage].every(series => !series.options().visible))
  assert.equal(chart.panes().length, 3, 'Hiding all layers preserves the Volume pane and its controls')
  chart.panes()[0].setHeight(180); await paint()
  assert.ok(host.querySelector('.volume-legend').style.top, 'The pane legend still follows layout with every series hidden')
  assert.notEqual(chart.panes()[0].getHeight(), layerMainHeight)
  chart.panes()[0].setHeight(layerMainHeight); await paint()
  for (const label of ['volume bars', 'relative line']) await layerToggle(label)
  assert.deepEqual(layerPriceSeries.data(), layerCandles)
  close(chart.timeScale().getVisibleLogicalRange().from, layerWindow.from, 'Layer controls preserve the left date')
  close(chart.timeScale().getVisibleLogicalRange().to, layerWindow.to, 'Layer controls preserve the right date')
  assert.equal(chart.options().hoveredSeriesOnTop, false, 'Hover cannot promote the histogram above the Relative line')
  assert.ok(relativeLine.seriesOrder() > volumeSeries.seriesOrder())
  captureVolumeLayers = true
  await React.act(async () => host.querySelector('.market-chart-canvas').dispatchEvent(new dom.WheelEvent('wheel', { bubbles: true })))
  chart.timeScale().setVisibleLogicalRange({ from: 1450, to: 1550 }); await paint()
  const lastBar = volumeLayers.findLastIndex(layer => layer.kind === 'bar' && [volume.upColor, volume.downColor].includes(layer.color))
  const lastLine = volumeLayers.findLastIndex(layer => layer.kind === 'line' && layer.color === volume.relativeLineColor)
  assert.ok(lastBar >= 0 && lastLine > lastBar, 'Native canvas paints the Relative line after the volume bars')
  captureVolumeLayers = false
  assert.equal(relativeLine.options().lineType, library.LineType.Simple, 'Relative values use straight segments, with no curved smoothing')
  assert.equal(relativeLine.options().priceScaleId, 'volume-relative')
  assert.equal(relativeLine.options().lastValueVisible, true)
  assert.equal(relativeLine.options().priceFormat.formatter(1.5), '1.50×')
  assert.equal(volumeSeries.options().priceFormat.type, 'volume', 'Raw ticks keep their own right-hand scale')
  assert.equal(chart.options().leftPriceScale.visible, false, 'The Relative line never opens a left-axis gutter')
  const priceOverlays = host.querySelector('.chart-price-pane-overlays')
  assert.equal(priceOverlays.style.left, '0px', 'Price overlays retain the full plot width')
  assert.equal(priceOverlays.dataset.constrained, 'true', 'Indicators place event overlays inside the main price pane')
  assert.ok(!host.querySelector('.volume-legend').textContent.includes('Volume · Ticks'))
  assert.equal(host.querySelectorAll('.volume-readout > span').length, 7, 'Three stable fields have leading, middle and trailing pipe separators')
  const axisWindow = chart.timeScale().getVisibleLogicalRange(), priceBeforeAxis = chart.priceScale('right').getVisibleRange()
  const relativeY = relativeLine.priceToCoordinate(1)
  volumePane.priceScale('right').setVisibleRange({ from: 0, to: 400 }); await paint()
  close(relativeLine.priceToCoordinate(1), relativeY, 'Resizing raw ticks leaves the relative scale independent')
  assert.equal(volumePane.priceScale('right').options().autoScale, false)
  await render({ volume: { ...volume, upColor: '#123456' } })
  assert.equal(volumePane.priceScale('right').options().autoScale, false, 'Style edits preserve a manually resized axis')
  const axisButton = () => host.querySelector('[aria-label="Right axis target"]')
  await React.act(async () => axisButton().click()); await render({ volume })
  assert.equal(volume.axisTarget, 'relative')
  assert.equal(relativeLine.options().priceScaleId, 'right')
  assert.equal(volumeSeries.options().priceScaleId, 'volume-ticks')
  assert.equal(volumePane.getSeries()[1].options().priceScaleId, 'volume-ticks', 'The optional average stays with raw ticks')
  const tickY = volumeSeries.priceToCoordinate(100)
  volumePane.priceScale('right').setVisibleRange({ from: 0, to: 4 }); await paint()
  close(volumeSeries.priceToCoordinate(100), tickY, 'Resizing the Relative line leaves raw tick scaling independent')
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), priceBeforeAxis, 'Volume-axis resizing never changes the main price scale')
  assert.deepEqual(chart.timeScale().getVisibleLogicalRange(), axisWindow, 'Switching/resizing the axis preserves shared dates')
  await React.act(async () => axisButton().click()); await render({ volume })
  assert.equal(volumeSeries.options().priceScaleId, 'right')
  assert.equal(relativeLine.options().priceScaleId, 'volume-relative')
  assert.ok(relativeLine.priceLines().some(line => line.options().price === 1 && line.options().lineVisible), 'Relative line shows its own 1× reference')
  const { createVolumeCalculator } = await server.ssrLoadModule('./src/market-data/indicators/volume/volume-calculation.ts')
  const checkDirectRatios = inputBars => {
    const rows = createVolumeCalculator().sync(inputBars, volume, { brokerId: null, brokerOffsetSeconds: 0 }, 3600).rows
    assert.deepEqual(relativeLine.data().map(row => ({ time: row.time, value: row.value })),
      rows.filter(row => row.relative !== undefined).map(row => ({ time: row.time, value: row.relative })), 'Every line sample is the exact per-candle Relative value')
    return rows
  }
  checkDirectRatios(bars)
  const spikyBars = bars.map((bar, i) => i === 1500 ? { ...bar, tickVolume: 10000 } : i === 1501 ? { ...bar, tickVolume: 1 } : bar)
  await render({ bars: spikyBars })
  checkDirectRatios(spikyBars)
  assert.ok(relativeLine.dataByIndex(1500).value > 80, 'An isolated activity spike remains intact')
  assert.ok(relativeLine.dataByIndex(1501).value < 0.02, 'The very next dip remains intact without moving-average lag')
  const spikeSnapshot = relativeLine.data()
  await render({ volume: { ...volume, averageVisible: true, averageLength: 100 } })
  assert.deepEqual(relativeLine.data(), spikeSnapshot, 'Legacy raw average settings cannot smooth the Relative line')
  await render({ bars, volume })
  assert.equal(relativeLine.dataByIndex(0), null, 'Unavailable baselines are not fabricated as zeros')
  assert.ok(relativeLine.data().every(point => point.time <= bars.at(-1).time), 'Relative line never projects values into future space')
  const beforeLineToggle = chart.timeScale().getVisibleLogicalRange()
  await render({ volume: { ...volume, relativeLineVisible: false, barsVisible: false } })
  assert.equal(volumeSeries.options().visible, false)
  assert.equal(host.querySelectorAll('.volume-controls button').length, 4, 'Controls remain available when all three layers are hidden')
  assert.equal(relativeLine.options().visible, false)
  assert.equal(relativeLine.data().length, 0, 'A hidden Relative line contributes no values to scaling')
  assert.equal(chart.options().leftPriceScale.visible, false)
  await render({ volume })
  assert.equal(volumeSeries.options().visible, true)
  assert.equal(relativeLine.options().visible, true)
  checkDirectRatios(bars)
  close(chart.timeScale().getVisibleLogicalRange().from, beforeLineToggle.from, 'Line/controls toggles keep the left viewport date')
  close(chart.timeScale().getVisibleLogicalRange().to, beforeLineToggle.to, 'Line/controls toggles keep the right viewport date')
  const volumeWindow = chart.timeScale().getVisibleLogicalRange()
  const volumeOnly = replaceRecentBars(bars, [{ ...bars.at(-1), tickVolume: 999 }])
  await render({ bars: volumeOnly })
  assert.equal(volumeSeries.data().at(-1).value, 999, 'Volume-only replies reach the histogram even when OHLC is unchanged')
  checkDirectRatios(volumeOnly)
  volume = { ...volume, mode: 'relative' }
  await render({ volume })
  assert.equal(volumeSeries.options().priceFormat.formatter(1.5), '1.50×')
  assert.equal(relativeLine.options().priceScaleId, 'right', 'Relative histogram and line share the same ratio scale')
  assert.ok(relativeLine.seriesOrder() > volumeSeries.seriesOrder(), 'Mode changes preserve the line above the bars')
  assert.equal(chart.options().hoveredSeriesOnTop, false)
  assert.equal(chart.options().leftPriceScale.visible, false, 'Relative mode does not leave an unused second axis')
  assert.ok(volumeSeries.data().some(row => row.value > 0), 'Relative mode has prior-day baselines')
  assert.equal(volumeSeries.dataByIndex(0), null, 'Insufficient baseline history stays blank')
  await render({ rsi: { ...defaultRsiPreferences, enabled: false } })
  assert.equal(chart.panes().length, 2)
  assert.equal(chart.panes()[1].getSeries()[0].seriesType(), 'Histogram')
  await render({ rsi: { ...defaultRsiPreferences, enabled: true } })
  await render({ volume: { ...volume, enabled: false } })
  assert.equal(chart.panes().length, 2)
  assert.equal(chart.panes()[1].getSeries()[0].seriesType(), 'Line', 'Removing Volume preserves RSI')
  assert.equal(chart.options().leftPriceScale.visible, false, 'Removing Volume restores the chart’s original left-axis visibility')
  assert.equal(chart.options().hoveredSeriesOnTop, true, 'Removing Volume restores the previous hover-order preference')
  close(chart.timeScale().getVisibleLogicalRange().to, volumeWindow.to, 'Pane toggles preserve the right viewport edge')
  await render({ volume, fitContentKey: 'GBPUSD:H1' })
  assert.equal(host.querySelectorAll('.volume-legend').length, 1)
  assert.ok(chart.panes()[1].getSeries()[0].data().length > 0, 'A scope change fully restores data even if the input array is reused')
  saved = null
  await React.act(async () => dialogRoot.render(React.createElement(VolumeSettingsDialog, { preferences: volume, onSave: next => { saved = next }, onClose })))
  await React.act(async () => { const control = dialogHost.querySelector('select'); control.value = 'raw'; control.dispatchEvent(new dom.Event('change', { bubbles: true })) })
  const volumeTab = name => [...dialogHost.querySelectorAll('[role="tab"]')].find(tab => tab.textContent === name)
  assert.equal(volumeTab('Inputs').getAttribute('aria-selected'), 'true')
  assert.equal(dialogHost.querySelectorAll('input[type="color"]').length, 0, 'Inputs contains data settings only')
  await React.act(async () => volumeTab('Inputs').dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
  assert.equal(volumeTab('Style').getAttribute('aria-selected'), 'true')
  assert.equal(document.activeElement, volumeTab('Style'))
  assert.equal(dialogHost.querySelector('[role="tabpanel"]').getAttribute('aria-labelledby'), volumeTab('Style').id)
  assert.equal(dialogHost.querySelector('select').value, volume.axisTarget, 'Style exposes the persisted right-axis target')
  const checkbox = label => [...dialogHost.querySelectorAll('label')].find(element => element.textContent.trim() === label).querySelector('input')
  await React.act(async () => reactProps(checkbox('Show volume bars')).onChange({ target: { checked: false } }))
  await React.act(async () => reactProps(checkbox('Show Relative activity line')).onChange({ target: { checked: false } }))
  await React.act(async () => dialogHost.querySelector('form').dispatchEvent(new dom.Event('submit', { bubbles: true, cancelable: true })))
  assert.equal(saved.mode, 'raw'); assert.equal(saved.enabled, true)
  assert.equal(saved.barsVisible, false); assert.equal(saved.relativeLineVisible, false)
  await React.act(async () => dialogRoot.render(null))
  saved = null
  const reopenVolume = () => dialogRoot.render(React.createElement(VolumeSettingsDialog, { preferences: volume, onSave: next => { saved = next }, onClose }))
  await React.act(async () => reopenVolume())
  await React.act(async () => reactProps(dialogHost.querySelector('[aria-label="Previous sessions"]')).onChange({ target: { value: '1' } }))
  await React.act(async () => volumeTab('Style').click())
  await React.act(async () => dialogHost.querySelector('form').dispatchEvent(new dom.Event('submit', { bubbles: true, cancelable: true })))
  assert.equal(saved, null)
  assert.equal(volumeTab('Inputs').getAttribute('aria-selected'), 'true', 'Validation returns to the tab containing the invalid input')
  assert.ok(dialogHost.querySelector('[role="alert"]'))
  await React.act(async () => [...dialogHost.querySelectorAll('button')].find(button => button.textContent === 'Reset defaults').click())
  assert.equal(dialogHost.querySelector('[aria-label="Previous sessions"]').value, '20')
  await React.act(async () => volumeTab('Inputs').dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'End', bubbles: true })))
  assert.equal(volumeTab('Style').getAttribute('aria-selected'), 'true')
  await React.act(async () => reactProps(checkbox('Show volume bars')).onChange({ target: { checked: false } }))
  await React.act(async () => volumeTab('Style').dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Home', bubbles: true })))
  assert.equal(volumeTab('Inputs').getAttribute('aria-selected'), 'true')
  await React.act(async () => [...dialogHost.querySelectorAll('button')].find(button => button.textContent === 'Cancel').click())
  assert.equal(saved, null, 'Cancel discards drafts changed across either tab')
  await React.act(async () => dialogRoot.render(null))
  const { createTickDeltaPane } = await server.ssrLoadModule('./src/market-data/indicators/volume/tick-delta-pane.ts')
  const tickWindow = chart.timeScale().getVisibleLogicalRange()
  const tickPane = createTickDeltaPane(chart)
  const firstTickTime = bars.at(-4).time, lastTickTime = bars.at(-2).time
  const tickRows = new Map([[firstTickTime, { up: 100, down: 90, total: 196 }], [lastTickTime, { up: 80, down: 85, total: 165 }]])
  const allTickLines = { up: true, down: true, delta: true, total: false }
  const plotTickLines = (axis, lines = allTickLines, candles = bars, style = {}) =>
    tickPane.sync(tickRows, { ...defaultVolumePreferences, ...style, view: 'line', lines, axis }, candles)
  plotTickLines('delta')
  chart.timeScale().setVisibleLogicalRange({ from: bars.length - 8, to: bars.length - 1 }); await paint()
  const nativeTickPane = chart.panes()[1]
  const [, , upLine, downLine, deltaLine, totalLine, deltaDots, totalDots] = nativeTickPane.getSeries()
  assert.deepEqual([upLine, downLine, deltaLine, totalLine].map(line => line.data()[0].color), Array(4).fill('transparent'),
    'Each line breaks over a candle with missing tick history')
  const tickScale = nativeTickPane.priceScale('right')
  assert.deepEqual(tickScale.getVisibleRange(), { from: -5, to: 100 })
  assert.equal(downLine.data()[0].value, 90)
  close(upLine.priceToCoordinate(90), downLine.priceToCoordinate(90), 'Equal automatic counts share the same height')
  chart.applyOptions({ rightPriceScale: { scaleMargins: { top: 0.12, bottom: 0.1 } } })
  tickPane.restoreScaleMargins(); await paint()
  close(upLine.priceToCoordinate(90), downLine.priceToCoordinate(90), 'Chart-wide options preserve the shared line alignment')
  plotTickLines('up'); await paint()
  assert.equal(upLine.options().priceScaleId, 'right')
  tickScale.setVisibleRange({ from: 0, to: 200 }); await paint()
  assert.deepEqual(downLine.priceScale().getVisibleRange(), { from: -5, to: 100 }, 'Resizing Upticks leaves Downticks in place')
  plotTickLines('down'); await paint()
  assert.deepEqual(upLine.priceScale().getVisibleRange(), { from: 0, to: 200 }, 'Switching axes preserves the manual range')
  assert.deepEqual(tickScale.getVisibleRange(), { from: -5, to: 100 })
  plotTickLines('up'); await paint()
  assert.deepEqual(tickScale.getVisibleRange(), { from: 0, to: 200 })
  tickScale.setAutoScale(true); await paint()
  close(upLine.priceToCoordinate(90), downLine.priceToCoordinate(90), 'Returning to auto restores direct count comparison')
  plotTickLines('down', { up: false, down: true, delta: false, total: false }); await paint()
  assert.deepEqual(tickScale.getVisibleRange(), { from: 0, to: 90 }, 'A lone downtick line fits its positive values and zero')
  assert.equal(downLine.priceLines()[0].options().lineVisible, true)
  assert.equal(deltaDots.options().visible, false, 'Hiding Delta also hides its dots')
  const tickCandles = bars.map(bar => bar.time === firstTickTime ? { ...bar, close: bar.open - 1 }
    : bar.time === lastTickTime ? { ...bar, close: bar.open + 1 } : bar)
  plotTickLines('total', { ...allTickLines, total: true }, tickCandles); await paint()
  assert.equal(totalLine.options().priceScaleId, 'right')
  assert.deepEqual(tickScale.getVisibleRange(), { from: -5, to: 196 }, 'Visible totals participate in the shared scale')
  assert.equal(deltaDots.options().lineVisible, false)
  assert.equal(deltaDots.options().pointMarkersVisible, true)
  assert.equal(deltaLine.options().crosshairMarkerVisible, false)
  assert.deepEqual(deltaDots.data(), [
    { time: firstTickTime, value: 10, color: defaultVolumePreferences.redCandleDivergenceColor },
    { time: lastTickTime, value: -5, color: defaultVolumePreferences.greenCandleDivergenceColor },
  ], 'Both opposing directions get divergence dots, including beside a missing-data gap')
  assert.equal(deltaDots.options().priceScaleId, deltaLine.options().priceScaleId)
  close(deltaDots.priceToCoordinate(-5), deltaLine.priceToCoordinate(-5), 'Dots share Delta’s scale when Total Ticks owns the right axis')
  const alignedTickCandles = tickCandles.map(bar => bar.time === firstTickTime || bar.time === lastTickTime
    ? { ...bar, close: 2 * bar.open - bar.close } : bar)
  plotTickLines('delta', allTickLines, alignedTickCandles, { tickDeltaColor: '#123456' }); await paint()
  assert.deepEqual(deltaDots.data(), [{ time: firstTickTime, value: 10 }, { time: lastTickTime, value: -5 }])
  assert.equal(deltaDots.options().color, '#123456')
  assert.equal(deltaLine.options().color, '#123456')
  const divergenceColors = { redCandleDivergenceColor: '#fedcba', greenCandleDivergenceColor: '#abcdef' }
  plotTickLines('delta', allTickLines, tickCandles, divergenceColors); await paint()
  assert.deepEqual(deltaDots.data().map(dot => dot.color), ['#fedcba', '#abcdef'], 'Each divergence direction takes its own colour')
  const bothLines = { ...allTickLines, total: true }
  plotTickLines('total', bothLines, tickCandles, { tickDeltaDotsVisible: false, totalTicksDotsVisible: true }); await paint()
  assert.equal(deltaLine.options().visible, true)
  assert.equal(deltaDots.options().visible, false)
  assert.equal(totalDots.options().visible, true)
  assert.equal(totalDots.options().color, defaultVolumePreferences.totalTicksColor)
  assert.equal(totalDots.options().pointMarkersVisible, true)
  assert.equal(totalDots.options().lineVisible, false)
  assert.deepEqual(totalDots.data(), [{ time: firstTickTime, value: 196 }, { time: lastTickTime, value: 165 }],
    'Total dots use total values and stay coloured next to gaps')
  close(totalDots.priceToCoordinate(196), totalLine.priceToCoordinate(196), 'Total dots share their line scale')
  plotTickLines('delta', bothLines, tickCandles, { ...divergenceColors, totalTicksDotsVisible: false }); await paint()
  assert.equal(deltaDots.options().visible, true)
  assert.equal(totalDots.options().visible, false)
  assert.equal(totalLine.options().visible, true)
  plotTickLines('delta', allTickLines, tickCandles, { totalTicksDotsVisible: true }); await paint()
  assert.equal(totalDots.options().visible, false, 'Hiding Total Ticks also hides its dots')
  tickPane.destroy()
  chart.timeScale().setVisibleLogicalRange(tickWindow); await paint()
  // Pane removal must unregister series data, not just hide native widgets.
  // Otherwise 800 H1 timestamps survive and put H4 samples 798/799 at
  // logical positions 1395/1399, exactly as in the NZDJPY Activity trace.
  for (const which of ['volume', 'rsi', 'both']) {
    await React.act(async () => root.render(null)); await paint()
    const last = 1711505600
    const h1 = Array.from({ length: 800 }, (_, i) => ({ time: last - (799 - i) * 3600,
      open: 100, high: 106, low: 94, close: 101, tickVolume: 100 + i }))
    const preferences = enabled => ({
      rsi: { ...defaultRsiPreferences, enabled: enabled && which !== 'volume' },
      volume: { ...defaultVolumePreferences, enabled: enabled && which !== 'rsi' },
    })
    await render({ bars: h1, timeframe: 'H1', fitContentKey: 'NZDJPY:H1', symbol: 'NZDJPY',
      ...preferences(true), drawings: [], selectedDrawingId: null })
    const nativeCandles = chart.panes()[0].getSeries()[0], horizon = chart.panes()[0].getSeries()[1]
    const chartCreates = creates
    await React.act(async () => host.querySelector('.market-chart-canvas').dispatchEvent(new dom.WheelEvent('wheel', { bubbles: true })))
    chart.timeScale().setVisibleLogicalRange({ from: 600, to: 820 }); await paint()
    const selectedDates = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), h1, 3600)
    for (let repeat = 0; repeat < 3; repeat++) {
      await render(preferences(false))
      assert.equal(chart.panes().length, 1)
      assert.equal(host.querySelectorAll('.volume-legend, .rsi-legend').length, 0)
      if (repeat < 2) await render(preferences(true))
    }
    for (const [frame, step] of [['H4', 14400], ['D1', 86400], ['H1', 3600]]) {
      const next = h1.map((bar, i) => ({ ...bar, time: last - (799 - i) * step }))
      await render({ bars: next, timeframe: frame, fitContentKey: `NZDJPY:${frame}` })
      assert.ok(next.every((bar, index) => chart.timeScale().timeToIndex(bar.time) === index),
        `${which} teardown leaves exactly 800 real historical positions on ${frame}`)
      assert.deepEqual(nativeCandles.data(), next.map(({ time, open, high, low, close }) => ({ time, open, high, low, close })))
      assert.equal(chart.panes()[0].getSeries()[0], nativeCandles)
      assert.equal(chart.panes()[0].getSeries()[1], horizon)
      assert.equal(creates, chartCreates, 'Timeframe changes retain the existing chart and overlay APIs')
      const dates = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), next, step)
      close(dates.from, selectedDates.from, `${which} hidden, ${frame}: retain selected left date`)
      close(dates.to, selectedDates.to, `${which} hidden, ${frame}: retain selected right date`)
      assert.ok(horizon.data().at(-1).time > last + 89 * 86400, 'The future axis remains available')
      // Exercise each higher timeframe's cleanup before moving to the next.
      await render(preferences(true)); await render(preferences(false))
    }
  }
  console.log('✓ Native timeframe regression: Volume/RSI teardown removes stale H1 timestamps before H4/D1, preserving OHLC, dates, future axis and chart identities')
  // MFDI joins the assembled native chart without introducing event-time
  // positions or leaking them through symbol/timeframe switches.
  await React.act(async () => root.render(null)); await paint()
  const macroBars = makeBars(1700000000)
  const { ChartInspectionDismiss } = await server.ssrLoadModule('./src/terminal-shell/chart-overlays/ChartInspectionDismiss.tsx')
  const inspectedReleases = []; let backgroundDismissals = 0
  const renderDismiss = chartApi => React.createElement(ChartInspectionDismiss, { chartApi, onClear: () => { backgroundDismissals++ } })
  const { defaultMacroPreferences, selectMacroMetric, toggleMacroMetric, toggleMacroForecast, toggleMacroNumbers, setMacroEvents } = await server.ssrLoadModule('./src/market-data/indicators/macro/macro-preferences.ts')
  let macroPreferenceWrites = 0
  let macro = { enabled: true, status: 'Stored MT5 actuals', preferences: { ...defaultMacroPreferences, enabled: true }, history: { rate: [
    { id: 'seed', time: macroBars[0].time - 86400, releasedAt: (macroBars[0].time - 86400) * 1000, value: 5.5 },
    { id: 'decision', time: macroBars[45].time + 1800, releasedAt: (macroBars[45].time + 1800) * 1000, value: 5.25 },
  ], payrolls: [], unemployment: [], coreCpi: [], headlineCpi: [] } }
  const monthly = (id, index, value) => ({ id, time: macroBars[index].time + 1800, releasedAt: (macroBars[index].time + 1800) * 1000, value })
  macro.history = { ...macro.history,
    payrolls: [monthly('nfp-one', 45, -120), monthly('nfp-two', 65, 200)],
    unemployment: [monthly('unemployment-one', 45, 4.2), monthly('unemployment-two', 65, 4.1)],
    coreCpi: [monthly('core-one', 45, 0), monthly('core-two', 65, -0.1)],
    headlineCpi: [monthly('headline-one', 45, 0.2), monthly('headline-two', 65, 0.3)],
  }
  await render({ bars: macroBars, symbol: 'USDX', fitContentKey: 'USDX:H1', timeframe: 'H1', macro,
    onToggleMacroMetric: metric => { macro = { ...macro, preferences: toggleMacroMetric(macro.preferences, metric) } },
    onToggleMacroForecast: metric => { macro = { ...macro, preferences: toggleMacroForecast(macro.preferences, metric) } },
    onToggleMacroNumbers: metric => { macro = { ...macro, preferences: toggleMacroNumbers(macro.preferences, metric) } },
    onChangeMacroPreferences: preferences => { macroPreferenceWrites++; macro = { ...macro, preferences } },
    onSelectMacroMetric: metric => { macro = { ...macro, preferences: selectMacroMetric(macro.preferences, metric) } },
    onInspectMacroRelease: reading => inspectedReleases.push(reading), renderChartOverlay: renderDismiss,
    rsi: { ...defaultRsiPreferences, enabled: false }, volume: { ...defaultVolumePreferences, enabled: false } })
  assert.equal(chart.panes().length, 2)
  const [payrollLine, rateLine, unemploymentLine, coreLine, headlineLine, rateDots] = chart.panes()[1].getSeries()
  assert.equal(rateLine.options().lineType, library.LineType.WithSteps)
  assert.equal(rateLine.options().priceFormat.formatter(5.25), '5.25%')
  assert.equal(rateDots.options().lineVisible, false)
  assert.equal(rateDots.options().pointMarkersVisible, true)
  assert.deepEqual(rateDots.data(), [{ time: macroBars[45].time, value: 5.25 }])
  assert.equal(rateLine.data().length, 100)
  assert.ok(macroBars.every((bar, index) => chart.timeScale().timeToIndex(bar.time) === index), 'Fed instants never change candle indices')
  assert.ok(rateLine.data().every(point => point.time <= macroBars.at(-1).time), 'No rate projection into future space')
  assert.match(host.querySelector('.macro-legend').textContent, /5.25%/)
  assert.equal(host.querySelector('.chart-price-pane-overlays').dataset.constrained, 'true')
  const liveMacroRange = chart.timeScale().getVisibleLogicalRange()
  const replayBars = macroBars.slice(0, 55)
  await render({ bars: replayBars, replayEnd: replayBars.at(-1).time + 3600, replaySeekRevision: 1 })
  assert.equal(chart.panes()[1].getSeries()[0], payrollLine, 'Replay keeps the existing MFDI series')
  assert.deepEqual(payrollLine.data(), [{ time: macroBars[45].time, value: -120 }], 'MFDI omits releases after the playhead')
  assert.equal(rateLine.data().at(-1).time, replayBars.at(-1).time)
  assert.equal(host.querySelector('.chart-axis-year').textContent, '2023')
  await render({ bars: macroBars, replayEnd: null, replaySeekRevision: null })
  assert.equal(payrollLine.data().at(-1).time, macroBars[65].time, 'Returning to live restores subsequent MFDI releases')
  chart.timeScale().setVisibleLogicalRange(liveMacroRange); await paint()
  const deltaCandles = chart.panes()[0].getSeries()[0]
  const customMacro = macro, beforeDeltaDates = chart.timeScale().getVisibleLogicalRange(), beforeDeltaCandles = deltaCandles.data()
  const beforeDeltaStyles = structuredClone(macro.preferences.series)
  macro = { ...macro, history: Object.fromEntries(Object.entries(macro.history).map(([key, readings]) => [key,
    readings.map((reading, index) => ({ ...reading, previous: key === 'rate' ? reading.value : reading.value + (index === 0 ? -1 : 1) }))])) }
  await render({ macro })
  await React.act(async () => host.querySelector('[data-macro-color-mode="ap-delta"]').click())
  await render({ macro })
  assert.deepEqual(coreLine.data().map(point => point.color), ['#16a34a', '#dc2626'], 'Native line segments use each actual minus reported Previous')
  assert.deepEqual(unemploymentLine.data().map(point => point.color), ['#dc2626', '#16a34a'], 'Lower unemployment paints green')
  assert.ok(rateLine.data().every(point => point.color === '#6b7280'))
  assert.equal(rateDots.data()[0].color, '#6b7280', 'Native rate dots and line share the unchanged result')
  assert.deepEqual(macro.preferences.series, beforeDeltaStyles, 'The mode does not overwrite custom styles')
  assert.deepEqual(deltaCandles.data(), beforeDeltaCandles)
  closeRange(chart.timeScale().getVisibleLogicalRange(), beforeDeltaDates, 'Color mode preserves chart dates')
  await React.act(async () => host.querySelector('[data-macro-color-mode="custom"]').click())
  await render({ macro })
  assert.ok(coreLine.data().every(point => point.color === undefined), 'Custom mode removes per-release color overrides')
  assert.equal(coreLine.options().color, beforeDeltaStyles.coreCpi.color)
  macro = customMacro; await render({ macro })
  const rateWindow = chart.timeScale().getVisibleLogicalRange()
  chart.priceScale('right').setVisibleRange({ from: 90, to: 110 }); await paint()
  const ratePriceRange = chart.priceScale('right').getVisibleRange()
  await render({ rsi: { ...defaultRsiPreferences, enabled: true }, volume: { ...defaultVolumePreferences, enabled: true } })
  assert.equal(chart.panes().length, 4)
  assert.equal(host.querySelectorAll('.macro-legend, .rsi-legend, .volume-legend').length, 3)
  closeRange(chart.timeScale().getVisibleLogicalRange(), rateWindow)
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), ratePriceRange)
  const toggleLines = async keys => {
    await React.act(async () => { for (const key of keys) host.querySelector(`[data-macro-visibility="${key}"]`).click() })
    await render({ macro })
  }
  const selectAxis = async axis => {
    const key = axis
    await React.act(async () => host.querySelector(`[data-macro-axis="${key}"]`).click())
    await render({ macro })
    assert.equal(macro.preferences.axisTarget, axis, 'Axis selection updates the working currency')
  }
  const macroPane = chart.panes().find(pane => pane.getSeries().includes(payrollLine))
  const seriesDrawerButton = host.querySelector('button[aria-label="MFDI series drawer"]')
  const drawerWindow = chart.timeScale().getVisibleLogicalRange()
  assert.equal(host.querySelector('.macro-series-drawer').hidden, true)
  assert.equal(host.querySelector('.macro-readout').hidden, true, 'The release legend defaults to hidden')
  await React.act(async () => seriesDrawerButton.click()); await paint()
  assert.equal(host.querySelector('.macro-series-drawer').hidden, false)
  assert.equal(seriesDrawerButton.getAttribute('aria-expanded'), 'true')
  for (const key of ['rate', 'payrolls', 'unemployment', 'headlineCpi', 'coreCpi']) {
    const handle = host.querySelector(`[data-macro-drag="${key}"]`)
    assert.equal(handle.textContent, '✥')
    assert.equal(handle.nextElementSibling.dataset.macroVisibility, key, 'The dedicated drag handle sits immediately before the eye in every row')
    const input = host.querySelector(`[data-macro-row="${key}"] input[type="color"]`)
    assert.equal(input.previousElementSibling.dataset.macroNumbers, key, 'The colour circle follows N in every drawer row')
  }
  const seriesDrawer = host.querySelector('.macro-series-drawer'), seriesBody = host.querySelector('.macro-drawer-body')
  Object.defineProperty(seriesBody, 'scrollHeight', { configurable: true, value: 900 })
  Object.defineProperty(seriesBody, 'clientHeight', { configurable: true, value: 120 })
  const drawerRanges = () => macroPane.getSeries().map(line => macroPane.priceScale(line.options().priceScaleId).getVisibleRange())
  const beforeDrawerRanges = drawerRanges()
  const drawerWheel = new dom.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 80 })
  await React.act(async () => seriesBody.dispatchEvent(drawerWheel)); await paint()
  assert.equal(seriesBody.scrollTop, 80)
  assert.equal(drawerWheel.defaultPrevented, true)
  closeRange(chart.timeScale().getVisibleLogicalRange(), drawerWindow)
  assert.deepEqual(drawerRanges(), beforeDrawerRanges, 'Scrolling the Series window never moves native axes')
  const drawerTitle = host.querySelector('[aria-label="Move MFDI series window"]'), beforeDrawerLeft = parseFloat(seriesDrawer.style.left)
  await React.act(async () => drawerTitle.dispatchEvent(new dom.PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 700, clientY: 100, pointerId: 1 })))
  await React.act(async () => window.dispatchEvent(new dom.PointerEvent('pointermove', { clientX: 660, clientY: 110, pointerId: 1 })))
  await React.act(async () => window.dispatchEvent(new dom.PointerEvent('pointerup', { clientX: 660, clientY: 110, pointerId: 1 }))); await paint()
  assert.equal(parseFloat(seriesDrawer.style.left), beforeDrawerLeft - 40, 'The title moves the popover instead of the plot')
  closeRange(chart.timeScale().getVisibleLogicalRange(), drawerWindow)
  assert.deepEqual(drawerRanges(), beforeDrawerRanges)
  const drawerResize = host.querySelector('[aria-label="Resize MFDI series window"]')
  const beforePopoverWidth = parseFloat(seriesDrawer.style.width)
  await React.act(async () => drawerResize.dispatchEvent(new dom.PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 700, clientY: 200, pointerId: 1 })))
  await React.act(async () => window.dispatchEvent(new dom.PointerEvent('pointermove', { clientX: 650, clientY: 200, pointerId: 1 })))
  await React.act(async () => window.dispatchEvent(new dom.PointerEvent('pointerup', { clientX: 650, clientY: 200, pointerId: 1 }))); await paint()
  assert.equal(parseFloat(seriesDrawer.style.width), beforePopoverWidth - 50, 'The resize grip changes the window size across chart redraws')
  closeRange(chart.timeScale().getVisibleLogicalRange(), drawerWindow)
  assert.deepEqual(drawerRanges(), beforeDrawerRanges, 'Popover resizing preserves native scales')
  const chartElement = chart.chartElement(), paneElementForDock = macroPane.getHTMLElement()
  const originalChartHeight = chart.options().height, originalAutoSize = chart.options().autoSize, beforeDockDates = chart.timeScale().getVisibleLogicalRange()
  let dockChartHeight = originalChartHeight
  const dockDescriptors = [[chartElement, 'clientHeight'], [chartElement, 'clientWidth'], [paneElementForDock, 'offsetTop']].map(([element, key]) => ({ element, key, descriptor: Object.getOwnPropertyDescriptor(element, key) }))
  Object.defineProperty(chartElement, 'clientHeight', { configurable: true, get: () => dockChartHeight })
  Object.defineProperty(chartElement, 'clientWidth', { configurable: true, get: () => chart.options().width })
  Object.defineProperty(paneElementForDock, 'offsetTop', { configurable: true, get: () => chart.panes().slice(0, macroPane.paneIndex()).reduce((sum, item) => sum + item.getHeight() + 8, 0) })
  try {
    await React.act(async () => chart.applyOptions({ autoSize: false })); await paint()
    const topBeforeDockMove = parseFloat(seriesDrawer.style.top)
    await React.act(async () => drawerTitle.dispatchEvent(new dom.PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 500, clientY: 0, pointerId: 1 })))
    await React.act(async () => window.dispatchEvent(new dom.PointerEvent('pointermove', { clientX: 500, clientY: 70 - topBeforeDockMove, pointerId: 1 })))
    await React.act(async () => window.dispatchEvent(new dom.PointerEvent('pointerup', { clientX: 500, clientY: 70 - topBeforeDockMove, pointerId: 1 }))); await paint()
    const currentPopoverHeight = parseFloat(seriesDrawer.style.height)
    await React.act(async () => drawerResize.dispatchEvent(new dom.PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 500, clientY: 0, pointerId: 1 })))
    await React.act(async () => window.dispatchEvent(new dom.PointerEvent('pointermove', { clientX: 500, clientY: 300 - currentPopoverHeight, pointerId: 1 })))
    await React.act(async () => window.dispatchEvent(new dom.PointerEvent('pointerup', { clientX: 500, clientY: 300 - currentPopoverHeight, pointerId: 1 }))); await paint()
    assert.equal(seriesDrawer.style.top, '70px'); assert.equal(seriesDrawer.style.height, '300px')
    dockChartHeight = 240
    await React.act(async () => chart.resize(900, 240)); await paint()
    assert.equal(seriesDrawer.style.top, '70px', 'Opening a bottom dock does not push a tall Series window into the chart header')
    assert.equal(seriesDrawer.style.height, '166px', 'The body shrinks to the space below the existing anchor')
    await React.act(async () => drawerTitle.dispatchEvent(new dom.PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 500, clientY: 70, pointerId: 1 })))
    await React.act(async () => window.dispatchEvent(new dom.PointerEvent('pointermove', { clientX: 500, clientY: 90, pointerId: 1 })))
    await React.act(async () => window.dispatchEvent(new dom.PointerEvent('pointerup', { clientX: 500, clientY: 90, pointerId: 1 }))); await paint()
    assert.equal(seriesDrawer.style.top, '90px', 'The title remains draggable downwards with the bottom dock open')
    for (let cycle = 0; cycle < 3; cycle++) {
      dockChartHeight = originalChartHeight
      await React.act(async () => chart.resize(900, originalChartHeight)); await paint()
      assert.equal(seriesDrawer.style.top, '90px'); assert.equal(seriesDrawer.style.height, '300px', 'Closing the bottom dock restores the selected popover height')
      dockChartHeight = 240
      await React.act(async () => chart.resize(900, 240)); await paint()
      assert.equal(seriesDrawer.style.top, '90px'); assert.equal(seriesDrawer.style.height, '146px')
    }
    closeRange(chart.timeScale().getVisibleLogicalRange(), beforeDockDates, 'Dock layout changes preserve shared chart dates')
  } finally {
    dockChartHeight = originalChartHeight
    await React.act(async () => chart.resize(900, originalChartHeight)); await paint()
    for (const { element, key, descriptor } of dockDescriptors) { if (descriptor) Object.defineProperty(element, key, descriptor); else delete element[key] }
    await React.act(async () => chart.applyOptions({ autoSize: originalAutoSize })); await paint()
  }
  const universalStyles = macro.preferences.series
  for (const [kind, field, slash] of [['visibility', 'visible', 'eye'], ['forecast', 'forecastVisible', 'forecast'], ['numbers', 'numbersVisible', 'numbers']]) {
    macro = { ...macro, preferences: { ...macro.preferences, series: { ...macro.preferences.series, rate: { ...macro.preferences.series.rate, [field]: true } } } }; await render({ macro })
    await React.act(async () => host.querySelector(`[data-macro-all="${kind}"]`).click()); await render({ macro })
    assert.ok(Object.values(macro.preferences.series).every(style => !style[field]), `${kind}: universal control hides the whole selected set`)
    assert.equal(host.querySelector(`[data-macro-all="${kind}"] [data-${slash}-slash]`).getAttribute('visibility'), 'visible')
    await React.act(async () => host.querySelector(`[data-macro-all="${kind}"]`).click()); await render({ macro })
    assert.ok(Object.values(macro.preferences.series).every(style => style[field]))
  }
  macro = { ...macro, preferences: { ...macro.preferences, series: universalStyles } }; await render({ macro })
  const oldColour = macro.preferences.series.payrolls.color, colourAxis = macro.preferences.axisTarget
  const picker = host.querySelector('[data-macro-row="payrolls"] input[type="color"]')
  const colourSection = picker.closest('[data-macro-drawer-category]'), colourHeader = colourSection.querySelector('[data-macro-category-fold]')
  const originalTimeout = window.setTimeout, originalClearTimeout = window.clearTimeout
  const previewTimers = new Map(); let previewTimerId = 900000
  window.setTimeout = (callback, delay, ...args) => {
    if (delay !== 80) return originalTimeout.call(window, callback, delay, ...args)
    const id = ++previewTimerId; previewTimers.set(id, () => callback(...args)); return id
  }
  window.clearTimeout = id => { if (!previewTimers.delete(id)) originalClearTimeout.call(window, id) }
  const flushColourPreview = async () => {
    const callbacks = [...previewTimers.values()]; previewTimers.clear()
    await React.act(async () => { for (const callback of callbacks) callback() }); await paint()
  }
  const colourMethods = [rateLine, payrollLine, unemploymentLine, coreLine, headlineLine, rateDots].map(line => ({ line, apply: line.applyOptions, data: line.setData }))
  let colourApplies = 0, colourDataWrites = 0
  for (const { line, apply, data } of colourMethods) {
    line.applyOptions = function (options) { if (line === payrollLine && options.color !== undefined) colourApplies++; return apply.call(this, options) }
    line.setData = function (...args) { colourDataWrites++; return data.apply(this, args) }
  }
  try {
    picker.focus()
    const beforeColourWrites = macroPreferenceWrites
    const inputBurst = async finalColour => React.act(async () => {
      for (let index = 0; index < 200; index++) { picker.value = `#${(index + 123456).toString(16).padStart(6, '0')}`; picker.dispatchEvent(new dom.Event('input', { bubbles: true })) }
      picker.value = finalColour; picker.dispatchEvent(new dom.Event('input', { bubbles: true }))
    })
    await inputBurst('#1267ab')
    assert.equal(previewTimers.size, 1, 'Hundreds of native picker inputs schedule one delayed preview')
    assert.equal(colourApplies, 0); assert.equal(colourDataWrites, 0)
    assert.equal(macroPreferenceWrites, beforeColourWrites, 'Picker dragging does not save preferences or trigger React chart updates')
    await flushColourPreview()
    assert.equal(payrollLine.options().color, '#1267ab')
    assert.equal(colourApplies, 1, 'One preview tick applies only the latest colour once')
    assert.equal(colourDataWrites, 0, 'Preview ticks never rebuild or replace plotted data')
    assert.equal(macroPreferenceWrites, beforeColourWrites)
    await React.act(async () => { for (const listener of nativeCrosshairListeners) listener({ point: undefined, seriesData: new Map() }) }); await paint()
    assert.equal(picker.value, '#1267ab', 'Hover updates cannot put the old colour back into the open picker')
    await render({ macro: { ...macro } })
    assert.equal(payrollLine.options().color, '#1267ab', 'An unrelated parent refresh preserves the uncommitted colour preview')
    assert.equal(picker.closest('[data-macro-drawer-category]'), colourSection, 'Preview refreshes never detach the open native picker')
    colourApplies = 0; colourDataWrites = 0
    await inputBurst('#3278bc'); await flushColourPreview()
    assert.equal(colourApplies, 1); assert.equal(colourDataWrites, 0)
    assert.equal(payrollLine.options().color, '#3278bc')
    await inputBurst('#4389cd')
    await React.act(async () => picker.dispatchEvent(new dom.Event('change', { bubbles: true })))
    assert.equal(previewTimers.size, 0, 'Final confirmation cancels the outstanding preview timer')
    assert.equal(payrollLine.options().color, '#4389cd', 'Final confirmation applies immediately without waiting for the preview delay')
    assert.equal(macroPreferenceWrites, beforeColourWrites + 1, 'The entire picker gesture saves exactly once')
    assert.equal(colourDataWrites, 0)
    await React.act(async () => picker.dispatchEvent(new dom.Event('change', { bubbles: true })))
    assert.equal(macroPreferenceWrites, beforeColourWrites + 1, 'A duplicate final event does not save again')
    await render({ macro })
    assert.equal(picker.closest('[data-macro-drawer-category]'), colourSection)
    await React.act(async () => colourHeader.click()); await render({ macro })
    assert.equal(macro.preferences.series.payrolls.color, '#4389cd', 'Category actions cannot restore a stale colour snapshot')
    await React.act(async () => host.querySelector('[aria-label="Expand Labor"]').click()); await render({ macro })
    await selectAxis(colourAxis)
    await React.act(async () => { picker.value = oldColour; picker.dispatchEvent(new dom.Event('change', { bubbles: true })) }); await render({ macro })
    const ratePicker = host.querySelector('[data-macro-row="rate"] input[type="color"]'), oldRateColour = macro.preferences.series.rate.color
    const beforeRatePreviewWrites = macroPreferenceWrites
    await React.act(async () => { ratePicker.value = '#125689'; ratePicker.dispatchEvent(new dom.Event('input', { bubbles: true })) })
    assert.equal(rateLine.options().color, oldRateColour)
    await flushColourPreview()
    assert.equal(rateLine.options().color, '#125689'); assert.equal(rateDots.options().color, '#125689', 'Fed line and separate native dots share the preview tick')
    assert.equal(macroPreferenceWrites, beforeRatePreviewWrites)
    await React.act(async () => { ratePicker.value = oldRateColour; ratePicker.dispatchEvent(new dom.Event('change', { bubbles: true })) }); await render({ macro })
    assert.equal(rateLine.options().color, oldRateColour); assert.equal(rateDots.options().color, oldRateColour)
    assert.equal(macroPreferenceWrites, beforeRatePreviewWrites, 'Returning to the saved colour discards the preview without a preference write')
    assert.equal(previewTimers.size, 0)
  } finally {
    window.setTimeout = originalTimeout; window.clearTimeout = originalClearTimeout
    for (const { line, apply, data } of colourMethods) { line.applyOptions = apply; line.setData = data }
  }
  host.querySelector('.macro-series-drawer').dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  assert.equal(host.querySelector('.macro-series-drawer').hidden, true)
  assert.equal(document.activeElement, seriesDrawerButton)
  closeRange(chart.timeScale().getVisibleLogicalRange(), drawerWindow, 'Drawer use preserves the shared date viewport')
  const beforeUpcoming = macro, upcomingDates = chart.timeScale().getVisibleLogicalRange(), upcomingData = coreLine.data()
  const futureChartTime = macroBars.at(-1).time + 3.5 * 3600
  const expectedFutureX = (chart.timeScale().logicalToCoordinate(102) + chart.timeScale().logicalToCoordinate(103)) / 2
  const futurePackage = { time: futureChartTime, releasedAt: Date.now() + 86400000, metrics: ['coreCpi'], forecasts: { coreCpi: 0 } }
  macro = { ...macro, upcoming: [futurePackage], preferences: { ...macro.preferences, series: { ...macro.preferences.series,
    coreCpi: { ...macro.preferences.series.coreCpi, forecastVisible: true, numbersVisible: true } } } }
  releaseBadges.length = 0; await render({ macro })
  assert.ok(releaseBadges.some(row => row.text === '0.00%' && Math.abs(row.x - expectedFutureX) < 0.01), 'F and N display the upcoming forecast inside an outlined rectangle')
  macro = { ...macro, preferences: toggleMacroForecast(macro.preferences, 'coreCpi') }
  releaseBadges.length = 0; await render({ macro })
  assert.equal(releaseBadges.some(row => Math.abs(row.x - expectedFutureX) < 0.01), false, 'F off hides upcoming values as well as historical forecasts')
  macro = { ...macro, preferences: toggleMacroNumbers(toggleMacroForecast(macro.preferences, 'coreCpi'), 'coreCpi') }
  releaseBadges.length = 0; laneDots.length = 0; await render({ macro })
  assert.equal(releaseBadges.some(row => Math.abs(row.x - expectedFutureX) < 0.01), false, 'N off hides future value text')
  assert.ok(laneDots.some(row => Math.abs(row.x - expectedFutureX) < 0.01), 'The future forecast retains a hoverable marker when N is off')
  assert.deepEqual(coreLine.data(), upcomingData); closeRange(chart.timeScale().getVisibleLogicalRange(), upcomingDates)
  const missingAt = macroBars.at(-5).time, missingX = chart.timeScale().timeToCoordinate(missingAt)
  macro = { ...beforeUpcoming, missing: [{ key: 'coreCpi', time: missingAt, releasedAt: Date.now() - 86400000, dateOnly: false, lastKnown: true }],
    preferences: { ...beforeUpcoming.preferences, series: { ...beforeUpcoming.preferences.series,
      coreCpi: { ...beforeUpcoming.preferences.series.coreCpi, forecastVisible: false } } } }
  laneDots.length = 0; await render({ macro })
  assert.ok(laneDots.some(row => Math.abs(row.x - missingX) < .01 && row.stroke === '#6b7280'),
    'A missing historical actual draws a grey marker with forecasts disabled')
  assert.deepEqual(coreLine.data(), upcomingData, 'A missing actual does not enter the numeric series')
  macro = beforeUpcoming; await render({ macro })
  // Native drawing contracts: a transient primitive overlay never contributes
  // forecast values/timestamps to any series or to the independently bound axes.
  const forecastDateRange = chart.timeScale().getVisibleLogicalRange(), originalFedRange = macroPane.priceScale('right').getVisibleRange()
  macroPane.priceScale('right').setVisibleRange({ from: 4, to: 6 }); await paint()
  const originalRateData = rateLine.data(), originalDots = rateDots.data()
  const fedDecision = macro.history.rate[1]
  const forecastEvidence = { url: 'https://www.investing.com/economic-calendar/interest-rate-decision-168',
    captured_at: '2026-11-07T00:00:00Z', as_of: null, timing: 'historical_backfill', note: 'Synthetic contract fixture' }
  const hoverDot = async (line = rateDots, index = 0, extra = {}) => {
    const point = line.data()[index]
    const event = { point: { x: chart.timeScale().timeToCoordinate(point.time), y: line.priceToCoordinate(point.value) },
      time: point.time, paneIndex: macroPane.paneIndex(), seriesData: new Map(), hoveredInfo: { series: line }, ...extra }
    await React.act(async () => { for (const listener of [...nativeCrosshairListeners]) listener(event) }); await paint()
  }
  const macroCanvas = () => macroPane.getHTMLElement().querySelector('td:nth-child(2) > div > canvas:last-of-type')
  const moveMacroPointer = async (x, y) => {
    const canvas = macroCanvas()
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0 })
    for (const type of ['mouseenter', 'mousemove']) canvas.dispatchEvent(new dom.MouseEvent(type, { clientX: x, clientY: y, view: dom }))
    await paint()
  }
  const leaveMacroPointer = async () => {
    macroCanvas().dispatchEvent(new dom.MouseEvent('mouseleave', { view: dom }))
    await paint()
  }
  const futureRate = { ...futurePackage, metrics: ['rate'], forecasts: { rate: 0 },
    forecastSources: { rate: { name: 'Survey', url: 'https://example.com/survey' } } }
  macro = { ...macro, upcoming: [futureRate] }
  await render({ macro })
  await hoverDot(rateLine, 80)
  const carryTooltip = host.querySelector('[aria-label="MFDI release details"]')
  assert.equal(carryTooltip.hidden, false, 'The carried line shows the active release')
  assert.equal(carryTooltip.querySelector('time').dateTime, new Date(fedDecision.releasedAt).toISOString())
  const upcomingTooltip = () => carryTooltip.querySelector('[data-macro-tooltip-field="upcoming"]')
  assert.equal(upcomingTooltip().querySelector('small').textContent, 'Upcoming forecast · Survey 0.00%')
  assert.equal(upcomingTooltip().querySelector('time').dateTime, new Date(futureRate.releasedAt).toISOString())
  const earlierRate = { ...futureRate, releasedAt: futureRate.releasedAt - 1, forecasts: {} }
  macro = { ...macro, upcoming: [earlierRate, futureRate] }
  await render({ macro }); await hoverDot(rateLine, 80)
  assert.equal(upcomingTooltip().querySelector('small').textContent, 'Upcoming forecast —')
  assert.equal(upcomingTooltip().querySelector('time').dateTime, new Date(earlierRate.releasedAt).toISOString(), 'A blank forecast still shows the nearest release')
  const [coreLeft, coreRight] = coreLine.data()
  const coreX = chart.timeScale().timeToCoordinate(macroBars[51].time)
  const coreStartX = chart.timeScale().timeToCoordinate(coreLeft.time)
  const coreEndX = chart.timeScale().timeToCoordinate(coreRight.time)
  const coreStartY = coreLine.priceToCoordinate(coreLeft.value)
  const coreEndY = coreLine.priceToCoordinate(coreRight.value)
  await moveMacroPointer(coreX, coreStartY + (coreEndY - coreStartY) * (coreX - coreStartX) / (coreEndX - coreStartX))
  assert.equal(carryTooltip.hidden, false, 'A sloped line is hoverable between release dots')
  assert.equal(carryTooltip.querySelector('[data-macro-tooltip-field="actual"]').textContent, '0.00%', 'The earlier release stays active between points')
  await leaveMacroPointer()
  assert.equal(carryTooltip.hidden, true, 'Moving off the chart clears the line popover')
  macro = { ...macro, upcoming: [] }
  for (const [value, label] of [[5, 'Beat'], [5.5, 'Miss'], [5.25, 'In line'], [9, 'Miss']]) {
    const meeting = { released_at: new Date(fedDecision.releasedAt).toISOString(), actual: null, fedwatch: null,
      consensus: [{ ...forecastEvidence, provider: 'investing', value }, { ...forecastEvidence, provider: 'trading_economics', value: 5.5 }] }
    macro = { ...macro, forecasts: { meetings: new Map([[fedDecision.releasedAt, meeting]]), status: 'Saved fixture' } }
    forecastRings.length = 0; await render({ macro })
    assert.equal(host.querySelector('[aria-label="MFDI release details"]').hidden, true, 'Sync clears obsolete hover evidence')
    assert.equal(forecastRings.length > 0, label === 'Beat', 'Only a primary consensus Beat adds an outline')
    forecastStrokes.length = 0; await hoverDot()
    const tooltip = host.querySelector('[aria-label="MFDI release details"]')
    assert.equal(tooltip.hidden, false)
    assert.deepEqual([...tooltip.querySelectorAll('th')].map(node => node.textContent), ['Actual', 'Forecast', 'Previous'])
    assert.equal(tooltip.querySelector('[data-macro-tooltip-field="actual"]').textContent, '5.25%')
    assert.equal(tooltip.querySelector('[data-macro-tooltip-field="forecast"]').textContent, `${value.toFixed(2)}%`)
    assert.match(tooltip.querySelector('.macro-tooltip-forecast-row').textContent, /Forecast · Investing\.com .+ surprise/)
    assert.equal(tooltip.querySelector('[data-macro-tooltip-field="previous"]').textContent, '—')
    assert.equal(tooltip.querySelector('time').dateTime, new Date(fedDecision.releasedAt).toISOString())
    assert.ok(forecastStrokes.length > 0, 'Hovered actual anchors a dashed connector')
    for (const segment of forecastStrokes) {
      close(segment.from[0], chart.timeScale().timeToCoordinate(macroBars[45].time), 'Forecast shares actual x')
      close(segment.from[1], rateLine.priceToCoordinate(5.25), 'Forecast is anchored to the actual')
      assert.ok(segment.to[1] >= 0 && segment.to[1] <= macroPane.getHeight(), 'Offscreen forecasts are clipped without fitting')
      if (label === 'In line') close(segment.to[1], segment.from[1], 'Equal consensus has zero-length connector')
    }
    assert.deepEqual(macroPane.priceScale('right').getVisibleRange(), { from: 4, to: 6 })
    closeRange(chart.timeScale().getVisibleLogicalRange(), forecastDateRange)
    assert.deepEqual(rateLine.data(), originalRateData); assert.deepEqual(rateDots.data(), originalDots)
    for (const [line, index, extra] of [[rateDots, 0, { paneIndex: 0 }], [rateDots, 0, { point: undefined }]]) {
      forecastStrokes.length = 0; await hoverDot(line, index, extra)
      assert.equal(tooltip.hidden, true, 'Other panes and chart leave hide the popover')
      assert.equal(forecastStrokes.length, 0)
    }
  }
  const originalFedHistory = macro.history.rate
  const officialFixture = { ...forecastEvidence, url: 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20231115a.htm', lower: 5, upper: 5.25 }
  const cmeFixture = { ...forecastEvidence, url: 'https://www.cmegroup.com/markets/interest-rates/cme-fedwatch-tool.html', as_of: new Date(fedDecision.releasedAt - 3600000).toISOString(),
    outcomes: [{ lower: 5, upper: 5.25, probability: 75 }, { lower: 5.25, upper: 5.5, probability: 25 }] }
  const alternativesMeeting = { released_at: new Date(fedDecision.releasedAt).toISOString(), actual: officialFixture, fedwatch: cmeFixture,
    consensus: [{ ...forecastEvidence, provider: 'investing', value: 5.25 }] }
  macro = { ...macro, history: { ...macro.history, rate: originalFedHistory.map(row => row.id === 'decision' ? { ...row, brokerValue: 5.5 } : row) },
    forecasts: { meetings: new Map([[fedDecision.releasedAt, alternativesMeeting]]), status: 'Saved fixture' } }
  await render({ macro }); await hoverDot()
  const alternativesTooltip = host.querySelector('[aria-label="MFDI release details"]')
  assert.equal(alternativesTooltip.querySelector('[data-macro-tooltip-field="forecast"]').textContent, '5.25%', 'The Fed card uses the saved exact-release consensus')
  assert.ok(!alternativesTooltip.textContent.includes('CME'))
  assert.deepEqual(macroPane.priceScale('right').getVisibleRange(), { from: 4, to: 6 })
  macro = { ...macro, history: { ...macro.history, rate: originalFedHistory }, forecasts: undefined }; await render({ macro }); await hoverDot()
  assert.equal(host.querySelector('[aria-label="MFDI release details"]').querySelector('[data-macro-tooltip-field="forecast"]').textContent, '—')
  await hoverDot(rateDots, 0, { point: undefined })
  macroPane.priceScale('right').setVisibleRange(originalFedRange); await paint()
  console.log('✓ Fed forecast native overlay: release cards with saved consensus, no CME/metadata, Beat ring, zero/offscreen connector, unchanged series/dates/bound scales and leave cleanup')
  for (const line of [rateLine, payrollLine, unemploymentLine, coreLine, headlineLine]) macroPane.priceScale(line.options().priceScaleId).setAutoScale(true)
  await paint()
  const fireDotClick = async (line, index, extra = {}) => {
    const point = line.data()[index]
    const event = { point: { x: chart.timeScale().timeToCoordinate(point.time), y: line.priceToCoordinate(point.value) },
      time: point.time, paneIndex: macroPane.paneIndex(), seriesData: new Map(), hoveredInfo: { series: line }, ...extra }
    await React.act(async () => { for (const listener of [...nativeClickListeners]) listener(event) })
  }
  for (const [line, index, id] of [[rateDots, 0, 'decision'], [payrollLine, 0, 'nfp-one'], [unemploymentLine, 1, 'unemployment-two'],
    [headlineLine, 0, 'headline-one'], [coreLine, 1, 'core-two']]) {
    await fireDotClick(line, index)
    assert.equal(inspectedReleases.at(-1).id, id, `${id}: selects the exact clicked release, including overlapping dots`)
  }
  assert.equal(backgroundDismissals, 0, 'A dot selection is not immediately cleared by canvas dismissal')
  const beforeMisses = inspectedReleases.length
  await fireDotClick(rateLine, 80)
  await fireDotClick(payrollLine, 0, { paneIndex: 0 })
  const point = payrollLine.data()[0]
  await fireDotClick(payrollLine, 0, { point: { x: chart.timeScale().timeToCoordinate(point.time) + 12, y: payrollLine.priceToCoordinate(point.value) } })
  assert.equal(inspectedReleases.length, beforeMisses, 'Carried values, other panes and blank space never select a release')
  assert.ok(backgroundDismissals > 0, 'Blank-chart dismissal remains available')
  assert.equal(host.querySelector('[aria-label="Unlink MFDI axes"]').getAttribute('aria-pressed'), 'true', 'Blank clicks switch back to linked movement')
  await fireDotClick(payrollLine, 0, { time: macroBars[44].time })
  assert.equal(inspectedReleases.at(-1).id, 'nfp-one', 'Near-dot clicks survive native snapping to a neighboring candle')
  const originalStyles = macro.preferences.series
  macro = { ...macro, preferences: { ...macro.preferences, series: Object.fromEntries(Object.entries(originalStyles).map(([key, style]) => [key, { ...style, pointsVisible: false }])) } }
  await render({ macro })
  const beforeHiddenDots = inspectedReleases.length
  await fireDotClick(payrollLine, 0)
  assert.equal(inspectedReleases.length, beforeHiddenDots, 'Hidden dots do not respond to line clicks')
  macro = { ...macro, preferences: { ...macro.preferences, series: originalStyles } }; await render({ macro })
  assert.equal(host.querySelectorAll('.macro-readout .macro-field').length, 5, 'All five series overlay by default')
  assert.ok([...host.querySelectorAll('.macro-visibility-button')].every(button => button.getAttribute('aria-pressed') === 'true'))
  assert.equal(payrollLine.seriesType(), 'Line')
  assert.equal(payrollLine.options().pointMarkersVisible, true)
  assert.deepEqual(payrollLine.data().map(point => point.value), [-120, 200])
  assert.deepEqual(unemploymentLine.data().map(point => point.value), [4.2, 4.1])
  assert.equal(payrollLine.options().lineType, library.LineType.Simple)
  assert.equal(payrollLine.options().priceFormat.formatter(150), '150k')
  assert.equal(coreLine.options().priceScaleId, 'macro-coreCpi')
  assert.equal(headlineLine.options().priceScaleId, 'macro-headlineCpi', 'Headline and Core use independent scales')
  assert.deepEqual([...host.querySelectorAll('.macro-metric-axis')].map(button => button.textContent),
    ['USD · Fed Rate (%)', 'USD · Headline CPI m/m (%)', 'USD · Core CPI m/m (%)', 'USD · Payroll (k)', 'USD · Unemployment (%)', 'Speeches / Wildcards'])
  const colorFor = color => { const sample = document.createElement('span'); sample.style.backgroundColor = color; return sample.style.backgroundColor }
  const swatchFor = key => host.querySelector(`[data-macro-axis="${key}"]`).closest('.macro-metric-item').querySelector('.macro-control-color')
  assert.equal(host.querySelectorAll('.macro-control-color').length, 5)
  for (const key of ['rate', 'payrolls', 'unemployment', 'headlineCpi', 'coreCpi'])
    assert.equal(swatchFor(key).style.backgroundColor, colorFor(macro.preferences.series[key].color), `${key}: circle matches the line colour`)
  const headlineEye = host.querySelector('[data-macro-visibility="headlineCpi"]')
  assert.equal(headlineEye.querySelector('[data-eye-slash]').getAttribute('visibility'), 'hidden')
  const beforeEyeBounds = macroPane.priceScale('macro-coreCpi').getVisibleRange()
  await toggleLines(['headlineCpi'])
  assert.equal(headlineEye.getAttribute('aria-pressed'), 'false')
  assert.equal(headlineEye.getAttribute('aria-label'), 'Show Headline CPI m/m (%)')
  assert.equal(headlineEye.querySelector('[data-eye-slash]').getAttribute('visibility'), 'visible')
  assert.equal(headlineLine.data().length, 0); assert.equal(coreLine.data().length, 2, 'The headline eye never hides Core')
  assert.deepEqual(macroPane.priceScale('macro-coreCpi').getVisibleRange(), beforeEyeBounds)
  await React.act(async () => host.querySelector('[data-macro-axis="headlineCpi"]').click()); await render({ macro })
  assert.equal(headlineLine.data().length, 2)
  assert.equal(coreLine.options().priceScaleId, 'macro-coreCpi'); assert.equal(headlineLine.options().priceScaleId, 'right')
  assert.equal(headlineEye.querySelector('[data-eye-slash]').getAttribute('visibility'), 'hidden')
  await selectAxis('rate')
  const initialCpiY = coreLine.priceToCoordinate(0)
  const initialPayrollY = payrollLine.priceToCoordinate(200)
  macroPane.priceScale('right').setVisibleRange({ from: 4, to: 6 }); await paint()
  close(coreLine.priceToCoordinate(0), initialCpiY, 'Resizing policy leaves CPI independent')
  close(payrollLine.priceToCoordinate(200), initialPayrollY, 'Resizing policy leaves payrolls independent')
  await selectAxis('payrolls')
  assert.equal(payrollLine.options().priceScaleId, 'right')
  assert.equal(rateLine.options().priceScaleId, 'macro-rate')
  assert.equal(rateDots.options().priceScaleId, 'macro-rate')
  const unemploymentY = unemploymentLine.priceToCoordinate(4.1)
  macroPane.priceScale('right').setVisibleRange({ from: -200, to: 400 }); await paint()
  const placedPayrollY = payrollLine.priceToCoordinate(200)
  close(unemploymentLine.priceToCoordinate(4.1), unemploymentY, 'Payroll scaling leaves unemployment independent')
  close(coreLine.priceToCoordinate(0), initialCpiY, 'Payroll scaling leaves inflation independent')
  await selectAxis('unemployment')
  assert.equal(unemploymentLine.options().priceScaleId, 'right')
  assert.equal(payrollLine.options().priceScaleId, 'macro-payrolls')
  close(payrollLine.priceToCoordinate(200), placedPayrollY, 'Switching away preserves payroll placement')
  assert.deepEqual(macroPane.priceScale('macro-payrolls').getVisibleRange(), { from: -200, to: 400 })
  assert.equal(unemploymentLine.options().priceFormat.formatter(4.1), '4.10%')
  const unselectedRateY = rateLine.priceToCoordinate(5.25)
  macroPane.priceScale('right').setVisibleRange({ from: 3, to: 5 }); await paint()
  close(rateLine.priceToCoordinate(5.25), unselectedRateY, 'Resizing unemployment leaves policy independent')
  await selectAxis('coreCpi')
  assert.equal(coreLine.options().priceScaleId, 'right'); assert.equal(headlineLine.options().priceScaleId, 'macro-headlineCpi')
  assert.deepEqual(coreLine.data().map(point => point.value), [0, -0.1])
  assert.deepEqual(headlineLine.data().map(point => point.value), [0.2, 0.3])
  const inflationUnemploymentY = unemploymentLine.priceToCoordinate(4.1)
  const independentHeadlineY = headlineLine.priceToCoordinate(0.3)
  macroPane.priceScale('right').setVisibleRange({ from: -1, to: 1 }); await paint()
  close(headlineLine.priceToCoordinate(0.3), independentHeadlineY, 'Scaling Core CPI leaves Headline CPI in place')
  close(unemploymentLine.priceToCoordinate(4.1), inflationUnemploymentY, 'CPI scaling leaves unemployment independent')
  // Bind every family independently while navigating old dates and paging in
  // larger historical outliers. Native overlays must not refit on these reads.
  const fixedRanges = () => Object.fromEntries([
    ['rate', rateLine], ['payrolls', payrollLine], ['unemployment', unemploymentLine], ['coreCpi', coreLine], ['headlineCpi', headlineLine],
  ].map(([axis, line]) => [axis, macroPane.priceScale(line.options().priceScaleId).getVisibleRange()]))
  const originalMacroHeight = macroPane.getHeight(), resizeWindow = chart.timeScale().getVisibleLogicalRange()
  const placement = () => [rateLine, payrollLine, unemploymentLine, coreLine, headlineLine, rateDots]
    .map(line => [line.priceToCoordinate(0), line.priceToCoordinate(1)])
  const originalPlacement = placement()
  let resizeSetData = 0, resizeRangeRestores = 0
  const restoreMethods = macroPane.getSeries().map(line => {
    const original = line.setData.bind(line)
    line.setData = rows => { resizeSetData++; return original(rows) }
    return () => { line.setData = original }
  })
  const originalSetRange = chart.timeScale().setVisibleLogicalRange.bind(chart.timeScale())
  chart.timeScale().setVisibleLogicalRange = range => { resizeRangeRestores++; return originalSetRange(range) }
  for (const height of [200, 90, 240, originalMacroHeight]) {
    macroPane.setHeight(height); await paint()
    placement().forEach((coordinates, index) => coordinates.forEach((value, point) => {
      close(value, originalPlacement[index][point], 'Pane resize preserves vertical position and pixels per unit on every scale')
    }))
    closeRange(chart.timeScale().getVisibleLogicalRange(), resizeWindow, 'Pane resizing preserves horizontal zoom')
    await render({ macro })
  }
  assert.equal(resizeSetData, 0, 'Resize placement saves and React updates never replace release-series data')
  assert.equal(resizeRangeRestores, 0, 'Resize placement saves never restore or re-zoom the shared date axis')
  const divider = macroPane.getHTMLElement().previousElementSibling.lastElementChild.lastElementChild
  chart.priceScale('right').setVisibleRange({ from: 90, to: 110 }); await paint()
  const dividerPriceRange = chart.priceScale('right').getVisibleRange(), dividerDates = chart.timeScale().getVisibleLogicalRange()
  const dividerHeight = macroPane.getHeight(), priceHeight = chart.paneSize(0).height
  const beforeDividerWrites = macroPreferenceWrites
  const dividerMouse = (type, y) => {
    const event = new dom.MouseEvent(type, { bubbles: true, button: 0, buttons: type === 'mouseup' ? 0 : 1, clientX: 100, clientY: y, view: window })
    // happy-dom does not derive page coordinates from client coordinates.
    Object.defineProperties(event, { pageX: { value: 100 }, pageY: { value: y } })
    return event
  }
  const overlayStyles = document.createElement('style')
  overlayStyles.textContent = ['../src/market-data/indicators/macro/macro.css', '../src/inspector/inspector.css']
    .map(file => readFileSync(new URL(file, import.meta.url), 'utf8')).join('\n')
  document.head.append(overlayStyles)
  const markerLayer = document.createElement('div'); markerLayer.className = 'inspector-chart-markers'
  const markerPopup = document.createElement('div'); markerPopup.className = 'inspector-marker-popup'; markerLayer.append(markerPopup)
  chart.chartElement().append(markerLayer)
  const layerOrder = element => Number(getComputedStyle(element).zIndex)
  const macroTooltip = host.querySelector('.macro-release-tooltip'), macroConnector = host.querySelector('.macro-tooltip-connector')
  assert.ok(layerOrder(seriesDrawer) > layerOrder(divider), 'Series sits above the real native resize handle')
  assert.ok(layerOrder(macroTooltip) > layerOrder(markerLayer), 'Release details sit above event icons and their open popup')
  assert.ok(layerOrder(macroConnector) > layerOrder(markerLayer) && layerOrder(macroConnector) < layerOrder(macroTooltip))
  assert.ok(layerOrder(seriesDrawer) > layerOrder(macroTooltip), 'The interactive Series window stays above hover details')
  const drawerWasHidden = seriesDrawer.hidden
  if (drawerWasHidden) { await React.act(async () => seriesDrawerButton.click()); await paint() }
  seriesBody.dispatchEvent(new dom.PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 100, clientY: priceHeight - 2 }))
  seriesBody.dispatchEvent(dividerMouse('mousedown', priceHeight - 2))
  document.documentElement.dispatchEvent(dividerMouse('mousemove', priceHeight - 30))
  document.documentElement.dispatchEvent(dividerMouse('mouseup', priceHeight - 30))
  window.dispatchEvent(new dom.PointerEvent('pointerup')); await paint()
  assert.equal(macroPane.getHeight(), dividerHeight, 'Dragging Series content over a divider cannot resize the MFDI pane')
  if (drawerWasHidden) { await React.act(async () => seriesDrawerButton.click()); await paint() }
  markerLayer.remove(); overlayStyles.remove()
  await React.act(async () => divider.dispatchEvent(new dom.PointerEvent('pointerdown', { bubbles: true, button: 0, clientX: 100, clientY: priceHeight - 2 })))
  divider.dispatchEvent(dividerMouse('mousedown', priceHeight - 2))
  for (const delta of [-10, -20, -30, -40]) {
    window.dispatchEvent(new dom.PointerEvent('pointermove', { clientX: 100, clientY: priceHeight - 2 + delta }))
    document.documentElement.dispatchEvent(dividerMouse('mousemove', priceHeight - 2 + delta))
    await paint()
    assert.deepEqual(chart.priceScale('right').getVisibleRange(), dividerPriceRange, 'Divider grab overlap cannot start price panning')
    closeRange(chart.timeScale().getVisibleLogicalRange(), dividerDates, 'The real divider preserves the date window')
    assert.equal(macroPreferenceWrites, beforeDividerWrites, 'Divider moves do not persist intermediate axis placements')
  }
  assert.notEqual(macroPane.getHeight(), dividerHeight, 'The native divider actually resizes the pane')
  document.documentElement.dispatchEvent(dividerMouse('mouseup', priceHeight - 42))
  window.dispatchEvent(new dom.PointerEvent('pointerup', { clientX: 100, clientY: priceHeight - 42 })); await paint()
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), dividerPriceRange)
  assert.equal(macroPreferenceWrites, beforeDividerWrites + 1, 'Resize persists one final placement')
  assert.equal(resizeSetData, 0, 'The actual divider does not rebuild released or forecast data')
  await render({ macro }); assert.equal(resizeSetData, 0)
  chart.priceScale('right').setAutoScale(true); await paint()
  divider.dispatchEvent(new dom.PointerEvent('pointerdown', { bubbles: true, button: 0 }))
  assert.equal(chart.priceScale('right').options().autoScale, false, 'Automatic fitting is held while grabbing the divider')
  window.dispatchEvent(new dom.PointerEvent('pointercancel')); await paint()
  assert.equal(chart.priceScale('right').options().autoScale, true, 'Cancelling a divider gesture restores the original automatic fitting choice')
  closeRange(chart.timeScale().getVisibleLogicalRange(), dividerDates)
  chart.priceScale('right').setVisibleRange(dividerPriceRange); await paint()
  chart.timeScale().setVisibleLogicalRange = originalSetRange
  restoreMethods.forEach(restore => restore())
  macroPane.setHeight(originalMacroHeight); await paint()
  await selectAxis('rate'); await selectAxis('payrolls')
  placement().forEach((coordinates, index) => coordinates.forEach((value, point) => {
    close(value, originalPlacement[index][point], 'Resized placements survive axis changes')
  }))
  const boundedRanges = fixedRanges()
  const navigateMacro = async range => {
    await React.act(async () => host.querySelector('.market-chart-canvas').dispatchEvent(new dom.WheelEvent('wheel', { bubbles: true })))
    chart.timeScale().setVisibleLogicalRange(range); await paint()
  }
  for (const axis of ['payrolls', 'rate', 'unemployment', 'coreCpi', 'payrolls']) {
    await selectAxis(axis)
    assert.deepEqual(fixedRanges(), boundedRanges, `${axis}: all families retain zoom/position`)
    close(payrollLine.priceToCoordinate(200), placedPayrollY, `${axis}: payroll position remains fixed`)
  }
  await navigateMacro({ from: 15, to: 60 })
  assert.deepEqual(fixedRanges(), boundedRanges, 'Scrolling to older releases never changes vertical bounds')
  await navigateMacro({ from: 30, to: 85 })
  assert.deepEqual(fixedRanges(), boundedRanges, 'Horizontal zoom preserves vertical bounds')
  const historicalWindow = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), macroBars, 3600)
  const olderMacroBars = [...makeBars(macroBars[0].time - 100 * 3600), ...macroBars]
  const earlierRelease = (id, value) => ({ id, time: olderMacroBars[10].time + 1800, releasedAt: (olderMacroBars[10].time + 1800) * 1000, value })
  const normalHistory = macro.history
  macro = { ...macro, history: { ...macro.history,
    payrolls: [earlierRelease('old-payrolls', -20000), ...macro.history.payrolls],
    coreCpi: [earlierRelease('old-cpi', 5), ...macro.history.coreCpi],
  } }
  await render({ bars: olderMacroBars, macro })
  assert.deepEqual(fixedRanges(), boundedRanges, 'History backfill/outliers do not refit any family')
  const backfilledHistory = macro.history
  macro = { ...macro, history: { ...macro.history, payrolls: macro.history.payrolls.map((reading, index, all) => index === all.length - 1 ? { ...reading, value: 50000 } : reading) } }
  await render({ macro })
  assert.deepEqual(fixedRanges(), boundedRanges, 'A corrected actual cannot reset the chosen bounds')
  macro = { ...macro, history: backfilledHistory }; await render({ macro })
  const pagedWindow = captureDateWindow(chart.timeScale().getVisibleLogicalRange(), olderMacroBars, 3600)
  close(pagedWindow.from, historicalWindow.from, 'Backfill preserves the left date')
  close(pagedWindow.to, historicalWindow.to, 'Backfill preserves the right date and horizontal zoom')
  await navigateMacro({ from: 5, to: 80 })
  assert.deepEqual(fixedRanges(), boundedRanges, 'Older outliers stay bounded while scrolled into view')
  const untouchedBounds = { ...boundedRanges }; delete untouchedBounds.payrolls
  await React.act(async () => host.querySelector('[aria-label="Fit MFDI selected axis"]').click()); await paint()
  const refitted = fixedRanges()
  assert.notDeepEqual(refitted.payrolls, boundedRanges.payrolls, 'Fit axis deliberately refits the selected historical data')
  for (const axis of ['rate', 'unemployment', 'coreCpi', 'headlineCpi']) assert.deepEqual(refitted[axis], untouchedBounds[axis], `Fit payrolls preserves ${axis}`)
  await navigateMacro({ from: 125, to: 185 })
  assert.deepEqual(fixedRanges(), refitted, 'The fitted result is bound across subsequent scrolling')
  await selectAxis('coreCpi'); await selectAxis('payrolls')
  assert.deepEqual(fixedRanges(), refitted, 'The fitted result survives axis changes')
  macro = { ...macro, history: normalHistory }
  await render({ bars: macroBars, macro })
  await navigateMacro(rateWindow)
  macroPane.priceScale('right').setAutoScale(true); await paint()
  const nativeRefitted = fixedRanges()
  assert.notDeepEqual(nativeRefitted.payrolls, refitted.payrolls, 'Native double-click auto-fit can replace the selected bounds')
  assert.equal(macroPane.priceScale('right').options().autoScale, false, 'The native fit is bound again after paint')
  const fitAll = host.querySelector('[aria-label="Fit all MFDI axes"]')
  const lockAxes = host.querySelector('[aria-label="Link MFDI axes"]')
  assert.equal(fitAll.previousElementSibling.getAttribute('aria-label'), 'Fit MFDI selected axis')
  assert.equal(fitAll.nextElementSibling, lockAxes, 'Fit selected, Fit all and lock appear in that order')
  for (const line of [rateLine, payrollLine, unemploymentLine, coreLine, headlineLine])
    macroPane.priceScale(line.options().priceScaleId).setVisibleRange({ from: -10000, to: 10000 })
  await paint()
  const selectedBeforeFitAll = macro.preferences.axisTarget
  await React.act(async () => fitAll.click()); await paint()
  const allFitted = fixedRanges()
  for (const axis of ['rate', 'payrolls', 'unemployment', 'coreCpi', 'headlineCpi']) {
    assert.notDeepEqual(allFitted[axis], { from: -10000, to: 10000 }, `${axis}: Fit all replaces its bounds`)
  }
  assert.equal(macro.preferences.axisTarget, selectedBeforeFitAll, 'Fit all preserves the selected axis')
  closeRange(chart.timeScale().getVisibleLogicalRange(), rateWindow, 'Fit all preserves shared dates')
  const flatten = host.querySelector('[aria-label="MFDI lane view"]')
  const priorLaneHeight = macroPane.getHeight(), priorLanePreferences = macro.preferences
  macroPane.setHeight(300); await paint()
  const beforeLaneDates = chart.timeScale().getVisibleLogicalRange(), beforeLaneData = macroPane.getSeries().map(line => line.data())
  laneDots.length = 0
  await React.act(async () => flatten.click()); await paint()
  assert.equal(flatten.getAttribute('aria-pressed'), 'true'); assert.equal(lockAxes.disabled, false)
  for (const notify of nativeClickListeners) notify({ point: { x: 890, y: 1 }, paneIndex: macroPane.paneIndex() })
  await paint()
  assert.equal(lockAxes.getAttribute('aria-pressed'), 'true', 'Blank space restores the group-drag lock in lane view')
  assert.equal(host.querySelectorAll('.macro-metric-axis[aria-pressed="true"]').length, 0, 'Locked Series has no highlighted event')
  laneDots.length = 0
  macro = { ...macro, preferences: { ...macro.preferences, layout: { ...macro.preferences.layout, laneSpacing: 56 } } }; await render({ macro })
  const rowOrder = [...host.querySelectorAll('[data-macro-row]')].map(row => row.dataset.macroRow).filter(key => key !== '__events__')
  const yFor = key => laneDots.find(dot => dot.color === macro.preferences.series[key].color)?.y
  assert.ok(rowOrder.every((key, index) => index === 0 || yFor(key) > yFor(rowOrder[index - 1])), 'The native lane order matches the Series list')
  const firstPositions = rowOrder.map(yFor)
  const releasePointerDot = laneDots.find(dot => dot.color === macro.preferences.series.rate.color && dot.x > 20 && dot.x < 850)
  assert.ok(releasePointerDot)
  await moveMacroPointer(chart.timeScale().timeToCoordinate(macroBars[80].time), releasePointerDot.y)
  const laneTooltip = host.querySelector('[aria-label="MFDI release details"]')
  assert.equal(laneTooltip.hidden, false, 'The lane line shows A/F/P between markers')
  assert.equal(laneTooltip.querySelector('[data-macro-tooltip-field="actual"]').textContent, '5.25%')
  await moveMacroPointer(chart.timeScale().timeToCoordinate(macroBars[80].time), yFor('coreCpi'))
  assert.equal(laneTooltip.hidden, false, 'The visible lane guide is hoverable after its last release dot')
  assert.equal(laneTooltip.querySelector('[data-macro-tooltip-field="actual"]').textContent, '-0.10%')
  await moveMacroPointer(chart.timeScale().timeToCoordinate(macroBars[35].time), yFor('coreCpi'))
  assert.equal(laneTooltip.hidden, true, 'The guide before any release has no active reading')
  await leaveMacroPointer()
  const releasePointer = new dom.PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: releasePointerDot.x, clientY: releasePointerDot.y + macroPane.getHTMLElement().getBoundingClientRect().top })
  macroPane.getHTMLElement().dispatchEvent(releasePointer)
  assert.equal(releasePointer.defaultPrevented, false, 'The group-drag lock preserves native release-marker clicks')
  await React.act(async () => macroPane.getHTMLElement().dispatchEvent(new dom.PointerEvent('pointerdown', { bubbles: true, button: 0, clientY: 100 })))
  await React.act(async () => window.dispatchEvent(new dom.PointerEvent('pointermove', { clientY: 75 }))); await paint()
  laneDots.length = 0
  await React.act(async () => window.dispatchEvent(new dom.PointerEvent('pointerup', { clientY: 75 }))); await paint()
  rowOrder.filter(key => yFor(key) !== undefined).forEach(key => close(yFor(key), firstPositions[rowOrder.indexOf(key)] - 25, 'Chart dragging scrolls every ordered lane together'))
  assert.deepEqual(macroPane.getSeries().map(line => line.data()), beforeLaneData)
  close(chart.timeScale().getVisibleLogicalRange().from, beforeLaneDates.from, 'Lane dragging preserves the left date'); close(chart.timeScale().getVisibleLogicalRange().to, beforeLaneDates.to, 'Lane dragging preserves the right date')
  const { moveMacroRow } = await server.ssrLoadModule('./src/market-data/indicators/macro/macro-layout.ts')
  macro = { ...macro, preferences: moveMacroRow(macro.preferences, 'payrolls', 'policy', 'rate') }
  laneDots.length = 0; await render({ macro })
  assert.ok(yFor('payrolls') < yFor('rate'), 'Reordering Series also reorders the actual native plot')
  macro = { ...macro, preferences: { ...priorLanePreferences, layout: { ...priorLanePreferences.layout, laneMode: false, linked: false } } }
  await render({ macro }); macroPane.setHeight(priorLaneHeight); await paint()
  assert.equal(lockAxes.disabled, false)
  await React.act(async () => lockAxes.click()); await paint()
  const nativeNavigation = structuredClone({ handleScale: chart.options().handleScale, handleScroll: chart.options().handleScroll })
  const paneElement = macroPane.getHTMLElement()
  const wheel = new dom.WheelEvent('wheel', { bubbles: true, cancelable: true })
  paneElement.dispatchEvent(wheel)
  assert.equal(wheel.defaultPrevented, false, 'Linked MFDI gestures remain enabled')
  const groupedPlacement = placement()
  for (const kind of ['pan', 'zoom']) {
    const before = placement(), range = macroPane.priceScale('right').getVisibleRange(), span = range.to - range.from
    const next = kind === 'pan' ? { from: range.from + span / 5, to: range.to + span / 5 }
      : { from: range.from + span / 5, to: range.to - span / 5 }
    macroPane.priceScale('right').setVisibleRange(next); await paint()
    const after = placement(), source = 1 // Payroll is the selected right axis.
    const zoom = (after[source][1] - after[source][0]) / (before[source][1] - before[source][0])
    const shift = after[source][0] - before[source][0] * zoom
    assert.ok(Math.abs(zoom - 1) > 1e-5 || Math.abs(shift) > 1, 'The selected scale actually moves')
    after.forEach((coordinates, index) => coordinates.forEach((value, point) => {
      close(value, before[index][point] * zoom + shift, `${kind}: every scale receives the same screen transform`)
    }))
  }
  assert.notDeepEqual(placement(), groupedPlacement)
  assert.deepEqual({ handleScale: chart.options().handleScale, handleScroll: chart.options().handleScroll }, nativeNavigation)
  await React.act(async () => fitAll.click()); await paint()
  const selectedReleasesBeforeLink = inspectedReleases.length
  await hoverDot(); await fireDotClick(rateDots, 0)
  assert.equal(host.querySelector('[aria-label="MFDI release details"]').hidden, false, 'Hover works with linked axes')
  assert.equal(inspectedReleases.length, selectedReleasesBeforeLink + 1, 'Release selection works with linked axes')
  await hoverDot(rateDots, 0, { point: undefined })
  await React.act(async () => lockAxes.click()); await paint()
  assert.equal(lockAxes.getAttribute('aria-pressed'), 'false')
  assert.equal(host.querySelectorAll('.macro-metric-axis[aria-pressed="true"]').length, 1, 'Unlinking restores individual selection')
  for (const [axis, line] of [['rate', rateLine], ['payrolls', payrollLine], ['unemployment', unemploymentLine], ['coreCpi', coreLine], ['headlineCpi', headlineLine]])
    macroPane.priceScale(line.options().priceScaleId).setVisibleRange(nativeRefitted[axis])
  await paint()
  const beforeVisibility = fixedRanges()
  assert.match(host.querySelector('.macro-readout').textContent, /200k.*Released.*Unemployment 4.10%/)
  const coreValues = coreLine.data(), payrollValues = payrollLine.data()
  macro = { ...macro, preferences: { ...macro.preferences, series: { ...macro.preferences.series,
    coreCpi: { ...macro.preferences.series.coreCpi, color: '#123456', lineWidth: 4, pointsVisible: false },
    payrolls: { ...macro.preferences.series.payrolls, lineWidth: 3, pointsVisible: false } } } }
  await render({ macro })
  assert.equal(coreLine.options().color, '#123456'); assert.equal(coreLine.options().lineWidth, 4)
  assert.equal(swatchFor('coreCpi').style.backgroundColor, colorFor('#123456'), 'The circle follows Style changes')
  assert.equal(coreLine.options().pointMarkersVisible, false)
  assert.equal(payrollLine.options().lineWidth, 3); assert.equal(payrollLine.options().pointMarkersVisible, false)
  assert.deepEqual(coreLine.data(), coreValues); assert.deepEqual(payrollLine.data(), payrollValues)
  await selectAxis('coreCpi')
  await toggleLines(['coreCpi', 'headlineCpi'])
  assert.equal(coreLine.data().length, 0); assert.equal(headlineLine.data().length, 0)
  assert.ok([rateLine, payrollLine, unemploymentLine].every(line => line.data().length > 0), 'Hiding inflation preserves the other categories')
  assert.equal(rateLine.options().priceScaleId, 'right', 'Hiding the active scale automatically selects a visible scale')
  await toggleLines(['rate'])
  assert.equal(rateLine.data().length, 0); assert.equal(rateDots.data().length, 0)
  assert.ok(payrollLine.data().length > 0)
  await toggleLines(['payrolls', 'unemployment'])
  assert.ok(macroPane.getSeries().every(series => series.data().length === 0))
  assert.match(host.querySelector('.macro-note').textContent, /All numerical series hidden/)
  assert.equal(host.querySelectorAll('[data-macro-row]').length, 6, 'Numerical rows and the shared text-event row survive hidden data')
  assert.equal(host.querySelectorAll('.macro-controls select').length, 0, 'The chips replace the axis dropdown')
  await selectAxis('coreCpi')
  assert.equal(macro.preferences.series.coreCpi.visible, true)
  assert.equal(macro.preferences.series.rate.visible, false)
  assert.ok(coreLine.data().length > 0 && headlineLine.data().length === 0, 'Selecting Core reveals only Core, preserving the hidden Headline sibling')
  await toggleLines(['headlineCpi'])
  await toggleLines(['payrolls', 'unemployment']); await toggleLines(['rate'])
  assert.equal(host.querySelectorAll('.macro-readout .macro-field').length, 5)
  assert.deepEqual(fixedRanges(), beforeVisibility, 'Individual eyes preserve every axis range')
  closeRange(chart.timeScale().getVisibleLogicalRange(), rateWindow, 'Overlay toggles/axes preserve shared dates')
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), ratePriceRange, 'Macro axes never alter price scaling')
  await render({ macro: { ...macro, enabled: false } })
  assert.equal(chart.panes().length, 3)
  assert.equal(host.querySelector('.macro-legend'), null)
  await render({ macro })
  assert.equal(chart.panes().length, 4)
  const sharedDrawerAcrossPairs = host.querySelector('.macro-series-drawer'), sharedRowsAcrossPairs = [...host.querySelectorAll('[data-macro-row]')]
  await React.act(async () => host.querySelector('button[aria-label="MFDI series drawer"]').click()); await paint()
  const sharedLinkAcrossPairs = host.querySelector('.macro-lock-button[aria-pressed]').getAttribute('aria-pressed')
  await render({ symbol: 'EURUSD', fitContentKey: 'EURUSD:H1' })
  assert.equal(chart.panes().length, 4, 'MFDI is available on FX pairs as well as indices')
  assert.equal(host.querySelector('.macro-series-drawer'), sharedDrawerAcrossPairs, 'Pair changes keep the existing MFDI pane and popover')
  assert.equal(sharedDrawerAcrossPairs.hidden, false, 'An open popover stays open when changing pairs')
  assert.deepEqual([...host.querySelectorAll('[data-macro-row]')], sharedRowsAcrossPairs, 'Pair changes preserve the event controls')
  assert.equal(host.querySelector('.macro-lock-button[aria-pressed]').getAttribute('aria-pressed'), sharedLinkAcrossPairs)
  assert.ok(host.querySelector('.macro-legend'))
  const originalMacro = macro
  macro = { ...macro, preferences: { ...defaultMacroPreferences, enabled: true, currencies: [], eventsByCurrency: {} }, history: {}, status: '' }
  await render({ macro })
  assert.equal(host.querySelectorAll('[data-macro-row]').length, 1, 'An empty numerical setup retains the global Speeches / Wildcards control')
  assert.ok([...host.querySelectorAll('[data-macro-all]:not([data-macro-all="visibility"])')].every(button => button.disabled), 'F and N are disabled without numerical events')
  assert.equal(host.querySelector('[data-macro-all="visibility"]').disabled, false, 'All-series visibility still controls the shared text row')
  assert.match(host.querySelector('.macro-note').textContent, /No numerical events selected/)
  assert.ok(chart.panes().at(-1).getSeries().every(line => line.data().length === 0))
  const { macroCatalog } = await server.ssrLoadModule('./src/market-data/indicators/macro/macro-catalog.ts')
  const dynamicKey = Object.keys(macroCatalog).find(key => macroCatalog[key].currency === 'EUR')
  const dynamicPreferences = setMacroEvents({ ...macro.preferences, activeCurrency: 'EUR' }, 'EUR', [dynamicKey])
  dynamicPreferences.series[dynamicKey] = { ...dynamicPreferences.series[dynamicKey], numbersVisible: true }
  const dynamicReading = { ...monthly('eur-reading', 65, 0.3), currency: 'EUR', unit: 1, digits: 2, forecast: 0.2, previous: 0.1 }
  macro = { ...macro, preferences: dynamicPreferences, history: { [dynamicKey]: [dynamicReading] } }
  const dynamicWindow = chart.timeScale().getVisibleLogicalRange()
  await render({ macro })
  assert.equal(host.querySelectorAll('[data-macro-row]').length, 2)
  assert.equal(host.querySelector('[data-macro-axis]').dataset.macroAxis, dynamicKey)
  const dynamicLine = chart.panes().at(-1).getSeries().find(line => line.data().length)
  assert.equal(dynamicLine.data()[0].value, 0.3, 'Dynamically added events reach native plotted series')
  assert.equal(dynamicLine.options().priceFormat.formatter(0.3), '0.30%')
  closeRange(chart.timeScale().getVisibleLogicalRange(), dynamicWindow, 'Changing selected currencies preserves shared dates')
  assert.equal(host.querySelector('.macro-note').hidden, true, 'Successful charts have no static source/status text')
  await React.act(async () => { for (const listener of nativeCrosshairListeners) listener({
    point: { x: chart.timeScale().timeToCoordinate(dynamicLine.data()[0].time), y: dynamicLine.priceToCoordinate(0.3) },
    time: dynamicLine.data()[0].time, paneIndex: chart.panes().length - 1, seriesData: new Map(), hoveredInfo: { series: dynamicLine },
  }) }); await paint()
  const dynamicCard = host.querySelector('[aria-label="MFDI release details"]')
  assert.equal(dynamicCard.hidden, false, 'Non-Fed events have release cards even when Fed is not selected')
  assert.deepEqual([...dynamicCard.querySelectorAll('td')].map(node => node.textContent), ['0.30%', '0.20%', '0.10%'])
  await fireDotClick(dynamicLine, 0, { paneIndex: chart.panes().length - 1 })
  assert.equal(inspectedReleases.at(-1).currency, 'EUR', 'Dynamic dots retain currency for Inspector selection')
  macro = originalMacro
  const macroH4 = macroBars.map((bar, i) => ({ ...bar, time: macroBars[0].time + i * 14400 }))
  await render({ symbol: 'USDX', fitContentKey: 'USDX:H4', timeframe: 'H4', bars: macroH4,
    rsi: { ...defaultRsiPreferences, enabled: false }, volume: { ...defaultVolumePreferences, enabled: false } })
  assert.equal(chart.panes().length, 2)
  assert.ok(macroH4.every((bar, index) => chart.timeScale().timeToIndex(bar.time) === index), 'Timeframe changes leave no H1 indicator timestamps')
  await render({ macro: { ...macro, history: { rate: [], payrolls: [], unemployment: [], coreCpi: [], headlineCpi: [] }, status: 'Loading macro releases…' } })
  assert.ok(chart.panes()[1].getSeries().every(series => series.data().length === 0))
  assert.match(host.querySelector('.macro-legend').textContent, /Loading macro releases/)
  await render({ bars: [], macro })
  assert.ok(chart.panes()[1].getSeries().every(series => series.data().length === 0))
  // Serialize the real native scale, remove the entire chart, then restore from storage.
  const { saveMacroPreferences: saveRefreshMacro, readMacroPreferences: readRefreshMacro } = await server.ssrLoadModule('./src/market-data/indicators/macro/macro-preferences.ts')
  macro = { ...originalMacro, preferences: { ...selectMacroMetric(originalMacro.preferences, 'payrolls'), layout: { ...originalMacro.preferences.layout, laneMode: false, linked: false, categoryTarget: undefined } } }
  await render({ bars: macroBars, symbol: 'USDX', timeframe: 'H1', fitContentKey: 'USDX:H1', macro })
  const refreshPane = () => chart.panes().at(-1)
  refreshPane().priceScale('right').setVisibleRange({ from: -333, to: 777 }); await paint()
  const refreshPayroll = () => refreshPane().getSeries().find(line => line.options().priceScaleId === 'right')
  const savedCoordinates = [0, 200].map(value => refreshPayroll().priceToCoordinate(value))
  assert.ok(macro.preferences.layout.axisPlacements.payrolls, 'Native gestures reach persistent preferences')
  await React.act(async () => dom.dispatchEvent(new dom.Event('pagehide')))
  assert.equal(macro.preferences.layout.axisPlacements.payrolls.from, -333, 'Refresh exit captures even a native scale change that has not triggered an overlay paint')
  saveRefreshMacro(macro.preferences)
  const coldPreferences = readRefreshMacro()
  await React.act(async () => root.render(null)); await paint()
  macro = { ...macro, preferences: coldPreferences }
  await render({ macro })
  ;[0, 200].forEach((value, index) => close(refreshPayroll().priceToCoordinate(value), savedCoordinates[index], 'A cold chart mount restores numerical pixels per unit and vertical placement'))
  assert.equal(refreshPayroll().options().color, coldPreferences.series.payrolls.color)
  const refreshDates = chart.timeScale().getVisibleLogicalRange()
  const stableWrites = macroPreferenceWrites
  for (let i = 0; i < 3; i++) await paint()
  assert.equal(macroPreferenceWrites, stableWrites, 'Unchanged native bounds do not repeatedly save or rebuild preferences')
  closeRange(chart.timeScale().getVisibleLogicalRange(), refreshDates, 'Reloading settings never changes candle dates')
  console.log('✓ MFDI working settings: real native bounds, pixel placement and colours survive complete chart removal without refitting or idle writes')
  console.log('✓ MFDI real chart: five overlaid lines/dots, independent eye controls/five axes, linked pan/zoom, separate CPI scales, raw release points, hidden/empty data, dates, Volume/RSI and scope cleanup')
  await React.act(async () => root.render(null)); await paint()
  await React.act(async () => root.render(React.createElement(React.StrictMode, null, React.createElement(MarketCandlestickChart, { ...props, bars: macroBars, macro, volume }))))
  await paint(); assert.equal(host.querySelectorAll('.volume-legend').length, 1)
  assert.equal(host.querySelectorAll('.macro-legend').length, 1, 'StrictMode leaves one MFDI pane and legend')
  console.log('✓ Volume real chart: raw/relative/native pane order, independent toggles, live volume-only updates, scope reset, settings and StrictMode cleanup')
  console.log('✓ RSI real chart: native panes/scale/time/crosshair, resize and gesture isolation, live/history/scope updates, style/empty/toggle, dialog drafts/validation/focus and StrictMode cleanup')

  props = fixedMaBase
  const fixedStart = 1_699_999_200
  const fixedCount = 1500
  const sourceM1 = Array.from({ length: fixedCount }, (_, index) => {
    const close = 100 + index / 100 + Math.sin(index / 11) * 3
    return { time: fixedStart + 60 * index, open: close, high: close + 1, low: close - 1, close }
  })
  const sourceH1 = Array.from({ length: 25 }, (_, index) => ({
    time: fixedStart + index * 3600, open: 101, high: 130, low: 99, close: 101 + index,
  }))
  const displayBars = (step, first, count) => Array.from({ length: count }, (_, index) => ({
    time: fixedStart + first * 60 + index * step, open: 100, high: 106, low: 94, close: 101,
  }))
  const m15 = displayBars(900, 900, 32)
  const fixedColor = '#207a68'
  const fixedEma = { ...ma.lines[1], color: fixedColor, timeframe: 'M1', length: 800 }
  const fixed = { enabled: true, lines: [fixedEma, { ...ma.lines[0], timeframe: 'M1' }] }
  const requests = []
  const previousFetch = globalThis.fetch, previousNow = Date.now
  const { setInterval: scheduleInterval, clearInterval: cancelInterval } = dom
  let refreshFixed
  dom.setInterval = (callback, delay, ...args) => {
    if (callback.name !== 'refresh' || delay !== 1000) return scheduleInterval(callback, delay, ...args)
    refreshFixed = callback
    return -1
  }
  dom.clearInterval = timer => { if (timer !== -1) cancelInterval(timer) }
  const fixedLine = () => chart.panes()[0].getSeries().find(series => series.options().color === fixedColor)
  const reference = sourceM1.slice(0, 800).reduce((total, point) => total + point.close, 0) / 800
  const referenceByClose = new Map([[sourceM1[799].time + 60, reference]])
  let value = reference
  for (const point of sourceM1.slice(800)) {
    value += (point.close - value) * 2 / 801
    referenceByClose.set(point.time + 60, value)
  }
  bridge = { connected: true, generation: 5, brokerId: null, brokerOffsetSeconds: 0, terminalId: 'fixture-terminal' }
  let observed = m15.at(-1).time + 7 * 60 + 10
  Date.now = () => observed * 1000
  globalThis.fetch = async (url, options) => {
    const request = new URL(url, document.URL)
    if (request.pathname !== '/api/v1/technical/candles') return previousFetch(url, options)
    const { symbol, timeframe, before, count } = Object.fromEntries(request.searchParams)
    requests.push({ symbol, timeframe, before: Number(before), count: Number(count), terminal: options.headers['X-Fyodor-Terminal'] })
    const eligible = (timeframe === 'M1' ? sourceM1 : sourceH1).filter(bar => bar.time < Number(before))
    return new Response(JSON.stringify({ symbol, timeframe, source_generation: bridge.generation,
      bars: eligible.slice(-Number(count)), has_older: eligible.length > Number(count) }))
  }
  try {
    await render({ bars: m15, fitContentKey: 'EURUSD:M15', timeframe: 'M15', ma: fixed })
    assert.ok(fixedLine().data().length)
    assert.ok(requests.length > 0 && requests.every(request => request.symbol === 'EURUSD' && request.timeframe === 'M1' &&
      request.count >= 800 && request.terminal === 'fixture-terminal'))
    assert.equal(new Set(requests.map(request => request.before)).size, requests.length, 'Two fixed lines share one M1 history window')
    assert.ok(fixedLine().data().every(point => m15.some(candle => candle.time === point.time)), 'Fixed M1 adds no slots to the M15 axis')
    const target = fixedLine().data().at(-1)
    close(target.value, referenceByClose.get(observed - 10), 'Live M15 shows the EMA 800 at the last completed M1 close')
    const historical = fixedLine().data().at(-2)
    close(historical.value, referenceByClose.get(historical.time + 900), 'Completed M15 samples the fixed EMA at its close')
    observed += 60
    await React.act(async () => refreshFixed())
    await paint(undefined, 4)
    close(fixedLine().data().at(-1).value, referenceByClose.get(observed - 10), 'The next M1 close updates the forming M15 candle')

    const rewind = m15.slice(0, 19), cutoff = rewind.at(-1).time + 185
    await render({ bars: rewind, replayEnd: cutoff })
    assert.equal(fixedLine().data().at(-1).time, rewind.at(-1).time)
    close(fixedLine().data().at(-1).value, referenceByClose.get(cutoff - 5), 'Replay excludes source candles that close after its cutoff')

    const m5 = displayBars(300, 1040, 45)
    observed = m5.at(-1).time + 160
    await render({ bars: m5, replayEnd: null, fitContentKey: 'EURUSD:M5', timeframe: 'M5' })
    assert.ok(fixedLine().data().every(point => m5.some(candle => candle.time === point.time)))
    close(fixedLine().data().at(-1).value, referenceByClose.get(observed - 40), 'Switching the chart to M5 keeps the EMA on M1')
    const higher = { enabled: true, lines: [{ ...ma.lines[0], color: fixedColor, timeframe: 'H1', length: 1 }] }
    await render({ ma: higher })
    assert.equal(fixedLine().options().lineType, library.LineType.WithSteps)
    for (const point of fixedLine().data()) {
      const through = Math.min(observed, point.time + 300)
      const expected = sourceH1.findLast(source => source.time + 3600 <= through)
      close(point.value, expected.close, 'Fixed H1 holds the last completed H1 value across M5 candles')
    }
  } finally {
    bridge = null
    Date.now = previousNow
    globalThis.fetch = previousFetch
    dom.setInterval = scheduleInterval
    dom.clearInterval = cancelInterval
  }
  console.log('✓ Fixed MA chart: shared M1 warmup, EMA 800 on M15 and M5, replay cutoff and held H1 values')
} catch (error) {
  console.error(error)
  throw error
} finally {
  await React.act(async () => { root.unmount(); dialogRoot.unmount() })
  assert.equal(frames.size, 0, 'Chart removal cancels native and indicator frames')
  assert.equal(nativeClickListeners.size, 0, 'Removing panes and overlays removes every click listener')
  assert.equal(nativeCrosshairListeners.size, 0, 'Removing panes removes every crosshair listener')
  await server.close(); await dom.happyDOM.close()
  for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
}
