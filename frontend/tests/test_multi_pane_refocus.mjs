import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { Window } from 'happy-dom'
import { createServer } from 'vite'

const dom = new Window({ url: 'http://localhost:5173' })
const globals = { window: dom, document: dom.document, HTMLElement: dom.HTMLElement, Node: dom.Node,
  navigator: dom.navigator, location: dom.location, ResizeObserver: dom.ResizeObserver, getComputedStyle: dom.getComputedStyle.bind(dom) }
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, value })
const frames = new Map()
let sequence = 0
window.requestAnimationFrame = fn => { frames.set(++sequence, fn); return sequence }
window.cancelAnimationFrame = id => frames.delete(id)
dom.HTMLCanvasElement.prototype.getContext = function () {
  return new Proxy({ canvas: this, measureText: text => ({ width: String(text).length * 7, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 3 }) },
    { get: (target, key) => target[key] ?? (() => {}), set: (target, key, value) => { target[key] = value; return true } })
}
function settle() {
  for (let pass = 0; frames.size && pass < 16; pass++) {
    const pending = [...frames.values()]
    frames.clear()
    for (const callback of pending) callback(performance.now())
  }
  assert.equal(frames.size, 0)
}
function equalWithin(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) < 0.001, `${label}: ${actual} vs ${expected}`)
}

