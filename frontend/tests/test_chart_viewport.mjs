import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { createServer } from 'vite'
import { Window } from 'happy-dom'

// Production chart + MT5 paging hook. Only transport and canvas are fixtures.
const dom = new Window({ url: 'http://localhost:5173' })
const globals = { window: dom, document: dom.document, HTMLElement: dom.HTMLElement, Node: dom.Node,
  navigator: dom.navigator, getComputedStyle: dom.getComputedStyle.bind(dom), localStorage: dom.localStorage, IS_REACT_ACT_ENVIRONMENT: true }
const keys = [...Object.keys(globals), 'fetch', '__viewportChart']
const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
let id = 0, fitted = 0, autoscaled = 0, range = null, plotted = [], future = []
let priceRange = null, priceAutoScale = true
let dailyCloses = [], watch = []
let futureSets = 0, futureUpdates = 0
const timers = new Map(), listeners = new Set(), requests = []
dom.setTimeout = (fn, delay) => { timers.set(++id, { fn, delay }); return id }; dom.clearTimeout = id => timers.delete(id)
const emit = next => { range = next; for (const fn of listeners) fn(next) }
const scale = {
  width: () => 900, height: () => 24,
  getVisibleLogicalRange: () => range, setVisibleLogicalRange: next => {
    if (next.from === 0 && next.to === plotted.length + 7) fitted++
    emit(next)
  },
  getVisibleRange: () => null, fitContent: () => { fitted++; emit({ from: 0, to: plotted.length + 2 }) },
  subscribeVisibleLogicalRangeChange: fn => listeners.add(fn), unsubscribeVisibleLogicalRangeChange: fn => listeners.delete(fn),
}
const series = { applyOptions() {}, attachPrimitive() {}, detachPrimitive() {}, setData(bars) { plotted = bars; emit(bars.length ? { from: 0, to: bars.length } : null) }, update(bar) { plotted = [...plotted.slice(0, -1), bar] },
  priceToCoordinate: price => priceRange ? (priceRange.to - price) / (priceRange.to - priceRange.from) * 400 : null,
  coordinateToPrice: y => priceRange ? priceRange.to - (priceRange.to - priceRange.from) * y / 400 : null }
const futureSeries = { setData(rows) { futureSets++; future = rows }, update(row) { futureUpdates++; future = [...future, row] },
  applyOptions() {}, attachPrimitive() {}, detachPrimitive() {}, createPriceLine() {}, removePriceLine() {} }
const dailyLine = { setData(rows) { dailyCloses = rows }, applyOptions() {} }
globalThis.__viewportChart = { addSeries: (definition, options) => definition.type === 'line'
  ? (options.lineVisible === false ? futureSeries : dailyLine) : series,
  removeSeries(item) { if (item === dailyLine) dailyCloses = [] },
  chartElement: () => document.querySelector('.market-chart-canvas'), panes: () => [{ getHTMLElement: () => null }],
  options: () => ({ leftPriceScale: { visible: false } }), timeScale: () => scale, paneSize: () => ({ height: 400 }),
  priceScale: () => ({ width: () => 0, getVisibleRange: () => priceRange, options: () => ({ autoScale: priceAutoScale }),
    applyOptions: ({ autoScale }) => { autoscaled++; priceAutoScale = autoScale ?? priceAutoScale },
    setVisibleRange: next => { priceAutoScale = false; priceRange = next } }), applyOptions() {}, remove() {} }
const server = await createServer({ root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), server: { middlewareMode: true, hmr: false },
  ssr: { noExternal: ['lightweight-charts'] }, plugins: [{ name: 'viewport-canvas', enforce: 'pre',
    resolveId(source) { if (source === 'lightweight-charts') return '\0viewport-canvas' },
    load(id) { if (id === '\0viewport-canvas') return `export const CandlestickSeries={type:'candle'}, LineSeries={type:'line'}, ColorType={Solid:'solid'}, CrosshairMode={Normal:0}, TickMarkType={}; export const createChart=()=>globalThis.__viewportChart;` },
  }] })