const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true, hmr: false } })
const charts = []
try {
  const { createChart, CandlestickSeries } = await import('../node_modules/lightweight-charts/dist/lightweight-charts.development.mjs')
  const { commonClosedPrices, createSharedChartTimeline, candlesOnSharedTimeline } = await server.ssrLoadModule('./src/market-data/candlestick-chart/multi-pane-refocus.ts')
  const { captureMatchedPriceZoom, projectMatchedPriceZoom, readPriceViewport, translatePriceRange } =
    await server.ssrLoadModule('./src/market-data/candlestick-chart/chart-price-viewport.ts')
  const { captureDateWindow, projectDateWindow } = await server.ssrLoadModule('./src/market-data/candlestick-chart/chart-viewport.ts')
  const { drawingCoordinates, setChartDrawingTimeline } = await server.ssrLoadModule('./src/market-data/chart-drawings/drawing-coordinates.ts')

  const step = 1800
  const timeAt = slot => 1791950400 + step * slot
  const bases = [105, 695.5, 1.05, 1036.2, 104.34, 99364]
  const panes = bases.map((base, i) => Array.from({ length: 72 }, (_, slot) => slot).filter(slot =>
    slot !== 18 && slot !== 19 && (slot < 65 ? slot === 60 || (slot + i) % 7 !== 0 : slot !== 65 + i))
    .map(slot => {
      const close = base * (1 + slot / 5000)
      return { time: timeAt(slot), open: close * 0.9995, high: close * 1.001, low: close * 0.999, close }
    }))
  const mergeTimeline = createSharedChartTimeline()
  const timeline = mergeTimeline(panes)
  assert.equal(timeline.length, 70, 'Preserve every traded slot and collapse the session gap shared by all six panes')
  const changedQuotes = panes.map(bars => [...bars.slice(0, -1), { ...bars.at(-1), close: bars.at(-1).close * 1.001 }])
  assert.equal(mergeTimeline(changedQuotes), timeline, 'Quote changes keep the same timeline')
  const sameUnion = [panes[0].filter(bar => bar.time !== timeAt(45)), ...panes.slice(1)]
  assert.equal(mergeTimeline(sameUnion), timeline, 'A gap change in one pane keeps the timeline when others still trade the slot')
  const window = { from: timeAt(10) + 0.3 * step, to: timeAt(67) + 0.6 * step }
  const cutoff = timeAt(66)
  const references = commonClosedPrices(panes, window, step, cutoff)
  assert.deepEqual(references, panes.map(bars => bars.find(bar => bar.time === timeAt(64)).close),
    'Use the most recent common candle that was closed at the cutoff')
  assert.equal(commonClosedPrices(panes, { from: timeAt(65) + 30, to: timeAt(67) }, step, cutoff), undefined)
  assert.deepEqual(candlesOnSharedTimeline(timeline, panes[0], false).find(bar => bar.time === timeAt(65)), { time: timeAt(65) })
  assert.equal(candlesOnSharedTimeline(timeline, panes[0], false).filter(bar => bar.close !== undefined).length, panes[0].length)

  for (const [i, bars] of panes.entries()) {
    const host = document.createElement('div')
    document.body.append(host)
    const chart = createChart(host, { width: 630, height: 410 - i * 9, autoSize: false,
      layout: { colorParsers: [color => /^#[\da-f]{6}$/i.test(color) ? [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16)).concat(1) : null] },
      rightPriceScale: { scaleMargins: { top: 0.1 + i * 0.02, bottom: 0.2 - i * 0.018 } },
      timeScale: { minBarSpacing: 0.001 } })
    const series = chart.addSeries(CandlestickSeries, { priceFormat: { type: 'price', precision: i === 2 ? 5 : 2, minMove: i === 2 ? 0.00001 : 0.01 } })
    series.setData(bars)
    chart.timeScale().setVisibleLogicalRange(projectDateWindow(window, bars, step))
    charts.push({ chart, series, bars })
  }
  settle()
  const source = charts[0]
  const pointBefore = source.chart.timeScale().timeToCoordinate(timeAt(47))
  assert.ok(charts.some(({ chart }) => Math.abs(chart.timeScale().timeToCoordinate(timeAt(47)) - pointBefore) > 1),
    'Matching date edges alone leaves different positions for shared timestamps')
  const priceViewport = ({ chart, series }) =>
    readPriceViewport(chart.priceScale('right').getVisibleRange(), chart.paneSize(0).height, price => series.priceToCoordinate(price))
  const expected = captureMatchedPriceZoom(priceViewport(source), references[0])
  for (const { chart, series, bars } of charts) {
    setChartDrawingTimeline(chart, timeline)
    series.setData(candlesOnSharedTimeline(timeline, bars, false))
    chart.timeScale().setVisibleLogicalRange(projectDateWindow(window, timeline, step))
  }
  settle()
  for (const [i, pane] of charts.entries())
    pane.chart.priceScale('right').setVisibleRange(projectMatchedPriceZoom(expected, priceViewport(pane), references[i]))
  settle()
  const gutter = Math.max(...charts.map(({ chart }) => chart.priceScale('right').width()))
  for (const { chart } of charts) {
    chart.applyOptions({ rightPriceScale: { minimumWidth: gutter } })
    chart.timeScale().setVisibleLogicalRange(projectDateWindow(window, timeline, step))
  }
  settle()
  const sourceScale = source.chart.timeScale()
  for (const [i, { chart, series, bars }] of charts.entries()) {
    const scale = chart.timeScale()
    const { from, to } = captureDateWindow(scale.getVisibleLogicalRange(), timeline, step)
    equalWithin(from, window.from, 'Exact left date edge')
    equalWithin(to, window.to, 'Exact right date edge')
    assert.equal(scale.width(), sourceScale.width(), 'Equal plot width despite different price label widths')
    for (const slot of [12, 18.5, 23, 33, 47, 56, 66]) {
      const x = drawingCoordinates(chart, series, bars, 'M30').timeToX(timeAt(slot))
      equalWithin(x, drawingCoordinates(source.chart, source.series, source.bars, 'M30').timeToX(timeAt(slot)), 'Shared x coordinate')
      if (Number.isInteger(slot)) {
        const nativeX = scale.timeToCoordinate(timeAt(slot))
        assert.notEqual(nativeX, null)
        equalWithin(nativeX, x, 'Native candle and drawing x coordinates agree across missing slots')
      }
    }
    const anchorY = series.priceToCoordinate(references[i])
    equalWithin(anchorY / chart.paneSize(0).height, expected.anchorFraction, 'Common reference height')
    equalWithin(anchorY - series.priceToCoordinate(references[i] * 1.01), expected.pixelsPerPercent, 'Identical percent zoom')
  }
  const trackedBar = source.bars.at(-1)
  const trackedY = source.series.priceToCoordinate(trackedBar.close)
  const priceScale = source.chart.priceScale('right')
  const trackedRange = priceScale.getVisibleRange()
  const nextClose = trackedBar.close + 3
  source.series.update({ ...trackedBar, close: nextClose, high: nextClose })
  priceScale.setVisibleRange(translatePriceRange(trackedRange, nextClose - trackedBar.close))
  settle()
  equalWithin(source.series.priceToCoordinate(nextClose), trackedY, 'The translated price range pins the close on the native chart')
  console.log('Six native charts agree on date coordinates and percentage-per-pixel zoom, and price translation pins the close.')
} finally {
  for (const { chart } of charts) chart.remove()
  await server.close()
  await dom.happyDOM.close()
}