globalThis.fetch = (url, options = {}) => {
  if (String(url).includes('/market-watch')) return Promise.resolve({ ok: true, json: async () => ({ symbols: watch }) })
  if (String(url).startsWith('/storage-api/')) return Promise.resolve({ ok: false })
  return new Promise(resolve => requests.push({ url: String(url), signal: options.signal, resolve }))
}
const { createRoot } = await import('react-dom/client')
const container = document.createElement('div'); document.body.appendChild(container)
const root = createRoot(container)
const pan = next => React.act(() => {
  container.querySelector('.market-chart-canvas').dispatchEvent(new dom.Event('wheel', { bubbles: true }))
  emit(next)
})
const bars = times => times.map(time => ({ time, open: 1, high: 2, low: .5, close: 1.5 }))
const base = 1700000000
const make = (...hours) => bars(hours.map(h => base + h * 3600))
const pending = () => requests.filter(r => !r.done && !r.signal.aborted)
async function reply(request, rows, hasOlder = false, ok = true, nextBefore = null) {
  assert.ok(request); request.done = true
  const params = new URL(request.url, 'http://localhost').searchParams
  await React.act(async () => request.resolve({ ok, status: ok ? 200 : 503, json: async () => ({ symbol: params.get('symbol'), timeframe: params.get('timeframe'),
    bars: rows, start_pos: Number(params.get('start_pos')), next_start_pos: nextBefore ? 0 : Number(params.get('start_pos')) + rows.length,
    has_older: hasOlder, next_before: nextBefore, source_generation: 1 }) }))
}
try {
  const { captureDateWindow, projectDateWindow } = await server.ssrLoadModule('./src/market-data/candlestick-chart/chart-viewport.ts')
  const saved = captureDateWindow({ from: .5, to: 5.5 }, make(0, 1, 5, 6), 3600)
  assert.deepEqual(saved, { from: base, to: base + 9 * 3600 }, 'Outer candle edges and future whitespace retained around session gaps')
  assert.deepEqual(projectDateWindow(saved, make(-1, 0, 1, 5, 6), 3600), { from: 1.5, to: 6.5 })
  assert.equal(captureDateWindow(null, [], 3600), null)
  const { MarketCandlestickChart } = await server.ssrLoadModule('./src/market-data/candlestick-chart/MarketCandlestickChart.tsx')
  const { useMt5MarketData, useMarketWatchFeed } = await server.ssrLoadModule('./src/market-data/mt5-feed/use-mt5-market-data.ts')
  function useSingleChart(symbol, timeframe, brokerId = null, candleHistory) {
    const marketWatch = useMarketWatchFeed(true, 1, symbol, brokerId, 0, true)
    return useMt5MarketData({ tabs: [{ id: 1, symbol, timeframe }], panes: [1], focused: 1, layout: 1 },
      () => ({ connected: true, generation: 1, brokerId, brokerOffsetSeconds: 0, marketWatch }), candleHistory)
  }
  const { ActivityLogProvider } = await server.ssrLoadModule('./src/system-observability/activity-log/activity-log-store.tsx')
  const { DisplayClockProvider } = await server.ssrLoadModule('./src/appearance/time-display/DisplayClock.tsx')
  const { defaultChartAppearance } = await server.ssrLoadModule('./src/market-data/chart-settings/chart-appearance-preference.ts')
  const appearance = defaultChartAppearance, display = { mode: 'utc', utcOffsetMinutes: 0 }, noop = () => {}
  let candleHistory
  function Harness({ symbol, timeframe, viewportMemory, timeViewportRef }) {
    const feed = useSingleChart(symbol, timeframe, null, candleHistory)
    return React.createElement(MarketCandlestickChart, { bars: feed.bars, fitContentKey: `${symbol}:${timeframe}`, precision: 5, theme: 'light', appearance,
      hasDailyCloseHistory: feed.bars.some(bar => bar.closeOnly),
      timeDisplay: display, timeframe, viewportMemory, timeViewportRef, activeDrawingTool: null, drawings: [], selectedDrawingId: null, onSelectDrawing: noop, onCreateDrawing: noop,
      onUpdateDrawingPoint: noop, onUpdatePositionWidth: noop, onExitDrawingMode: noop, onDataApplied: noop,
      hasOlderData: !feed.chartHistoryComplete, isLoadingOlderData: feed.chartHistoryLoading, onRequestOlderData: feed.requestOlderBars })
  }
  const render = (symbol, timeframe = 'H1', broker = 'A', viewportMemory, timeViewportRef) => React.act(async () => root.render(React.createElement(ActivityLogProvider, null,
    React.createElement(DisplayClockProvider, { brokerId: broker, brokerOffsetSeconds: 0, preference: display }, React.createElement(Harness, { symbol, timeframe, viewportMemory, timeViewportRef })))))
  const params = request => new URL(request.url, 'http://localhost').searchParams
  await render('EURUSD')
  assert.equal(params(pending()[0]).get('count'), '800', 'The initial history default is preserved')
  await reply(pending()[0], make(0, 1, 2, 3, 4, 5))
  assert.equal(fitted, 1)
  const futureEnd = Math.floor(plotted.at(-1).time / 86400) * 86400 + 91 * 86400
  assert.equal(future.length, Math.ceil((futureEnd - plotted.at(-1).time) / 3600) - 1)
  assert.equal(future[0].time, plotted.at(-1).time + 3600)
  assert.ok(future.at(-1).time >= plotted.at(-1).time + 90 * 86400 && future.at(-1).time < futureEnd)
  assert.ok(future.slice(0, -1).every(row => Object.keys(row).length === 1), 'Future slots contain only timestamps before the hidden horizon anchor')
  assert.equal(plotted.length, 6, 'The horizon anchor never enters price candles')
  assert.equal(range.to, plotted.length + 7, 'Initial fit includes real candles and the existing margin, not 90 days')
  const setsBeforePan = futureSets, updatesBeforePan = futureUpdates
  pan({ from: 1.25, to: 7.5 })
  assert.equal(futureSets, setsBeforePan); assert.equal(futureUpdates, updatesBeforePan)
  await render('USDJPY')
  assert.equal(plotted.length, 0, 'Old candles disappear while the symbol loads')
  assert.equal(future.length, 0, 'Old future axis disappears with the old symbol')
  await reply(pending()[0], make(0, 1, 2, 3, 4, 5).map(b => ({ ...b, open: 150, close: 151, high: 152, low: 149 })))
  assert.deepEqual(range, { from: 1.25, to: 7.5 }, 'Date window including future blank space survives symbol replacement')
  assert.equal(fitted, 1, 'Changing currency never fits the full dataset')
  assert.equal(autoscaled, 2, 'Each new symbol refits its own price scale')

  // Historical window beyond the new symbol initial page: load serially until covered.
  pan({ from: -4, to: -1 })
  candleHistory = { initialCandles: 6, olderCandlesPerLoad: 2 }
  await render('GBPUSD')
  assert.equal(params(pending()[0]).get('count'), '6', 'A new symbol uses the configured initial count')
  await reply(pending()[0], make(0, 1, 2, 3, 4, 5), true)
  let older = pending()[0]
  assert.equal(params(older).get('start_pos'), '6')
  assert.equal(params(older).get('count'), '2')
  const beforeCountChange = { ...range }
  candleHistory = { initialCandles: 7, olderCandlesPerLoad: 3 }
  await render('GBPUSD')
  assert.deepEqual(range, beforeCountChange, 'Editing the counts does not change the viewport')
  assert.deepEqual(pending(), [older], 'Changing counts keeps the current page request in flight')
  await reply(older, make(-2, -1), true)
  assert.equal(pending().length, 1, 'A second page is requested only after the first advances history')
  assert.deepEqual([params(pending()[0]).get('start_pos'), params(pending()[0]).get('count')], ['8', '3'],
    'The next older page uses the new count and resumes at the server cursor')
  await reply(pending()[0], make(-5, -4, -3), true)
  assert.deepEqual(captureDateWindow(range, plotted, 3600), { from: base - 4.5 * 3600, to: base - 0.5 * 3600 })
  assert.equal(pending().length, 0, 'Backfill stops as soon as the date window is covered')
  assert.equal(fitted, 1)
  const [liveTimer, livePoll] = [...timers].find(([, timer]) => timer.delay === 2000)
  timers.delete(liveTimer)
  const realNow = Date.now
  try {
    Date.now = () => realNow() + 61_000
    await React.act(async () => { void livePoll.fn() })
    await reply(pending()[0], make(-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6), true)
  } finally { Date.now = realNow }
  assert.equal(plotted[0].time, base - 5 * 3600, 'Live reconciliation leaves older candles to the history pager')
  assert.equal(plotted.at(-1).time, base + 6 * 3600, 'Live reconciliation still appends newly closed candles')

  candleHistory = undefined
  await render('AUDUSD'); await reply(pending()[0], make(0, 1, 2, 3, 4, 5), true)
  assert.equal(params(pending()[0]).get('count'), '5000', 'Older requests retain the existing default')
  await reply(pending()[0], [], true, false)
  assert.equal(pending().length, 0, 'Failed history must not spin automatic requests')
  assert.match(container.textContent, /Older history could not reach/)
  const unavailableWindow = captureDateWindow(range, plotted, 3600)
  await React.act(async () => container.querySelector('button').click())
  await reply(pending()[0], make(-6, -5, -4, -3, -2, -1), false)
  assert.deepEqual(captureDateWindow(range, plotted, 3600), unavailableWindow, 'Retry retains the same dates')
  assert.equal(container.querySelector('[role="status"]'), null)

  await render('NZDUSD'); await reply(pending()[0], make(0, 1, 2, 3, 4, 5), false)
  assert.match(container.textContent, /MT5 history does not cover/)
  assert.equal(pending().length, 0); assert.equal(fitted, 1)

  await render('USDCAD'); await reply(pending()[0], make(0, 1, 2, 3, 4, 5), true)
  const stale = pending()[0]
  await render('USDCHF'); assert.equal(stale.signal.aborted, true)
  await reply(pending()[0], make(-6, -5, -4, -3, -2, -1), false)
  const beforeStale = [...plotted]
  await reply(stale, make(-10, -9, -8), false)
  assert.deepEqual(plotted, beforeStale, 'Obsolete paging replies cannot overwrite a new currency')

  pan({ from: 1, to: 4 })
  const beforeFrame = captureDateWindow(range, plotted, 3600)
  await render('USDCHF', 'M30'); await reply(pending()[0], bars(Array.from({ length: 13 }, (_, i) => base - 6 * 3600 + i * 1800)))
  assert.deepEqual(captureDateWindow(range, plotted, 1800), beforeFrame, 'Timeframe changes preserve both visible date bounds using the old step for capture')
  await render('EURUSD', 'H1', 'B'); await reply(pending()[0], make(0, 1, 2, 3, 4, 5))
  assert.equal(fitted, 2, 'A different broker starts a fresh viewport scope')
  const canvas = container.querySelector('.market-chart-canvas')
  const zoomedRange = { from: 1.25, to: 4.5 }
  pan(zoomedRange)
  const priceRefits = autoscaled
  await React.act(async () => canvas.dispatchEvent(new dom.MouseEvent('dblclick', { bubbles: true })))
  assert.deepEqual(range, zoomedRange, 'Double-clicking the price plot preserves the zoomed time range')
  assert.equal(autoscaled, priceRefits, 'Double-clicking the price plot preserves the price scale')
  await React.act(async () => root.render(null))
  assert.equal(listeners.size, 0); assert.equal(timers.size, 0)
  // Production data application: retain native live following, but keep future
  // date windows fixed, including when unused projected session slots disappear.
  const { replaceRecentBars } = await server.ssrLoadModule('./src/market-data/mt5-feed/market-snapshots.ts')
  const candlesElement = (chartBars, options) => React.createElement(DisplayClockProvider,
    { brokerId: 'B', brokerOffsetSeconds: 0, preference: display }, React.createElement(MarketCandlestickChart,
      { bars: chartBars, fitContentKey: 'EURUSD:H1', precision: 5, theme: 'light', appearance, timeDisplay: display, timeframe: 'H1',
        activeDrawingTool: null, drawings: [], selectedDrawingId: null, onSelectDrawing: noop, onCreateDrawing: noop,
        onUpdateDrawingPoint: noop, onUpdatePositionWidth: noop, onExitDrawingMode: noop, onDataApplied: noop,
        hasOlderData: false, isLoadingOlderData: false, onRequestOlderData: noop, ...options }))
  const renderCandles = (chartBars, strict = false, options) => React.act(async () => root.render(strict ?
    React.createElement(React.StrictMode, null, candlesElement(chartBars, options)) : candlesElement(chartBars, options)))
  let liveBars = make(0, 1, 2, 3, 4, 5)
  await renderCandles(liveBars)
  liveBars = liveBars.map(bar => ({ ...bar, close: 1.6 }))
  await renderCandles(liveBars)
  assert.equal(container.querySelector('.chart-viewport-notice'), null, 'The first candle outer edge does not request unavailable earlier history')
  pan({ from: 1.25, to: 7.5 })
  const setsBeforeAdvance = futureSets, updatesBeforeAdvance = futureUpdates
  liveBars = replaceRecentBars(liveBars, [...liveBars.slice(-2), ...make(6)])
  await renderCandles(liveBars)
  assert.deepEqual(range, { from: 1.25, to: 7.5 }, 'A manually navigated view stays pinned when a new candle arrives')
  assert.equal(futureSets, setsBeforeAdvance); assert.equal(futureUpdates, updatesBeforeAdvance, 'New candles reuse the cached day horizon')
  pan({ from: 100.25, to: 110.75 })
  const futureWindow = captureDateWindow(range, liveBars, 3600)
  liveBars = replaceRecentBars(liveBars, [...liveBars.slice(-2), ...make(7)])
  await renderCandles(liveBars)
  assert.deepEqual(range, { from: 100.25, to: 110.75 }, 'A future-space pan does not follow new price candles')
  liveBars = replaceRecentBars(liveBars, [...liveBars.slice(-2), ...make(79)])
  await renderCandles(liveBars)
  assert.deepEqual(captureDateWindow(range, liveBars, 3600), futureWindow, 'Session-gap rebasing preserves the selected future dates')
  assert.equal(futureSets, setsBeforeAdvance + 1, 'A session gap rebases once')
  assert.equal(future[0].time, liveBars.at(-1).time + 3600)
  await React.act(async () => root.render(null))
  assert.equal(listeners.size, 0)
  let scrollingBars = make(0, 1, 2, 3, 4, 5)
  await renderCandles(scrollingBars)
  await pan({ from: 1.25, to: 4.75 })
  priceRange = { from: 1, to: 3 }; priceAutoScale = false
  const latestY = () => series.priceToCoordinate(scrollingBars.at(-1).close)
  const originalY = latestY()
  const assertPriceAnchor = (expected, label) => assert.ok(Math.abs(latestY() - expected) < 1e-8, label)
  const scroll = { chartFollowMode: 'both' }
  const horizontalOnly = { chartFollowMode: 'horizontal' }
  await renderCandles(scrollingBars, false, scroll)
  assert.deepEqual(range, { from: 1.25, to: 4.75 }, 'Enabling live scrolling does not reposition the camera')
  assert.deepEqual(priceRange, { from: 1, to: 3 })
  scrollingBars = replaceRecentBars(scrollingBars, [{ ...scrollingBars.at(-1), close: 1.9 }])
  await renderCandles(scrollingBars, false, scroll)
  assert.deepEqual(range, { from: 1.25, to: 4.75 }, 'A tick in the same candle preserves the horizontal position')
  assertPriceAnchor(originalY, 'A tick in the same candle preserves the close’s screen height')
  priceRange = { from: 1.75, to: 2.75 }
  const updatedY = latestY()
  scrollingBars = replaceRecentBars(scrollingBars, make(6))
  await renderCandles(scrollingBars, false, scroll)
  assert.deepEqual(range, { from: 2.25, to: 5.75 }, 'A new candle shifts the camera one slot even after a manual pan')
  assertPriceAnchor(updatedY, 'A price drop follows the latest manually positioned close')
  assert.ok(Math.abs(priceRange.to - priceRange.from - 1) < 1e-8, 'Vertical follow preserves the chosen price zoom')
  const beforeBatchPrices = priceRange
  scrollingBars = replaceRecentBars(scrollingBars, make(79, 80))
  await renderCandles(scrollingBars, false, scroll)
  assert.deepEqual(range, { from: 4.25, to: 7.75 }, 'A batch shifts by its candle count across a session gap')
  const beforePrepend = captureDateWindow(range, scrollingBars, 3600)
  scrollingBars = [...make(-2, -1), ...scrollingBars]
  await renderCandles(scrollingBars, false, scroll)
  assert.deepEqual(captureDateWindow(range, scrollingBars, 3600), beforePrepend, 'Prepending history alone does not scroll')
  assert.equal(priceRange, beforeBatchPrices, 'New bars and prepends at the same price do not move the price scale')
  const beforeDisable = { ...range }
  scrollingBars = replaceRecentBars(scrollingBars, [{ ...make(81)[0], close: 1.75 }])
  await renderCandles(scrollingBars)
  assert.deepEqual(range, beforeDisable, 'Turning off the toggle stops advancing the manually positioned camera')
  assert.equal(priceRange, beforeBatchPrices, 'Turning off the toggle stops vertical follow and preserves manual scaling')
  assert.equal(priceAutoScale, false)
  priceAutoScale = true
  await renderCandles(scrollingBars, false, scroll)
  assert.equal(priceAutoScale, false, 'Follow can temporarily take over an automatic price scale')
  await renderCandles(scrollingBars, false, horizontalOnly)
  assert.equal(priceAutoScale, true, 'Switching to horizontal-only restores the automatic price scale')
  await renderCandles(scrollingBars, false, scroll)
  priceRange = { from: 1.2, to: 2.2 }
  await renderCandles(scrollingBars)
  assert.equal(priceAutoScale, false, 'A manual price adjustment while following keeps its scale after disabling')
  const replayOptions = { ...scroll, replayEnd: scrollingBars.at(-1).time + 3600, replaySeekRevision: 1, replayFocusRevision: 1 }
  await renderCandles(scrollingBars, false, replayOptions)
  const beforeReplay = { ...range }
  const beforeReplayPrices = priceRange
  const replayBars = replaceRecentBars(scrollingBars, [{ ...make(82)[0], close: 1.8 }])
  await renderCandles(replayBars, false, { ...replayOptions,
    replayEnd: make(82)[0].time + 3600, replaySeekRevision: 2 })
  assert.deepEqual(range, beforeReplay, 'Choosing a replay anchor does not trigger scrolling even when the anchor is later')
  assert.deepEqual(priceRange, beforeReplayPrices, 'Seeking also preserves the price viewport')
  const replayAnchorY = series.priceToCoordinate(1.8)
  const advancedReplay = { ...replayOptions, replayEnd: make(83)[0].time + 3600, replaySeekRevision: 2, replayAdvanceRevision: 1 }
  const advancedBars = replaceRecentBars(replayBars, make(83))
  await renderCandles(advancedBars, false, advancedReplay)
  assert.deepEqual(range, { from: beforeReplay.from + 1, to: beforeReplay.to + 1 }, 'Playback follows the revealed candle')
  assert.ok(Math.abs(series.priceToCoordinate(1.5) - replayAnchorY) < 1e-8, 'Playback follows the revealed price vertically')
  const tickBars = replaceRecentBars(advancedBars, [{ ...advancedBars.at(-1), close: 1.9 }])
  await renderCandles(tickBars, false, { ...advancedReplay, replayEnd: advancedReplay.replayEnd + 1 })
  assert.ok(Math.abs(series.priceToCoordinate(1.9) - replayAnchorY) < 1e-8, 'Intra-candle replay ticks follow vertically without a new candle')
  const steppedReplay = { ...advancedReplay, replayEnd: make(85)[0].time + 3600, replaySeekRevision: 3, replayAdvanceRevision: 2 }
  const steppedBars = replaceRecentBars(advancedBars, make(84, 85))
  await renderCandles(steppedBars, false, steppedReplay)
  const steppedRange = { from: beforeReplay.from + 3, to: beforeReplay.to + 3 }
  assert.deepEqual(range, steppedRange, 'Forward replay steps follow by their actual candle count')
  const steppedPrices = priceRange
  await renderCandles(advancedBars, false, { ...steppedReplay, replayEnd: advancedReplay.replayEnd, replaySeekRevision: 4 })
  assert.deepEqual(range, steppedRange, 'Rewinding does not trigger the replay scroll toggle')
  assert.deepEqual(priceRange, steppedPrices, 'Rewinding preserves the price viewport')
  await React.act(async () => root.render(null))
  const horizontalBars = make(0, 1, 2, 3, 4, 5)
  await renderCandles(horizontalBars, false, horizontalOnly)
  await pan({ from: 1.25, to: 4.75 })
  const manualPrices = { from: 1, to: 3 }
  priceRange = manualPrices; priceAutoScale = false
  const horizontalTick = replaceRecentBars(horizontalBars, [{ ...horizontalBars.at(-1), close: 1.9 }])
  await renderCandles(horizontalTick, false, horizontalOnly)
  assert.deepEqual(range, { from: 1.25, to: 4.75 }, 'Horizontal-only keeps the time range steady on a tick')
  assert.equal(priceRange, manualPrices, 'Horizontal-only leaves the price scale alone on a tick')
  await renderCandles(replaceRecentBars(horizontalTick, make(6)), false, horizontalOnly)
  assert.deepEqual(range, { from: 2.25, to: 5.75 }, 'Horizontal-only follows a new candle in time')
  assert.equal(priceRange, manualPrices, 'Horizontal-only leaves the price scale alone on a new candle')
  await React.act(async () => root.render(null))
  await renderCandles(liveBars, true)
  assert.deepEqual(range, { from: 0, to: liveBars.length + 7 }, 'StrictMode replay with preloaded candles still fits prices, not the future endpoint')
  assert.equal(listeners.size, 1, 'StrictMode retains one chart subscription')
  await React.act(async () => root.render(null))
  assert.equal(listeners.size, 0)
  const largeHistory = bars(Array.from({ length: 2000 }, (_, i) => base + i * 3600))
  await renderCandles(largeHistory)
  assert.equal(range.to, largeHistory.length + 7, 'Startup stays next to actual candles rather than the hidden future anchor')
  assert.ok(range.from > largeHistory.length - 140, 'Startup shows recent history instead of fitting all 2,000 candles')
  assert.ok(Math.abs((range.to - range.from) - 900 / appearance.barSpacing) < 1e-9, 'Startup respects configured pixel spacing')
  const initialRange = { ...range }
  await React.act(async () => root.render(null))
  await renderCandles(largeHistory, true)
  assert.deepEqual(range, initialRange, 'A fresh mount/StrictMode refresh needs no manual refocus')
  await React.act(async () => root.render(null))
  // EURX follows the same viewport rules as pairs, across asynchronous empty
  // loading states and large D1/intraday differences. The hidden 90-day axis
  // must never become the new visible range.
  const end = (Math.floor(Date.now() / 86400_000) - 3) * 86400
  const frameSteps = { D1: 86400, H4: 14400, H1: 3600, M30: 1800, M15: 900, M5: 300, M1: 60 }
  const historyFor = step => bars(Array.from({ length: 2000 }, (_, i) => end - (1999 - i) * step))
  await render('EURX', 'D1', 'B'); await reply(pending()[0], historyFor(frameSteps.D1))
  pan({ from: 1887, to: 2007 })
  const indexWindow = captureDateWindow(range, plotted, frameSteps.D1)
  for (const [frame, step] of Object.entries(frameSteps).slice(1)) {
    await render('EURX', frame, 'B')
    assert.equal(plotted.length, 0, 'Old timeframe candles are cleared while the next frame loads')
    await reply(pending()[0], historyFor(step))
    assert.deepEqual(captureDateWindow(range, plotted, step), indexWindow, `EURX ${frame}: keep the complete selected date window`)
  }
  pan({ from: 1700.25, to: 1820.75 })
  const historicalWindow = captureDateWindow(range, plotted, frameSteps.M1)
  await render('EURX', 'H1', 'B'); await reply(pending()[0], historyFor(frameSteps.H1))
  assert.deepEqual(captureDateWindow(range, plotted, frameSteps.H1), historicalWindow, 'A historical index view retains both date bounds')
  pan({ from: 100, to: 220 })
  const backfillWindow = captureDateWindow(range, plotted, frameSteps.H1)
  await render('EURX', 'D1', 'B')
  await reply(pending()[0], historyFor(frameSteps.D1).slice(-6), true)
  assert.deepEqual(captureDateWindow(range, plotted, frameSteps.D1), backfillWindow, 'An initially incomplete timeframe keeps the requested dates')
  await reply(pending()[0], historyFor(frameSteps.D1).slice(-206, -6), false)
  assert.deepEqual(captureDateWindow(range, plotted, frameSteps.D1), backfillWindow, 'Older pages retain both selected date bounds')
  assert.equal(pending().length, 0, 'Timeframe backfill stops when the resized date window is covered')
  await React.act(async () => root.render(null))

  watch = [{ symbol: 'GBPX', description: 'Synthetic GBP index', bid: 0, ask: 0, precision: 3, synthetic: true },
    { symbol: 'USDX', description: 'Broker USD index', bid: 100, ask: 101, precision: 3 }]
  const dates = historyFor(frameSteps.D1).slice(-12)
  const initial = dates.slice(-8).map((bar, index) => index < 4 ? { ...bar, close_only: true } : bar)
  await render('GBPX', 'D1')
  await reply(pending()[0], initial, true, true, initial[0].time)
  assert.deepEqual(plotted.slice(0, 4), initial.slice(0, 4).map(({ time }) => ({ time })))
  assert.deepEqual(dailyCloses.filter(point => point.value !== undefined),
    initial.slice(0, 5).map(({ time, close }) => ({ time, value: close })))
  await pan({ from: 0, to: 6 })
  const request = new URL(pending()[0].url, 'http://localhost').searchParams
  assert.equal(request.get('before'), String(initial[0].time), 'Synthetic history pages by broker timestamp')
  assert.equal(request.get('start_pos'), null)
  await reply(pending()[0], dates.slice(0, 4).map(bar => ({ ...bar, close_only: true })))
  assert.equal(plotted.length, dates.length)
  assert.equal(dailyCloses[0].time, dates[0].time)
  await render('USDX', 'D1')
  await reply(pending()[0], dates)
  assert.equal(dailyCloses.length, 0)
  assert.ok(plotted.every(bar => Number.isFinite(bar.open)), 'Broker indices continue to draw native candles')

  // Model the library's native wheel listener on a descendant of the chart host.
  const wheelTarget = document.createElement('canvas')
  container.querySelector('.market-chart-canvas').append(wheelTarget)
  let timeWheelCount = 0
  wheelTarget.addEventListener('wheel', event => {
    timeWheelCount++
    if (event.deltaY) emit({ from: range.from + 0.5, to: range.to - 0.5 })
  })
  const wheel = async options => {
    const { shiftKey = false, ctrlKey = false, ...delta } = options
    const event = new dom.WheelEvent('wheel', { bubbles: true, cancelable: true, ...delta })
    // The headless WheelEvent omits the MouseEvent coordinates and modifiers.
    Object.defineProperties(event, { shiftKey: { value: shiftKey }, ctrlKey: { value: ctrlKey }, clientY: { value: 100 } })
    await React.act(async () => wheelTarget.dispatchEvent(event))
    return event
  }
  priceRange = { from: 1, to: 2 }
  const firstPrice = { ...priceRange }
  const priceSpan = () => priceRange.to - priceRange.from
  await wheel({ deltaY: -100 })
  assert.equal(timeWheelCount, 1, 'Plain scroll passes through to native time zoom')
  assert.deepEqual(priceRange, firstPrice, 'Plain scroll leaves the price scale alone')
  const afterPlain = { ...range }
  const cursorPrice = series.coordinateToPrice(100)
  const shift = await wheel({ deltaX: -100, shiftKey: true })
  assert.equal(shift.defaultPrevented, true)
  assert.equal(timeWheelCount, 1, 'Shift scroll stops the native time-axis handler, including when delivered as deltaX')
  assert.deepEqual(range, afterPlain)
  assert.ok(priceSpan() < 1)
  assert.ok(Math.abs(series.coordinateToPrice(100) - cursorPrice) < 1e-12, 'Price zoom keeps the price at the cursor')
  const shiftSpan = priceSpan()
  const ctrl = await wheel({ deltaY: 100, ctrlKey: true })
  assert.equal(ctrl.defaultPrevented, true, 'Ctrl scroll prevents browser page zoom')
  assert.equal(timeWheelCount, 2)
  assert.notDeepEqual(range, afterPlain)
  assert.ok(priceSpan() > shiftSpan, 'Ctrl scroll also zooms the price scale')

  await React.act(async () => root.render(null))

  const { usePriceAlerts } = await server.ssrLoadModule('./tests/fixtures/use-price-alerts.mjs')
  const { utcToChartClock } = await server.ssrLoadModule('./src/appearance/time-display/chart-clock.ts')
  const brokerId = 'Pepperstone-Demo'
  const tick = Math.floor(utcToChartClock(Date.now(), { brokerId, brokerOffsetSeconds: 0 }) / 1000)
  watch[0] = { ...watch[0], index_level: 100, oldest_tick: tick - 10, newest_tick: tick }
  let alerts
  function AlertHarness() {
    const feed = useSingleChart('USDX', 'H1', brokerId)
    const controller = usePriceAlerts(brokerId, feed.symbols, feed.marketWatchStatus === 'live')
    React.useLayoutEffect(() => { alerts = controller })
    return null
  }
  async function pollQuotes() {
    const [timer, { fn }] = [...timers].find(([, value]) => value.delay === 2500)
    timers.delete(timer)
    await React.act(async () => { await fn() })
  }
  await React.act(async () => root.render(React.createElement(ActivityLogProvider, null, React.createElement(AlertHarness))))
  assert.ok(alerts.liveSymbols.has('GBPX'))
  await React.act(async () => {
    alerts.setSound(false, 3)
    assert.ok(alerts.addAlert('GBPX', 101, 3))
  })
  const originalNow = Date.now
  let expiredQuoteAlert
  try {
    Date.now = () => originalNow() + 61_000
    await React.act(async () => { expiredQuoteAlert = alerts.addAlert('GBPX', 100, 3) })
    assert.equal(alerts.alerts.find(alert => alert.id === expiredQuoteAlert)?.status, 'armed',
      'An expired quote cannot fire an alert while the Market Watch poll is stalled')
    await React.act(async () => alerts.deleteAlert(expiredQuoteAlert))
  } finally { Date.now = originalNow }
  watch[0] = { ...watch[0], index_level: 102, oldest_tick: tick - 90 }
  await pollQuotes()
  assert.equal(alerts.liveSymbols.has('GBPX'), false)
  assert.equal(alerts.alerts[0].status, 'armed')
  watch[0] = { ...watch[0], oldest_tick: tick - 10 }
  await pollQuotes()
  assert.equal(alerts.alerts[0].triggeredBid, 102, 'A fresh index level triggers the alert while a broker chart is selected')
  await React.act(async () => root.render(null))
  watch = []
  const viewportMemory = {}, firstBars = make(0, 1, 2, 3, 4, 5), inspectedRange = { from: .75, to: 3.5 }
  await render('EURUSD', 'H1', 'A', viewportMemory)
  await reply(pending()[0], firstBars)
  await pan(inspectedRange)
  await React.act(async () => root.render(null))
  assert.deepEqual(viewportMemory.saved.dates, captureDateWindow(inspectedRange, firstBars, 3600))
  await render('EURUSD', 'H1', 'A', viewportMemory)
  await reply(pending()[0], firstBars)
  assert.deepEqual(range, inspectedRange, 'A hidden pinned chart restores its previous view when shown again')

  await React.act(async () => root.render(null))
  const timeViewport = React.createRef()
  await render('EURUSD', 'H1', 'A', undefined, timeViewport)
  const source = make(0, 1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13)
  await reply(pending()[0], source)
  await pan({ from: 1, to: 12.5 })
  priceRange = { from: 1.47, to: 1.56 }
  const matched = timeViewport.current.readView()
  assert.deepEqual(matched.priceViewport, { range: priceRange, top: 0, bottom: 400, height: 400 })
  const syncedDates = matched.dates
  assert.deepEqual(syncedDates, { from: base + 1800, to: base + 15 * 3600 }, 'Read fractional boundaries and future space from the source chart')
  assert.equal(matched.price.closedAt, base + 14 * 3600, 'Price zoom uses the close in the visible window')
  await React.act(async () => root.render(null))
  await render('USDJPY', 'H4', 'A', undefined, timeViewport)
  await React.act(async () => timeViewport.current.matchView({ dates: syncedDates }, 'H4'))
  await reply(pending()[0], make(8, 12, 16, 20), true)
  assert.ok(pending()[0], 'A loading peer requests older bars for the copied window')
  await reply(pending()[0], make(-4, 0, 4))
  assert.deepEqual(timeViewport.current.readView().dates, syncedDates, 'Different symbols and timeframes match both copied dates after backfill')
  const prices = { from: 1, to: 4 }; priceRange = prices
  await React.act(async () => timeViewport.current.matchView({ dates: { from: syncedDates.from + 3600, to: syncedDates.to + 3600 } }, 'H4'))
  assert.equal(priceRange, prices, 'Time synchronization preserves the target price viewport')
  await React.act(async () => timeViewport.current.matchView(matched, 'H1'))
  assert.equal(priceRange, prices, 'Awaiting a timeframe change leaves the old price scale alone')
  await render('USDJPY', 'H1', 'A', undefined, timeViewport)
  await reply(pending()[0], make(16, 17, 18, 19, 20), true)
  assert.deepEqual(priceRange, prices, 'The matched price zoom waits for history at the shared close')
  const targetHistory = make(...Array.from({ length: 17 }, (_, index) => index - 1))
    .map(bar => ({ ...bar, open: 150, high: 175, low: 145, close: bar.time === base + 13 * 3600 ? 150 : 170 }))
  await reply(pending()[0], targetHistory)
  assert.deepEqual(timeViewport.current.readView().dates, syncedDates)
  assert.ok(Math.abs(priceRange.from - 147) < 1e-8 && Math.abs(priceRange.to - 156) < 1e-8, 'Peers map the exact percentage bounds to their own close')

  await React.act(async () => root.render(null))
  await render('EURUSD', 'H1', 'Pepperstone-Demo')
  await reply(pending()[0], firstBars)
  const axisCanvas = container.querySelector('.market-chart-canvas')
  axisCanvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 960, bottom: 424 })
  const clickAxis = (x, y) => React.act(async () =>
    axisCanvas.dispatchEvent(new dom.MouseEvent('dblclick', { bubbles: true, button: 0, clientX: x, clientY: y })))
  const horizon = firstBars.length - 1 + (future.at(-1).time - firstBars.at(-1).time) / 3600
  const futureView = { from: horizon - 20, to: horizon }
  await pan(futureView)
  const year = () => container.querySelector('.chart-axis-year').textContent
  assert.equal(year(), '2024', 'The year follows the visible timeline into future whitespace')
  await clickAxis(920, 412)
  await clickAxis(300, 350)
  assert.deepEqual(range, futureView, 'The price gutter and plot do not trigger the time reset')
  const priceBeforeAxisReset = priceRange, refitsBeforeAxisReset = autoscaled
  await clickAxis(300, 412)
  assert.equal(range.to, firstBars.length + 7, 'Time reset targets the last candle beside the current price')
  assert.equal(year(), '2023')
  assert.equal(priceRange, priceBeforeAxisReset)
  assert.equal(autoscaled, refitsBeforeAxisReset, 'Time reset preserves the independent price axis')

  const pollCandles = async rows => {
    const [timer, { fn }] = [...timers].find(([, value]) => value.delay === 2000)
    timers.delete(timer)
    await React.act(async () => { void fn() })
    await reply(pending()[0], rows)
  }
  const latest = plotted
  for (const bad of [
    make(2, 3, 4),
    make(4, 4, 5),
    make(5, 4),
    [{ ...latest.at(-1), close: 3 }],
    [{ ...latest.at(-1), time: Math.floor(Date.now() / 1000) + 60 * 86400 }],
    [{ ...latest.at(-1), time: Date.now() }],
  ]) {
    await pollCandles(bad)
    assert.equal(plotted, latest, 'A corrupt or older poll retains the last valid candles')
  }
  await pollCandles([{ ...latest.at(-1), close: 1.7 }])
  assert.equal(plotted.at(-1).close, 1.7, 'A correction to the current candle is accepted after a rejected batch')

  await React.act(async () => root.render(null))
  const revealed = firstBars.slice(0, 3)
  await renderCandles(revealed, false, { replayEnd: revealed.at(-1).time + 3600, replaySeekRevision: 1 })
  const replayCanvas = container.querySelector('.market-chart-canvas')
  replayCanvas.getBoundingClientRect = axisCanvas.getBoundingClientRect
  await pan({ from: 30, to: 40 })
  const tap = (type, touches) => {
    const event = new dom.Event(type, { bubbles: true })
    Object.assign(event, touches)
    replayCanvas.dispatchEvent(event)
  }
  const point = { clientX: 300, clientY: 412 }
  await React.act(async () => {
    for (let i = 0; i < 2; i++) {
      tap('touchstart', { touches: [point] })
      tap('touchend', { touches: [], changedTouches: [point] })
    }
  })
  assert.equal(range.to, revealed.length + 7, 'Double-tapping resets to the revealed replay candle')
  console.log('✓ Shared dates, zoom and future space; serial MT5 backfill, stop/retry, missing history, stale replies, timeframe/broker scope and cleanup')
} finally {
  await React.act(async () => root.unmount()); await server.close(); await dom.happyDOM.close()
  for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
}
