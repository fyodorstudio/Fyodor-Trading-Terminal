import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { createServer } from 'vite'
import { Window } from 'happy-dom'
import fs from 'node:fs'

// Mount production hooks, shell, chart and overlays. Only external network,
// worker ports and the canvas library are faked; no production boundary is stubbed.
const dom = new Window({ url: 'http://localhost:5173' })
const globals = { window: dom, document: dom.document, Element: dom.Element, HTMLElement: dom.HTMLElement, Node: dom.Node,
  navigator: dom.navigator, localStorage: dom.localStorage, ResizeObserver: dom.ResizeObserver,
  getComputedStyle: dom.getComputedStyle.bind(dom), IS_REACT_ACT_ENVIRONMENT: true }
const keys = [...Object.keys(globals), 'fetch', 'Worker', '__terminalProbe']
const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
const originalNow = Date.now
let now = Date.UTC(2026, 9, 8, 12), sequence = 0
Date.now = () => now
const timers = new Map(), intervals = new Map(), frames = new Map()
const panListeners = new Map(['pointermove', 'pointerup', 'pointercancel'].map(type => [type, new Set()]))
const addWindowListener = dom.addEventListener.bind(dom), removeWindowListener = dom.removeEventListener.bind(dom)
dom.addEventListener = (type, listener, options) => { panListeners.get(type)?.add(listener); addWindowListener(type, listener, options) }
dom.removeEventListener = (type, listener, options) => { panListeners.get(type)?.delete(listener); removeWindowListener(type, listener, options) }
dom.setTimeout = (fn, ms) => { timers.set(++sequence, { fn, ms }); return sequence }
dom.clearTimeout = id => timers.delete(id)
dom.setInterval = (fn, ms) => { intervals.set(++sequence, { fn, ms }); return sequence }
dom.clearInterval = id => intervals.delete(id)
dom.requestAnimationFrame = fn => { frames.set(++sequence, fn); return sequence }
dom.cancelAnimationFrame = id => frames.delete(id)
dom.HTMLElement.prototype.scrollTo = function(options) { count('alertScroll'); this.scrollTop = options.top }
localStorage.setItem('fyodor.paper-trade.one-click.v1', 'true')
localStorage.setItem('fyodor.time-display.v1', JSON.stringify({ mode: 'utc', utcOffsetMinutes: 0 }))
localStorage.setItem('fyodor.chart-appearance.v1', JSON.stringify({ priceLineColor: '#234567', vpPreloadTimeout: 99 }))
localStorage.setItem('fyodor.indicators.ma.v1', JSON.stringify({ enabled: false, lines: [
  { id: 0, mode: 'simple', length: 20, color: '#4079e2' },
] }))
const legacyCharts = { tabs: [{ id: 1, symbol: 'EURUSD', timeframe: 'H1' }], panes: [1], focused: 1, layout: 1 }
localStorage.setItem('fyodor.chart-tabs.v1', JSON.stringify(legacyCharts))
// This regression exercises a user's intentionally empty MFDI setup after initial population.
localStorage.setItem('fyodor.indicators.macro.v2', JSON.stringify({ eventsByCurrency: { USD: [] }, styles: {}, symbols: {},
  global: { enabled: false, currencies: [], axisTarget: 'rate', essentialsVersion: 1, workspaceVersion: 2, activeCurrency: 'USD' } }))
localStorage.setItem('fyodor.chart-drawings.v1', JSON.stringify([{ id: 'drawing', symbol: 'EURUSD', timeframe: 'H1', tool: 'parallel-channel',
  points: [{ time: now / 1000 - 5 * 3600, price: 1.1 }, { time: now / 1000 - 3 * 3600, price: 1.2 },
    { time: now / 1000 - 5 * 3600, price: 1 }], createdAt: 1 },
  ...['H1', 'D1'].map(timeframe => ({ id: `other-${timeframe}`, symbol: 'TEST1', timeframe, tool: 'horizontal-line',
    points: [{ time: now / 1000, price: 1.1 }], createdAt: 1 })),
  { id: 'third-pair', symbol: 'TEST2', timeframe: 'H4', tool: 'horizontal-line',
    points: [{ time: now / 1000, price: 1.2 }], createdAt: 1 }]))
localStorage.setItem('fyodor.inspector.eurusd.v1', JSON.stringify({ version: 2, catalogVersion: 1, families: ['us-cpi','ecb'], showSymbols: true, symbolGrouping: 'release', detailView: 'r1', showHistograms: true, symbols: { 'us-cpi': 'star', ecb: 'moon' }, currencyColors: {} }))
const primitives = new Set(), captures = new Set(), pointerPrices = [], tradeLines = new Set()
let priceShift = 0, priceRange = { from: 1, to: 2 }
dom.SVGElement.prototype.setPointerCapture = id => captures.add(id)
dom.SVGElement.prototype.hasPointerCapture = id => captures.has(id)
dom.SVGElement.prototype.releasePointerCapture = id => captures.delete(id)
const drawChartFrame = () => { for (const primitive of primitives) for (const view of primitive.paneViews()) view.renderer().draw() }

const counters = {}, clocks = [], workerInputs = [], rangeListeners = new Set(), sizeListeners = new Set(), hoverListeners = new Set(), clickListeners = new Set()
const count = name => { counters[name] = (counters[name] ?? 0) + 1 }
const reset = () => { for (const key of Object.keys(counters)) delete counters[key]; clocks.length = 0 }
let range = { from: now / 1000 + 10800 - 10 * 3600, to: now / 1000 + 10800 }, logicalRange = { from: 790, to: 800 }, plotted = [], ledgerPickTime = null
let futureTimes = [], fixtureSpacing = 80
const scale = {
  width: () => 900, options: () => ({ barSpacing: 80 }), getVisibleRange: () => range,
  getVisibleLogicalRange: () => logicalRange,
  timeToCoordinate: time => (Number(time) - Number(range.from)) / 3600 * 80,
  coordinateToTime: () => ledgerPickTime,
  timeToIndex: time => plotted.findIndex(bar => bar.time === time),
  logicalToCoordinate: index => Number.isInteger(index) ? (index - logicalRange.from) * fixtureSpacing : 0,
  coordinateToLogical: x => Math.ceil(x / 80 + logicalRange.from),
  subscribeVisibleLogicalRangeChange: fn => rangeListeners.add(fn), unsubscribeVisibleLogicalRangeChange: fn => rangeListeners.delete(fn),
  subscribeSizeChange: fn => sizeListeners.add(fn), unsubscribeSizeChange: fn => sizeListeners.delete(fn),
  // This canvas fixture keeps fixed ten-bar projection geometry. Real startup
  // spacing and refresh behavior are exercised by test_chart_viewport.mjs.
  setVisibleLogicalRange: next => {
    const startup = next.to === plotted.length + 7 && (next.from === 0 || Math.abs(next.to - next.from - 900 / 7) < 1e-9)
    if (!startup) logicalRange = next
    for (const notify of rangeListeners) notify(next)
  }, setVisibleRange: next => { range = next }, fitContent: () => {},
}
let candlePriceLineColor
const closeGuide = { priceLineVisible: true, lastValueVisible: true }
const series = { applyOptions: options => {
    if (options.priceLineColor) candlePriceLineColor = options.priceLineColor
    if (options.priceLineVisible !== undefined) closeGuide.priceLineVisible = options.priceLineVisible
    if (options.lastValueVisible !== undefined) closeGuide.lastValueVisible = options.lastValueVisible
  },
  setData: bars => { count('setData'); plotted = [...bars] },
  update: bar => { count('update'); if (plotted.at(-1)?.time === bar.time) plotted[plotted.length - 1] = bar; else plotted.push(bar) },
  priceToCoordinate: price => price * 100 + priceShift, coordinateToPrice: coordinate => { pointerPrices.push(coordinate); return (coordinate - priceShift) / 100 },
  attachPrimitive: primitive => primitives.add(primitive), detachPrimitive: primitive => primitives.delete(primitive),
  createPriceLine: options => { count('tradeLineCreates'); const line = { options, applyOptions: next => { count('tradeLineUpdates'); Object.assign(options, next) } }; tradeLines.add(line); return line },
  removePriceLine: line => tradeLines.delete(line),
}
const priceScale = { options: () => ({ autoScale: true }), width: () => 0, applyOptions: () => {}, getVisibleRange: () => priceRange,
  setVisibleRange: next => { priceRange = next; priceShift = (1 - next.from) * 100 } }
const timeSeries = { setData: rows => { count('futureSetData'); futureTimes = rows },
  update: row => { count('futureUpdate'); futureTimes = [...futureTimes, row] },
  applyOptions() {}, attachPrimitive: primitive => primitives.add(primitive), detachPrimitive: primitive => primitives.delete(primitive),
  priceToCoordinate: series.priceToCoordinate, coordinateToPrice: series.coordinateToPrice,
  createPriceLine: series.createPriceLine, removePriceLine: series.removePriceLine }
const indicatorSeries = new Set()
const pricePane = { setStretchFactor() {}, getHeight: () => 420, getHTMLElement: () => null,
  addSeries: () => ({ setData() {}, update() {}, applyOptions() {} }) }
const panes = [pricePane]
const addIndicatorPane = () => {
  count('rsiPaneCreates')
  const paneSeries = new Set(), axisScales = new Map(); let volumePane = false
  const paneScale = (id = 'right') => {
    if (!axisScales.has(id)) {
      const options = { autoScale: true }; let range = null
      axisScales.set(id, { width: () => 0, options: () => options, applyOptions: next => Object.assign(options, next),
        setAutoScale: enabled => { options.autoScale = enabled }, getVisibleRange: () => range,
        setVisibleRange: next => { range = next; options.autoScale = false } })
    }
    return axisScales.get(id)
  }
  const pane = { setStretchFactor() {}, paneIndex: () => panes.indexOf(pane), moveTo: index => { const old = panes.indexOf(pane); panes.splice(old, 1); panes.splice(index, 0, pane) }, getHeight: () => 140,
    attachPrimitive: primitive => primitives.add(primitive), detachPrimitive: primitive => primitives.delete(primitive),
    getHTMLElement: () => ({ offsetTop: 428 }), priceScale: paneScale,
    addSeries: (definition, initialOptions) => {
      if (definition?.type === 'histogram') volumePane = true
      const options = { ...initialOptions }, priceLines = []
      let rows = []
      const line = { options: () => options, priceLines, applyOptions: next => Object.assign(options, next), priceScale: () => paneScale(options.priceScaleId),
        setData: next => { count(volumePane ? 'volumeSetData' : 'rsiSetData'); rows = [...next] },
        update: row => { count(volumePane ? 'volumeUpdate' : 'rsiUpdate'); if (rows.at(-1)?.time === row.time) rows[rows.length - 1] = row; else rows.push(row) },
        data: () => rows, priceToCoordinate: value => 140 - value,
        seriesOrder: () => [...paneSeries].indexOf(line), setSeriesOrder() {},
        attachPrimitive: primitive => primitives.add(primitive), detachPrimitive: primitive => primitives.delete(primitive),
        createPriceLine: options => { priceLines.push(options); return { applyOptions() {} } } }
      indicatorSeries.add(line); paneSeries.add(line); return line
    } }
  pane.fixtureSeries = paneSeries
  panes.push(pane); return pane
}
const chart = { options: () => ({ leftPriceScale: { visible: false }, rightPriceScale: { minimumWidth: 0 }, layout: { textColor: '#555555' } }), addSeries: definition => definition.type === 'line' ? timeSeries : series, timeScale: () => scale, priceScale: () => priceScale,
  applyOptions: () => count('chartOptions'), paneSize: () => ({ width: 900, height: 420 }),
  addPane: addIndicatorPane, panes: () => panes,
  removeSeries: item => { indicatorSeries.delete(item); for (const pane of panes) pane.fixtureSeries?.delete(item) },
  removePane: index => { const [removed] = panes.splice(index, 1); assert.equal(removed.fixtureSeries.size, 0, 'Indicator series must be unregistered before removing their pane') },
  subscribeCrosshairMove: fn => hoverListeners.add(fn), unsubscribeCrosshairMove: fn => hoverListeners.delete(fn),
  subscribeClick: fn => clickListeners.add(fn), unsubscribeClick: fn => clickListeners.delete(fn),
  remove: () => count('chartRemoved'), chartElement: () => document.querySelector('.market-chart-canvas') }
globalThis.__terminalProbe = { count, clocks, createChart: () => { count('chartCreated'); return chart } }
globalThis.Worker = class { constructor() { count('workerCreated'); throw new Error('Lite must not create calculation workers') } }

const canvasModule = `export const CandlestickSeries = {type:'candle'}, HistogramSeries = {type:'histogram'}, LineSeries = {type:'line'}, ColorType = { Solid: 'solid' }, CrosshairMode = { Normal: 0 },
  TickMarkType = { Year: 0, Month: 1, DayOfMonth: 2, Time: 3, TimeWithSeconds: 4 }, LineStyle = { Solid: 0, Dotted: 1, Dashed: 2 }, LineType = { Simple: 0 };
  export const createChart = (...args) => globalThis.__terminalProbe.createChart(...args);`
const server = await createServer({ root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  ssr: { noExternal: ['lightweight-charts'] },
  server: { middlewareMode: true, hmr: false }, plugins: [{ name: 'terminal-work-counts', enforce: 'pre',
    resolveId(source) { if (source === 'lightweight-charts') return '\0terminal-canvas-fixture' },
    load(id) { if (id === '\0terminal-canvas-fixture') return canvasModule },
    transform(code, id) {
      if (id.endsWith('/heatmap-model.ts')) return code.replace('  const pairs = heatmapPairs(catalog), points =',
        "  globalThis.__terminalProbe.count('heatmapBuild'); const pairs = heatmapPairs(catalog), points =")
      if (id.endsWith('/LedgerTimeline.tsx')) return code.replace('  const viewport =', "  globalThis.__terminalProbe.count('ledgerTimeline'); const viewport =")
      if (id.endsWith('/EventsDock.tsx')) return code.replace('  const alarms = useAlarms()',
        "  globalThis.__terminalProbe.count('eventsDock'); const alarms = useAlarms()")
      if (id.endsWith('/HighlightDock.tsx')) return code.replace('const [expanded, setExpanded]', "globalThis.__terminalProbe.count('highlightCard'); const [expanded, setExpanded]")
      if (id.endsWith('/alert-day-model.ts')) return code.replace('const groups: AlertDayGroup[]', "globalThis.__terminalProbe.count('highlightSort'); const groups: AlertDayGroup[]")
      if (id.endsWith('/EventAlarmButton.tsx')) return code.replace('const events = useMemo',
        "globalThis.__terminalProbe.count('alarmButton'); const events = useMemo")
      if (id.endsWith('/useExternalSources.ts')) return code
        .replace('old.items.map(item => [item.key, item])', "old.items.map(item => { globalThis.__terminalProbe.count('externalIndex'); return [item.key, item] })")
        .replace('const previous = previousByKey.get(item.key)', "globalThis.__terminalProbe.count('externalLookup'); const previous = previousByKey.get(item.key)")
      if (id.endsWith('/TerminalWorkspace.tsx')) return code
        .replace('function TerminalWorkspace() {', "function TerminalWorkspace() { globalThis.__terminalProbe.count('workspace');")
        .replace('function TerminalWorkspaceContent() {', "function TerminalWorkspaceContent() { globalThis.__terminalProbe.count('workspaceContent');")
      if (id.endsWith('/MarketWatchPanel.tsx')) return code.replace('const positive = value != null',
        "globalThis.__terminalProbe.count('quoteRows'); const positive = value != null")
      if (id.endsWith('/WildcardsDock.tsx')) return code.replace('  return <tr data-news-story=',
        "  globalThis.__terminalProbe.count('newsRows'); return <tr data-news-story=")
      if (id.endsWith('/MarketCandlestickChart.tsx')) return code.replace('  const { terminalId } = useChartTerminal()',
        "  const { terminalId } = useChartTerminal(); globalThis.__terminalProbe.count('chartRender:' + terminalId)").replace('}: MarketCandlestickChartProps) {',
        "}: MarketCandlestickChartProps) { globalThis.__terminalProbe.inspectMacro = onInspectMacroRelease; globalThis.__terminalProbe.count('chartRender');")
      if (id.endsWith('/PriceAlertsDock.tsx')) return code.replace('  const eventId = useId()',
        "  globalThis.__terminalProbe.count('priceAlertRows'); const eventId = useId()")
      if (id.endsWith('/volume-calculation.ts')) return code.replace('for (let i = from; i < bars.length; i++) {',
        "for (let i = from; i < bars.length; i++) { globalThis.__terminalProbe.count('volumeCandle');")
      if (id.endsWith('/rsi-calculation.ts')) return code.replace('for (let i = from; i < bars.length; i++) {',
        "for (let i = from; i < bars.length; i++) { globalThis.__terminalProbe.count('rsiCandle');")
      if (id.endsWith('/chart-price-space.ts')) return code.replace('for (let i = Math.max(0, count - 100); i < count; i++) {',
        "for (let i = Math.max(0, count - 100); i < count; i++) { globalThis.__terminalProbe.count('priceSpaceSeed');")
      if (id.endsWith('/useCalendarNow.ts')) return code.replace('return now', 'globalThis.__terminalProbe.clocks.push(now); return now')
      if (id.endsWith('/releases/group-days.ts')) return code.replace('  if (!range) return []', "  globalThis.__terminalProbe.count('dailyGrouping'); if (!range) return []")
      if (id.endsWith('/external-markers.ts')) return code.replace('  if (!bars.length) return []', "  globalThis.__terminalProbe.count('externalBuild'); if (!bars.length) return []")
    },
  }] })

const pending = new Map(), requests = []
let broker = 'Pepperstone-Demo', generation = 1, observed = 0, connected = true, clockOffset = 0, failHealth = false
let classicConnected = false
let classicClock = 3600
const classicServer = 'EGlobalTrade-Classic'
const classicQuote = { symbol: 'EURUSD', description: 'Classic Euro Dollar', bid: 1.4, ask: 1.401, daily_change: 0, precision: 5 }
let classicQuotes = [classicQuote]
const multiTerminalTrades = []
let quotes = Array.from({ length: 200 }, (_, i) => ({ symbol: i === 0 ? 'EURUSD' : `TEST${i}`, description: `Quote ${i}`,
  bid: 1.1, ask: 1.2, daily_change: 0, precision: i === 1 ? 3 : 5 }))
let bars = Array.from({ length: 800 }, (_, i) => ({ time: now / 1000 + 10800 + (i - 799) * 3600, open: 1.1, high: 1.2, low: 1, close: 1.15, tick_volume: 100 }))
const fixtureBacktestKey = 'fyodor.backtest.ms.v1.entry-jump'
const fixtureEntryIndex = bars.length - 60
localStorage.setItem(fixtureBacktestKey, JSON.stringify({
  id: 'entry-jump', createdAt: 1, symbol: 'EURUSD', timeframe: 'H1', precision: 5,
  clock: { brokerId: broker, brokerOffsetSeconds: 10800 },
  start: bars[fixtureEntryIndex - 5].time, end: bars.at(-2).time, lots: 0.01, lastPrice: 1.1,
  usd: { step: 0.01, profit: 10, loss: 10 },
  settings: { swingStrength: 13, atrBufferPercent: 10, confirmationCloses: 3, failureWindow: 3, stopAtrPeriod: 14, stopAtrMultiplier: 2,
    ignoreInternalBreaks: true },
  result: { trades: [
    { side: 'long', entry: { time: bars[fixtureEntryIndex].time, signalTime: bars[fixtureEntryIndex - 1].time, price: 1.1 },
      stop: 1.05, exit: { time: bars[fixtureEntryIndex + 4].time, price: 1.2, reason: 'opposite-break' } },
    { side: 'short', entry: { time: bars[fixtureEntryIndex + 6].time, signalTime: bars[fixtureEntryIndex + 5].time, price: 1.15, reason: 'sweep' }, stop: 1.19 },
  ] },
}))
const catalog = JSON.parse(fs.readFileSync(new URL('./inspector/fixtures/major-calendar-catalog.json', import.meta.url), 'utf8'))
const event = (id, at, actual = .3, previous = .1) => {
  const meta = catalog.find(row => row.event_id === id)
  return { value_id: id + '/' + at, event_id: id, name: meta.event_name, event_code: id,
    currency: meta.country_currency, country_code: meta.country_code, country_name: meta.country_code,
    unit: +meta.unit_code, multiplier: +meta.multiplier_code, digits: +meta.digits, time_mode: 0,
    release_at: at, chart_time_seconds: at / 1000 + 10800, server_time_seconds: at / 1000 + 10800,
    period_seconds: Date.UTC(2026, 8, 1) / 1000, revision: 0, actual, previous,
    forecast: .2, revised_previous: null, importance: 'high', impact: 'none', availability: 'observed' }
}
// Use the exported CPI family fixture's actual names, never a guessed source ID.
const cpiMeta = catalog.filter(row => row.country_currency === 'USD' && /^(?:Core )?CPI(?: |$)/.test(row.event_name))
let events = [...cpiMeta.map(row => event(row.event_id, now - 2 * 3600000)), event('999010006', now - 2 * 3600000, 2, 2)]
for (const currency of ['USD','EUR','GBP','JPY','CHF','CAD','AUD','NZD']) {
  const meta = catalog.find(row => currency === 'EUR' ? row.event_id === '999010006' : row.country_currency === currency)
  events.push(event(meta.event_id, now + 86400000, null))
}
let calendarRevision = 1
let healthSample = 0
const health = () => {
  const mt5 = { connected, process_running: true, generation, account_server: broker, account_currency: 'USD',
    clock_offset_seconds: 10800, account_login: 123 }
  return { api_version: '1', bridge: { status: 'running', started_at: 1, now: now + clockOffset }, mt5,
    mt5_terminal_id: 'terminal-fixture', mt5_terminals: [
      { ...mt5, id: 'terminal-fixture', label: broker, last_success_at: ++healthSample },
      { id: 'classic-fixture', label: classicServer, connected: classicConnected, process_running: classicConnected,
        account_server: classicConnected ? classicServer : null, account_login: classicConnected ? 321 : null,
        generation: classicConnected ? 777 : 0, clock_offset_seconds: classicClock },
    ], calendar: { status: 'live', instance_id: 'fixture', server_utc_offset_seconds: 10800 }, operations: {} }
}
let wildcardFixture = { schema: 1, revision: 0, items: [] }
let holdProfileRange = false, finishProfileRange, profileLivePeak = 111000
let replayTickStart, retryReplayTicks = false
let mt5Positions = [], mt5Limits = [], mt5Closed = []
let mt5LimitHistory
let paperMaCandles = []
let maAlertCandles = []
let replayProfileChangeAt = null
let preloadJob = null
const preloadCommands = []
const preloadSymbolGroups = {
  'Currency indices': 'USDX EURX JPYX GBPX CHFX CADX AUDX NZDX'.split(' '),
  'Forex majors': 'AUDUSD EURUSD GBPUSD NZDUSD USDCAD USDCHF USDJPY'.split(' '),
  'Forex crosses': 'AUDCAD AUDCHF AUDJPY AUDNZD CADCHF CADJPY CHFJPY EURAUD EURCAD EURCHF EURGBP EURJPY EURNZD GBPAUD GBPCAD GBPCHF GBPJPY GBPNZD NZDCAD NZDCHF NZDJPY'.split(' '),
}
globalThis.fetch = (url, options = {}) => {
  const u = String(url); requests.push(u)
  const terminal = options.headers?.['X-Fyodor-Terminal']
  if (u.startsWith('/api/v1/daily-range?')) {
    const query = new URL(u, 'http://localhost').searchParams
    const monday = Number(query.get('week_start')), lots = Number(query.get('lots'))
    return Promise.resolve({ ok: true, json: async () => ({ currency: 'USD', sizing_symbol: query.get('symbol'), volume_min: .01, volume_max: 10, volume_step: .01,
      volume_valid: true, days: [{ day: monday, direction: 'up', amount: 256 * lots },
        { day: monday + 86400, direction: 'down', amount: 600 * lots },
        { day: monday + 3 * 86400, direction: 'up', amount: 750 * lots }] }) })
  }
  if (u === '/api/v1/technical/candles?symbol=CADCHFc&timeframe=M1&count=175') {
    return Promise.resolve({ ok: true, json: async () => ({ symbol: 'CADCHFc', timeframe: 'M1', source_generation: generation, bars: maAlertCandles }) })
  }
  if (u.startsWith('/api/v1/technical/candles?') && paperMaCandles.length) {
    const query = new URL(u, 'http://localhost').searchParams
    assert.equal(query.get('timeframe'), 'M30')
    const before = Number(query.get('before'))
    const available = paperMaCandles.filter(bar => bar.time < before)
    const count = Number(query.get('count'))
    return Promise.resolve({ ok: true, json: async () => ({ symbol: query.get('symbol'), timeframe: query.get('timeframe'),
      source_generation: generation, bars: available.slice(-count), has_older: available.length > count }) })
  }
  if (u.startsWith('/api/v1/trading?')) {
    const symbol = new URL(u, 'http://localhost').searchParams.get('symbol')
    if (terminal === 'classic-fixture') return Promise.resolve({ ok: true, json: async () => ({
      login: '321', server: classicServer, currency: 'USD', can_trade: classicConnected, netting: false, symbol, positions: [], limits: [],
      quote: { bid: classicQuote.bid, ask: classicQuote.ask, digits: 5, price_step: .00001,
        tick_profit: 1, tick_loss: 1, stop_distance: .0001, volume_min: .01, volume_max: 10,
        volume_step: .01, buy: true, sell: true, fresh: true, limit_time: 'gtc' },
    }) })
    const quote = quotes.find(row => row.symbol === symbol)
    return Promise.resolve({ ok: true, json: async () => ({ login: '123', server: 'Pepperstone-Demo', currency: 'USD', can_trade: true,
      symbol, positions: mt5Positions, limits: mt5Limits, quote: quote ? { bid: quote.bid, ask: quote.ask, digits: quote.precision, price_step: 0.00001,
        tick_profit: 1, tick_loss: 1,
        stop_distance: 0.0001, volume_min: 0.01, volume_max: 10, volume_step: 0.01, buy: true, sell: true, fresh: true, limit_time: 'gtc' } : null }) })
  }
  if (u === '/api/v1/trading/orders' && classicConnected) {
    multiTerminalTrades.push({ terminal, ...JSON.parse(options.body) })
    return Promise.resolve({ ok: true, json: async () => ({ status: 'unknown', message: 'Waiting to verify the demo order.' }) })
  }
  if (u.startsWith('/api/v1/trading/receipts/') && multiTerminalTrades.length) {
    assert.equal(terminal, 'classic-fixture')
    assert.ok(u.endsWith(multiTerminalTrades.at(-1).request_id))
    return Promise.resolve({ ok: true, json: async () => ({ status: 'done', message: 'Demo order accepted.' }) })
  }
  if (u === '/api/v1/trading/strategy' && options.method === 'POST') {
    const edit = JSON.parse(options.body)
    assert.deepEqual(edit.position_basis, { side: 'buy', entry: 1.15, volume: 0.01 })
    mt5Positions = mt5Positions.map(row => row.ticket === edit.ticket ? { ...row, strategy: edit.strategy,
      sl: edit.sl, tp: edit.tp, strategy_revision: edit.strategy_revision + 1,
      strategy_pending_milestones: [{ index: 1, trigger: 1.17, stop: 1.15, start: 1.15 }] } : row)
    return Promise.resolve({ ok: true, json: async () => ({ status: 'done', message: 'Position strategy saved.' }) })
  }
  if (u === '/api/v1/trading/close' && options.method === 'POST') {
    const close = JSON.parse(options.body)
    mt5Positions = mt5Positions.filter(row => row.ticket !== close.ticket)
    return Promise.resolve({ ok: true, json: async () => ({ status: 'done', message: 'Position closed.' }) })
  }
  if (u === '/api/v1/trading/limits/cancel' && options.method === 'POST') {
    const { cancel_order_ticket } = JSON.parse(options.body)
    mt5Limits = mt5Limits.filter(row => row.ticket !== cancel_order_ticket)
    return Promise.resolve({ ok: true, json: async () => ({ status: 'done', message: 'Limit order canceled.' }) })
  }
  if (u.startsWith('/api/v1/trading/history?')) return Promise.resolve({ ok: true, json: async () => ({
    login: '123', server: 'Pepperstone-Demo', currency: 'USD', rows: mt5Closed, next_before: null,
  }) })
  if (u.startsWith('/api/v1/volume-profile/preload')) {
    if (options.method === 'POST') {
      const parsed = new URL(u, 'http://localhost')
      preloadCommands.push(parsed)
      if (parsed.pathname.endsWith('/preload')) {
        const symbol = parsed.searchParams.get('symbol')
        preloadJob = { state: 'running', symbol: symbol ?? 'EURGBP', symbol_start: null, available_symbols: 0,
          completed_symbols: 0, total_symbols: symbol ? 1 : 36, completed_chunks: 0, total_chunks: 0, incomplete_symbols: [] }
      } else {
        const action = parsed.pathname.split('/').at(-1)
        preloadJob = { ...preloadJob, state: { pause: 'paused', resume: 'running', cancel: 'cancelled' }[action] }
      }
    }
    return Promise.resolve({ ok: true, json: async () => ({ job: preloadJob, exact_ticks: true, symbol_groups: preloadSymbolGroups }) })
  }
  if (u.startsWith('/api/v1/candle-ticks?')) return Promise.resolve({ ok: true,
    json: async () => ({ up: 62, down: 38, flat: 7, unknown: 2, synthetic: false }) })
  if (u.startsWith('/api/v1/reaction-history?')) {
    const query = new URL(u, 'http://localhost').searchParams
    assert.equal(query.get('generation'), String(generation))
    assert.equal(query.has('timeframe'), false)
    return Promise.resolve({ ok: true, json: async () => ({ bars, has_older: false }) })
  }
  if (u.startsWith('/api/v1/reaction-quotes?')) {
    const query = new URL(u, 'http://localhost').searchParams
    assert.equal(query.get('generation'), String(generation))
    assert.ok(Number(query.get('end_ms')) - Number(query.get('start_ms')) <= 300_000)
    assert.equal(query.has('timeframe'), false)
    return Promise.resolve({ ok: true, json: async () => ({ quotes: [] }) })
  }
  if (u.startsWith('/api/v1/candle-replay?')) {
    const query = new URL(u, 'http://localhost').searchParams
    assert.equal(query.get('generation'), String(generation))
    const candle = bars.find(row => row.time === Number(query.get('start')))
    if (candle.time === replayTickStart) return Promise.resolve({ ok: true,
      json: async () => ({ open: candle.open, frames: [[900000, candle.open, candle.open, candle.open, 1],
        [2700000, candle.high, candle.low, candle.close, candle.tick_volume]] }) })
    if (!retryReplayTicks) {
      retryReplayTicks = true
      return Promise.resolve({ ok: false, status: 502, json: async () => ({ detail: { message: 'Tick read interrupted' } }) })
    }
    return Promise.resolve({ ok: true, json: async () => ({ frames: [] }) })
  }
  if (u.startsWith('/api/v1/volume-profile?')) {
    const end = Number(new URL(u, 'http://localhost').searchParams.get('end'))
    const peak = replayProfileChangeAt !== null && end >= replayProfileChangeAt && end < replayProfileChangeAt + 4 * 3600
      ? 113000 : profileLivePeak
    return Promise.resolve({ ok: true, json: async () => ({
      digits: 5, levels: [[110000, 30], [peak, 75], [115000, 10]],
      missing_minutes: 0, source_generation: generation, method: 'ticks',
    }) })
  }
  if (u.startsWith('/api/v1/volume-profile/range?')) {
    const frame = { done: false, checked: 1, total: 2, incomplete: false, digits: 5, levels: [[112000, 20]],
      source_generation: generation, method: 'ticks' }
    const chunk = JSON.stringify(frame)
    const text = new TextEncoder()
    const body = new ReadableStream({ start(controller) {
      const finish = () => {
        controller.enqueue(text.encode(chunk.slice(0, 15)))
        controller.enqueue(text.encode(chunk.slice(15) + '\n' + JSON.stringify({ ...frame, done: true, checked: 2, levels: [[112000, 40]] }) + '\n'))
        controller.close()
      }
      if (holdProfileRange) {
        controller.enqueue(text.encode(JSON.stringify({ ...frame, digits: null, checked: 0, levels: [] }) + '\n'))
        finishProfileRange = finish
      } else finish()
    } })
    return Promise.resolve(new Response(body))
  }
  if (u.startsWith('/api/v1/candle-tick-history?')) {
    const starts = new URL(u, 'http://localhost').searchParams.getAll('start').map(Number)
    return Promise.resolve({ ok: true, json: async () => ({ rows: starts.map(time =>
      ({ time, up: time === bars.at(-4)?.time ? 2 : time === bars.at(-3)?.time ? 7 : 11, down: 7, flat: 3, unknown: 0 })) }) })
  }
  if (u.startsWith('/api/v1/currency-activity?')) return Promise.resolve({ ok: true,
    json: async () => ({ rows: [{ currency: 'GBP', updates: 125, missing: [] }, { currency: 'JPY', updates: null, missing: ['GBPJPY'] }] }) })
  if (u.startsWith('/storage-api/wildcards')) {
    if (options.method === 'POST') wildcardFixture = { ...wildcardFixture, revision: wildcardFixture.revision + 1, items: [...wildcardFixture.items,{id:String(wildcardFixture.revision),...JSON.parse(options.body)}] }
    return Promise.resolve({ ok: true, json: async () => structuredClone(wildcardFixture) })
  }
  if (u === '/storage-api/news-flow/sources') return Promise.resolve({ ok: true, json: async () => ({ sources: [
    { id: 'reuters', name: 'Reuters', url: 'https://example.com/rss', last_success: now, error: '' },
  ] }) })
  if (u.startsWith('/storage-api/news-flow/items')) return Promise.resolve({ ok: true, json: async () => ({ items: [
    { id: 'news-1', source_id: 'reuters', source_name: 'Reuters', publisher: 'Reuters', title: 'Reuters headline',
      summary: '', url: 'https://example.com/story', published_at: now - 60000, first_seen: now },
  ], total: 1 }) })
  if (u === '/storage-api/news-flow/history') return Promise.resolve({ ok: true, json: async () => ({ searched: 0, cached: 0, found: 0, unsupported: ['Reuters'], errors: [] }) })
  if (u === '/storage-api/market-watch/daily') {
    const body = JSON.parse(options.body)
    return Promise.resolve({ ok: true, json: async () => ({ source_id: broker, generation,
      day: Math.floor((now / 1000 + 10800) / 86400) * 86400, observed_at: now / 1000,
      symbols: Object.fromEntries(body.symbols.map(symbol => [symbol, { open: 1.1, high: 1.2, low: 1, checked_at: now / 1000 }])) }) })
  }
  if (u === '/storage-api/heatmap/baskets') {
    const body = JSON.parse(options.body)
    return Promise.resolve({ ok: true, json: async () => ({ source_id: body.source_id, generation: body.generation, sampling: 'M1', days: {}, pending: 0 }) })
  }
  if (u === '/storage-api/heatmap/history') {
    const body = JSON.parse(options.body), today = new Date(now + 3 * 3600000).toISOString().slice(0, 10)
    const midnight = Date.parse(`${today}T00:00:00Z`) / 1000
    return Promise.resolve({ ok: true, json: async () => ({ schema: 1, source_id: broker, generation,
      year: body.year, today, observed_at: now / 1000, revision: 'a'.repeat(64), pending: 0,
      symbols: Object.fromEntries(body.symbols.map(symbol => [symbol, { availability: 'available', checked_at: now / 1000,
        bars: Array.from({ length: 5 }, (_, i) => ({ time: midnight - (4 - i) * 86400, open: 100, low: 99, high: 110, close: 100 + i })) }])) }) })
  }
  if (u.startsWith('/alarm-api/alarms')) return Promise.resolve({ ok: true, json: async () => ({ application: 'fyodor-alarms', schedule_schema: 2, revision: 1, now,
    settings: { enabled: true, release_minutes: 2 }, native_available: true, schedule_error: null, refreshed_at: now / 1000, jobs: [],
    events: [] }) })
  if (u.startsWith('/storage-api/highlights')) return Promise.resolve({ ok: true, json: async () => ({ source_id: broker, revision: 'fixture-pins', items: [] }) })
  if (u.startsWith('/storage-api/alert-calendar')) {
    const params = new URL(u, 'http://localhost').searchParams
    const date = params.get('date')
    return Promise.resolve({ ok: true, json: async () => ({ source_id: params.get('source_id'), date, revision: String(calendarRevision),
      source: { publisher_status: 'live' }, coverage: {}, events: events.filter(event => event.release_at !== null
        ? new Date(event.release_at + 7 * 3600000).toISOString().slice(0, 10) === date
        : new Date(event.server_time_seconds * 1000).toISOString().slice(0, 10) === date) }) })
  }
  if (u.startsWith('/storage-api/recent-calendar')) {
    const q = new URL(u, 'http://localhost').searchParams
    const from = Number(q.get('from_utc_ms')), to = Number(q.get('to_utc_ms')), currencies = q.get('currencies').split(',')
    return Promise.resolve({ ok: true, json: async () => ({ source_id: q.get('source_id'), from_utc_ms: from, to_utc_ms: to,
      currencies, source_available: true, events: events.filter(event => currencies.includes(event.currency)
        && event.release_at !== null && event.release_at >= from && event.release_at <= to) }) })
  }
  if (u.startsWith('/storage-api/currency-ledger')) {
    const q = new URL(u, 'http://localhost').searchParams, year=Number(q.get('year')), revision = 'e'.repeat(64)
    const registry = JSON.parse(fs.readFileSync(new URL('../../config/calendar-measures.json', import.meta.url), 'utf8'))
    const day = new Date(now - 86400000).toISOString().slice(0,10),currencies=[q.get('scope').slice(0,3),q.get('scope').slice(3)]
    return Promise.resolve({ ok: true, json: async () => q.get('after_revision') === revision
      ? { schema: 1, broker, year, currencies, revision, unchanged: true }
      : { schema: 1, broker, year, min_year:2015,max_year:2026,revision, currencies, from_date: `${year}-01-01`, through_date: `${year}-12-31`,
          metrics: registry.metrics.filter(m => currencies.includes(m.currency) && (m.id.endsWith('.rate')||['usd.cpi-yoy','usd.cpi-mom'].includes(m.id))).map(m => ({ ...m,
            country:m.broker_country,event_id:m.broker_event_id,source_url: registry.sources[m.source].url, entries: [{ value_id: m.id, event_id: m.broker_event_id,
              name: m.label, value: m.currency === 'USD' ? 4 : 2.5, previous: m.currency === 'USD' ? 4 : 2.25,
              revised_previous: null, forecast: null, period: day, at: now-86400000, date: day, day,
              availability: 'observed', known_at: now-86400000, captured_at: new Date(now-86400000).toISOString() }] })) } })
  }
  if (u.startsWith('/storage-api/health')) return Promise.resolve({ ok: true, json: async () => ({ revision: calendarRevision,
    sources: [{ id: broker, publisher_status: 'live', server_now: now / 1000, instance_id: 'fixture' }], collector_error: null }) })
  if (u.startsWith('/storage-api/calendar')) {
    const params = new URL(u, 'http://localhost').searchParams, ids = params.get('event_ids')?.split(',') ?? null
    return Promise.resolve({ ok: true, json: async () => ({ source_id: broker, revision: calendarRevision, timestamp_convention: 'trade_server_time', time_basis: 'chart',
      event_ids: ids, events: events.filter(event => (!params.get('currencies') || params.get('currencies').split(',').includes(event.currency)) && (!ids || ids.includes(event.event_id)) && event.chart_time_seconds >= Number(params.get('from_server_seconds')) &&
        event.chart_time_seconds <= Number(params.get('to_server_seconds'))), coverage: {}, next_cursor: null }) })
  }
  if (u.includes('/activity')) return Promise.resolve({ ok: true, json: async () => ({ events: [], latest_sequence: 0 }) })
  if (u.endsWith('/news-flow/notifications')) return Promise.resolve({ ok: true, json: async () => ({ mode: 'off', max_age_seconds: 86400, unified_alerts: true, connection: null, error: '', last_sent: null }) })
  if (u.includes('/news-flow/notifications/rules')) return Promise.resolve({ ok: true, json: async () => ({ mode: 'off' }) })
  const name = u.includes('/market-watch') ? 'watch' : u.includes('/ohlc') ? 'ohlc' : u.includes('/chart/candles') ? 'pinned' : 'health'
  return new Promise((resolve, reject) => {
    const queue = pending.get(name) ?? []; queue.push({ url: u, terminal, resolve, reject, signal: options.signal }); pending.set(name, queue)
    options.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
  })
}
const { createRoot } = await import('react-dom/client')
// SSR drops CSS imports; include the real layout rules for chart containment checks.
const layoutStyles = document.createElement('style')
layoutStyles.textContent = ['terminal-shell/terminal-shell.layout.css', 'market-data/candlestick-chart/market-candlestick-chart.css']
  .map(file => fs.readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')).join('\n')
document.head.appendChild(layoutStyles)
const container = document.createElement('div'); document.body.appendChild(container)
const root = createRoot(container)
function assertChartContainment() {
  const row = container.querySelector('.chart-workspace-row'), grid = row.querySelector(':scope > .chart-grid'), frame = grid.querySelector(':scope > .chart-frame')
  assert.equal(dom.getComputedStyle(row).display, 'flex', 'The chart row distributes its bounded height to the chart and side panels')
  assert.equal(parseFloat(dom.getComputedStyle(row).minHeight), 0)
  assert.equal(dom.getComputedStyle(grid).flexGrow, '1', 'The chart grid fills the row beside the side panels')
  assert.equal(parseFloat(dom.getComputedStyle(frame).minWidth), 0)
  assert.equal(dom.getComputedStyle(frame).position, 'relative', 'Chart canvases and calendar overlays stay anchored inside the chart frame')
  const host = frame.querySelector('.market-chart-host')
  assert.ok(host)
  assert.equal(dom.getComputedStyle(host).position, 'absolute')
}
const props = element => element[Object.getOwnPropertyNames(element).find(key => key.startsWith('__reactProps$'))]
async function reply(name) {
  await React.act(async () => {
    const request = pending.get(name)?.shift(); assert.ok(request, `Pending ${name} reply`)
    if (name === 'health' && failHealth) { request.reject(new Error('Bridge offline')); return }
    let body = health()
    const classic = request.terminal === 'classic-fixture'
    if (name === 'watch') body = { symbols: (classic ? classicQuotes : quotes).map(quote => ({ ...quote })),
      observed_at: ++observed, source_generation: classic ? 777 : generation }
    if (name === 'ohlc' || name === 'pinned') {
      const params = new URL(request.url, 'http://localhost').searchParams, start = Number(params.get('start_pos')), count = Number(params.get('count'))
      const symbol = params.get('symbol')
      const history = classic ? bars.map(row => ({ ...row, time: row.time - 7200 })) : symbol === 'TEST1' && mt5LimitHistory ? mt5LimitHistory : bars
      const end = history.length - start, next = start + count
      body = { symbol, timeframe: params.get('timeframe'), bars: history.slice(Math.max(0, end - count), end).map(bar => ({ ...bar })),
        start_pos: start, next_start_pos: next, has_older: next < history.length, observed_at: ++observed, source_generation: classic ? 777 : generation }
    }
    request.resolve({ ok: true, json: async () => body })
  })
}
async function tick(name, ms) {
  const timer = [...timers].find(([, t]) => t.fn.name === name && t.ms === ms)
  assert.ok(timer, `${name}/${ms} timer`); timers.delete(timer[0])
  await React.act(async () => { void timer[1].fn() })
}
const button = label => [...container.querySelectorAll('button')].find(element => element.textContent.trim().replace(/^⚙\s*/, '').startsWith(label))
async function click(element) { assert.ok(element); await React.act(async () => element.click()) }
function assertQuiet(label, workspace = false) {
  for (const key of ['quoteRows', 'chartRender', 'setData', 'update', 'futureSetData', 'futureUpdate', 'priceSpaceSeed', 'rsiCandle', 'rsiSetData', 'rsiUpdate', 'workerPosts', 'tradeLineCreates', 'tradeMarkerCreates', ...(workspace ? ['workspace'] : [])])
    assert.equal(counters[key] ?? 0, 0, `${label}: ${key} must remain unchanged`)
}
let append
try {
  const { FyodorTerminalShell } = await server.ssrLoadModule('./src/terminal-shell/FyodorTerminalShell.tsx')
  const { ActivityLogProvider } = await server.ssrLoadModule('./src/system-observability/activity-log/activity-log-store.tsx')
  const { useActivityActions } = await server.ssrLoadModule('./src/system-observability/activity-log/use-activity-log.ts')
  function CommandOnly() {
    count('commandSubscriber')
    const actions = useActivityActions()
    React.useEffect(() => { append = actions.appendActivity }, [actions])
    return null
  }
  await React.act(async () => root.render(React.createElement(ActivityLogProvider, null,
    React.createElement(FyodorTerminalShell), React.createElement(CommandOnly))))
  const savedGroups = () => JSON.parse(localStorage.getItem('fyodor.chart-groups.v1'))
  assert.deepEqual(savedGroups().groups, [{ id: 1, name: 'Group 1', charts: legacyCharts }], 'Existing charts migrate into the first group')
  assertChartContainment()
  await reply('health'); await reply('watch')
  while (pending.get('ohlc')?.length) await reply('ohlc')
  assert.equal(counters.priceSpaceSeed, 100, 'Price-space initialization reads a bounded 100-candle tail')
  assert.equal(container.querySelector('[aria-label="Market Watch column"]').value, 'daily', 'Market Watch defaults to Daily %')
  assert.equal(container.querySelector('.quote-summary'), null, 'Bid/Ask is removed from the chart header')
  assert.equal(container.querySelectorAll('.session-timeline-labels span').length, 4)
  assert.doesNotMatch(container.querySelector('.active-market').textContent, /Today:/)
  const selectMarketMetric = metric => React.act(async () => {
    const select = container.querySelector('[aria-label="Market Watch column"]')
    select.value = metric
    select.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  const spreadInHeader = () => container.querySelector('.market-title-row [title="Spread in MT5 points"]')
  const originalMarketQuote = quotes[0]
  quotes[0] = { ...originalMarketQuote, bid: 1.1, ask: 1.10012, point: .00001 }
  await tick('poll', 2500); await reply('watch')
  await selectMarketMetric('spread')
  assert.equal(localStorage.getItem('fyodor.market-watch.metric.v1'), 'spread')
  assert.equal(container.querySelector('.market-watch-date'), null)
  assert.equal(container.querySelector('.market-watch-row.selected [title="Spread in MT5 points"]').textContent, '12')
  assert.equal(spreadInHeader().textContent, '12')
  await click(container.querySelector('[aria-label="Collapse Market Watch"]'))
  quotes[0] = { ...quotes[0], ask: 1.10016 }
  await tick('poll', 2500); await reply('watch')
  assert.equal(spreadInHeader().textContent, '16', 'The collapsed watchlist still updates the header spread')
  await click(container.querySelector('[aria-label="Show Market Watch"]'))
  assert.equal(container.querySelector('[aria-label="Market Watch column"]').value, 'spread')
  await selectMarketMetric('daily')
  quotes[0] = originalMarketQuote
  await tick('poll', 2500); await reply('watch')
  assert.ok(container.querySelector('.market-watch-date'))
  assert.match(container.querySelector('.market-title-row').textContent, /%$/)
  reset()
  await tick('pollDaily', 5000)
  assertQuiet('Unchanged daily candle poll', true)
  assert.equal(container.querySelector('[data-currency-summary]'), null, 'The retired Fundamentals projection is absent')
  const beforeSummaryClock = { ...counters }
  await React.act(async () => [...intervals.values()].find(timer => timer.ms === 30000).fn())
  for (const key of ['workspace', 'chartRender', 'setData', 'update', 'futureSetData', 'futureUpdate', 'quoteRows'])
    assert.equal(counters[key], beforeSummaryClock[key], `Currency summary clock leaves ${key} unchanged`)
  const inspectorQuery = requests.find(url => url.startsWith('/storage-api/calendar') && new URL(url, 'http://localhost').searchParams.has('currencies'))
  assert.ok(inspectorQuery)
  const queryRange = new URL(inspectorQuery, 'http://localhost').searchParams
  const { utcToChartClock } = await server.ssrLoadModule('./src/appearance/time-display/chart-clock.ts')
  const clockScope = { brokerId: broker, brokerOffsetSeconds: 10800 }
  const selectedStart = utcToChartClock(Date.UTC(2025, 9, 8), clockScope) / 1000
  const selectedEnd = utcToChartClock((Math.floor(now / 86400000) + 91) * 86400000, clockScope) / 1000
  const queriedStart = Number(queryRange.get('from_server_seconds')), queriedEnd = Number(queryRange.get('to_server_seconds'))
  assert.ok(queriedStart <= selectedStart && queriedEnd >= selectedEnd, 'Inspector retains the full selected date window')
  assert.ok(selectedStart - queriedStart + queriedEnd - selectedEnd <= 2 * 3600,
    'Inspector padding is bounded to legacy policy companions; presentation does not fetch unrelated weeks')
  const flush = async () => React.act(async () => { for (const [id, fn] of frames) { frames.delete(id); fn() } })
  await flush()
  assert.equal(plotted.length, 800)
  assert.equal(container.querySelector('.chart-axis-year').textContent, '2026')
  assert.equal(Math.floor(futureTimes.at(-1).time / 86400), Math.floor(plotted.at(-1).time / 86400) + 90)
  assert.equal(container.querySelector('[aria-label="Volume settings"] svg').outerHTML, container.querySelector('[aria-label="RSI settings"] svg').outerHTML, 'Volume and RSI use the identical gear icon')
  const indicatorControls = container.querySelector('[aria-label="Show RSI"]').parentElement
  assert.equal(container.querySelector('[aria-label="Show Volume"]').parentElement.nextElementSibling, indicatorControls, 'Volume sits beside RSI')
  const showMarketStructure = container.querySelector('[aria-label="Show Market Structure"]')
  const showProfile = container.querySelector('[aria-label="Show Volume Profile"]')
  assert.equal(showProfile.textContent, 'VP')
  assert.equal(showProfile.parentElement.nextElementSibling, showMarketStructure.parentElement, 'VP sits immediately left of MS')
  const profileRequests = () => requests.filter(url => url.startsWith('/api/v1/volume-profile?'))
  assert.equal(profileRequests().length, 0, 'VP reads no tick history until enabled')
  const beforeProfilePrimitives = new Set(primitives)
  const beforeProfileRange = { ...logicalRange }
  await click(showProfile); await flush()
  assert.equal(panes.length, 1, 'VP overlays the price pane')
  await tick('load', 175); await flush()
  const profileControls = () => container.querySelector('[aria-label="Tick Volume Profile"]')
  const profileModeButton = mode => profileControls().querySelector(`button[aria-label="${mode}"]`)
  assert.ok(profileControls().closest('.market-chart-vp-toolbar'), 'VP controls use the reserved row above the plot')
  assert.ok(!profileControls().closest('.chart-frame-plot'))
  assert.equal(profileModeButton('Automatic').getAttribute('aria-pressed'), 'true')
  assert.equal(profileModeButton('Manual').textContent, 'M')
  assert.equal(profileModeButton('Automatic').textContent, 'A')
  assert.match(profileControls().textContent, /Near (POC|HVN|LVN) .*away\s*\|\s*Was at —/)
  const vpZoneSound = () => profileControls().querySelector('[aria-label="Sound on Volume Profile band entry"]')
  const vpPocSound = () => profileControls().querySelector('[aria-label="Sound on Volume Profile POC change"]')
  assert.equal(vpZoneSound().checked, false)
  assert.equal(vpPocSound().checked, false)
  await click(vpZoneSound())
  assert.equal(vpZoneSound().checked, true)
  assert.equal(savedGroups().groups[0].charts.tabs[0].soundOnVpChange, true)
  await click(vpZoneSound())
  await click(vpPocSound())
  assert.equal(vpZoneSound().checked, false)
  assert.equal(vpPocSound().checked, true)
  assert.equal(savedGroups().groups[0].charts.tabs[0].soundOnVpPocChange, true)
  await click(vpPocSound())
  assert.equal(profileControls().querySelector('[aria-label="Volume profile side"]'), null)
  await click(profileModeButton('Manual'))
  const cameraLoad = async () => {
    if ([...timers.values()].some(timer => timer.fn.name === 'sampleViewport')) await tick('sampleViewport', 90)
    await tick('load', 0); await flush()
  }
  await cameraLoad()
  const profileModes = profileControls().querySelector('[aria-label="Volume profile range"]')
  assert.equal(profileModes.value, 'visible')
  assert.equal(profileModes.querySelector('option[value="visible"]').textContent, 'Follow Camera')
  const containsWindow = (from, to) => profileRequests().some(url => {
    const query = new URL(url, 'http://localhost').searchParams
    return query.get('symbol') === 'EURUSD' && Number(query.get('start')) === from && Number(query.get('end')) === to
  })
  const movingIndex = () => Math.min(plotted.length - 1, Math.floor(logicalRange.from + scale.width() * 0.94 / fixtureSpacing))
  const movingStart = () => plotted[movingIndex() - 5].time
  const movingEnd = () => plotted[movingIndex()].time + 3600
  const chartDay = Math.floor((now / 1000 + clockOffset / 1000) / 86400) * 86400
  assert.ok(containsWindow(Math.max(chartDay, movingStart()), Math.min(chartDay + 86400, movingEnd())))
  assert.ok(container.querySelector('[aria-label="Moving Volume Profile window"]'))
  const movingBox = () => container.querySelector('.volume-profile-moving-box')
  const boxX = () => Number(movingBox().getAttribute('x'))
  const boxWidth = () => Number(movingBox().getAttribute('width'))
  const boxRight = () => boxX() + boxWidth()
  for (const spacing of [60, 120, 80]) {
    fixtureSpacing = spacing
    await React.act(async () => scale.setVisibleLogicalRange({ from: 790, to: 790 + scale.width() / spacing - 1 }))
    const barCentersInside = plotted.filter((_, index) => {
      const x = scale.logicalToCoordinate(index)
      return x > boxX() && x < boxRight()
    })
    assert.equal(barCentersInside.length, 6, 'Zoom keeps the same number of actual candles inside the box, even beside future whitespace')
    assert.equal(barCentersInside.at(-1).time + 3600, movingEnd(), 'The box ends at the selected candle')
  }
  await React.act(async () => scale.setVisibleLogicalRange(beforeProfileRange))
  assert.match(profileControls().textContent, /POC \(1\.11/)
  const fills = [], profileStrokes = [], paintedBoxes = [], fillStyles = []
  const target = { useMediaCoordinateSpace: draw => draw({ mediaSize: { width: 900, height: 420 }, context: {
    save() {}, restore() {}, setLineDash() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() { profileStrokes.push(this.strokeStyle) },
    strokeRect() { paintedBoxes.push(this.strokeStyle) }, fillRect(x) { fills.push(x); fillStyles.push([this.fillStyle, this.globalAlpha]) }, fillText() {},
  } }) }
  const drawProfile = () => React.act(() => {
    fills.length = 0
    profileStrokes.length = 0
    paintedBoxes.length = 0
    fillStyles.length = 0
    for (const primitive of primitives) if (!beforeProfilePrimitives.has(primitive)) {
      for (const view of primitive.paneViews()) view.renderer().draw(target)
    }
    assert.ok(fills.length, 'VP renders price bins in the chart primitive')
  })
  drawProfile()
  assert.ok(fills.every(x => x > 700), 'Right placement starts from the right chart edge')
  const chooseProfile = async (label, value) => React.act(async () => {
    const select = container.querySelector(`[aria-label="${label}"]`)
    select.value = value
    select.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  await click(container.querySelector('[aria-label="Volume Profile settings"]'))
  const movableProfileDialog = container.querySelector('.vp-settings-dialog')
  const profileTitleBar = movableProfileDialog.querySelector('header')
  movableProfileDialog.getBoundingClientRect = () => new dom.DOMRect(235, 90, 430, 420)
  movableProfileDialog.parentElement.getBoundingClientRect = () => new dom.DOMRect(0, 0, 900, 600)
  const profileDragCaptures = []
  profileTitleBar.setPointerCapture = id => profileDragCaptures.push(id)
  const profileDrag = (type, clientX, clientY, target = profileTitleBar) => React.act(async () =>
    target.dispatchEvent(new dom.PointerEvent(type, { bubbles: true, button: 0, pointerId: 15, clientX, clientY })))
  const profileDialogOffset = (dialog = movableProfileDialog) => ['--vp-dialog-x', '--vp-dialog-y'].map(key => dialog.style.getPropertyValue(key))
  assert.deepEqual(profileDialogOffset(), ['', ''], 'The settings window opens centered')
  await profileDrag('pointerdown', 300, 108)
  await profileDrag('pointermove', 430, 68)
  assert.deepEqual(profileDialogOffset(), ['130px', '-40px'])
  await profileDrag('pointerup', 430, 68)
  assert.deepEqual(JSON.parse(localStorage.getItem('fyodor.indicators.volume-profile-settings-offset.v1')), { x: 130, y: -40 })
  await profileDrag('pointerdown', 785, 80, profileTitleBar.querySelector('button'))
  await profileDrag('pointermove', 475, 98)
  assert.deepEqual(profileDragCaptures, [15], 'The close button does not start a drag')
  assert.deepEqual(profileDialogOffset(), ['130px', '-40px'], 'The window stays in place after the pointer is released')
  await click(button('Style'))
  const rangeStyles = [...container.querySelectorAll('[role="dialog"] fieldset')].find(fieldset => fieldset.querySelector('legend').textContent === 'Range box')
  const rangeColor = '#b73d69', rangeOpacity = '47'
  await React.act(async () => props(rangeStyles.querySelector('input[type="color"]')).onChange({ target: { value: rangeColor } }))
  await React.act(async () => props(rangeStyles.querySelector('input[type="range"]')).onChange({ target: { value: rangeOpacity } }))
  assert.equal(rangeStyles.querySelector('output').textContent, '47%')
  assert.equal(movingBox().getAttribute('fill-opacity'), '0.08', 'Draft box settings wait for confirmation')
  const histogramPlacement = container.querySelector('[role="dialog"] select')
  await React.act(async () => {
    histogramPlacement.value = 'left'
    histogramPlacement.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  await click(container.querySelector('[role="dialog"] button[type="submit"]'))
  assert.equal(movingBox().getAttribute('fill'), rangeColor)
  assert.equal(movingBox().getAttribute('stroke'), rangeColor)
  assert.equal(movingBox().getAttribute('fill-opacity'), '0.47')
  assert.deepEqual(JSON.parse(localStorage.getItem('fyodor.indicators.volume-profile.v1')).rangeBox, { color: rangeColor, opacity: 47 })
  assert.equal(profileControls().querySelector('[aria-label="Volume profile side"]'), null)
  drawProfile()
  assert.ok(fills.every(x => x === 4), 'Left placement starts from the left chart edge')
  const beforeHistoric = requests.length
  for (const from of [737, 736, 735]) {
    await React.act(async () => scale.setVisibleLogicalRange({ from, to: 750 }))
    drawProfile()
    assert.match(profileControls().textContent, /POC \(1\.11.*Updating tick history/, 'Pan keeps the last profile through the loading debounce')
  }
  holdProfileRange = true
  await cameraLoad()
  const historicalProfiles = requests.slice(beforeHistoric).filter(url => url.startsWith('/api/v1/volume-profile'))
  assert.equal(historicalProfiles.length, 1, 'Historical Follow Mode ranges use one streamed request')
  const historicalQuery = new URL(historicalProfiles[0], 'http://localhost').searchParams
  assert.equal(Number(historicalQuery.get('start')), movingStart())
  assert.equal(Number(historicalQuery.get('end')), movingEnd())
  drawProfile()
  assert.match(profileControls().textContent, /POC \(1\.11.*0\/2 days checked/, 'An empty progress frame preserves the previous histogram and POC')
  holdProfileRange = false
  await React.act(async () => finishProfileRange()); await flush()
  assert.match(profileControls().textContent, /POC \(1\.12/, 'The streamed profile updates the price pane')
  const beforeShift = requests.length
  await React.act(async () => scale.setVisibleLogicalRange({ from: 736, to: 751 }))
  await cameraLoad()
  const edges = requests.slice(beforeShift).filter(url => url.startsWith('/api/v1/volume-profile/range?'))
    .map(url => new URL(url, 'http://localhost').searchParams)
  assert.equal(edges.length, 2, 'An overlapping pan reads only the entering and leaving edges')
  assert.ok(edges.every(edge => Number(edge.get('end')) - Number(edge.get('start')) === 3600))
  await React.act(async () => scale.setVisibleLogicalRange({ from: 787, to: 795 }))
  await cameraLoad()
  assert.ok(containsWindow(Math.max(chartDay, movingStart()), movingEnd()), 'The moving window keeps its lookback while the chart moves')
  await chooseProfile('Volume profile range', 'fixed')
  assert.match(profileControls().textContent, /POC \(—\)/, 'Fixed mode waits for its own range')
  await click(button('Draw range'))
  const picker = container.querySelector('[aria-label="Draw volume profile range"]')
  for (const [type, x, y] of [['pointerdown', 80, 100], ['pointermove', 240, 160], ['pointerup', 240, 160]]) {
    await React.act(async () => picker.dispatchEvent(new dom.PointerEvent(type, { bubbles: true, button: 0, pointerId: 17, clientX: x, clientY: y })))
    if (type === 'pointermove') {
      assert.equal(picker.querySelector('rect').getAttribute('fill'), rangeColor)
      assert.equal(picker.querySelector('rect').getAttribute('fill-opacity'), '0.47')
    }
  }
  assert.equal(container.querySelector('[aria-label="Draw volume profile range"]'), null)
  await tick('load', 175); await flush()
  assert.ok(containsWindow(plotted[788].time, plotted[790].time + 3600), 'Fixed mode reads every candle selected by the box')
  drawProfile()
  assert.ok(paintedBoxes.includes(rangeColor) && fillStyles.some(([color, alpha]) => color === rangeColor && alpha === 0.47),
    'The fixed range uses the saved fill and outline color')
  const fixedRequests = profileRequests().length
  await React.act(async () => scale.setVisibleLogicalRange(beforeProfileRange))
  await flush()
  assert.equal(profileRequests().length, fixedRequests)
  assert.ok(![...timers.values()].some(timer => timer.fn.name === 'load' && timer.ms === 175), 'Fixed mode keeps its range after pan')
  await React.act(async () => {
    for (const handler of clickListeners) handler({ paneIndex: 0, point: { x: 20, y: 130 } })
  })
  assert.match(profileControls().textContent, /POC/, 'A left-click inside the box leaves it selected')
  const rightClickPrice = async (x, y) => {
    const event = new dom.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x, clientY: y })
    await React.act(async () => chart.chartElement().dispatchEvent(event))
    return event.defaultPrevented
  }
  assert.equal(await rightClickPrice(20, 300), false, 'A right-click outside the box keeps the normal context menu')
  assert.match(profileControls().textContent, /POC/)
  assert.equal(await rightClickPrice(20, 130), true, 'A right-click inside the box clears the range')
  assert.match(profileControls().textContent, /POC \(—\)/)
  assert.match(profileControls().textContent, /Draw a range to start/)
  await chooseProfile('Volume profile range', 'cutoff')
  assert.equal(profileControls().querySelector('select').selectedOptions[0].textContent, 'Vertical Line')
  assert.equal(profileControls().querySelector('[aria-label="Volume profile calculation side"]').value, 'right')
  await click(button('Place line'))
  const placement = container.querySelector('[aria-label="Place volume profile line"]')
  const pointerEvent = async (element, type, x) => React.act(async () =>
    element.dispatchEvent(new dom.PointerEvent(type, { bubbles: true, button: 0, pointerId: 21, clientX: x, clientY: 130 })))
  await pointerEvent(placement, 'pointerdown', 80)
  await pointerEvent(placement, 'pointerup', 80)
  await tick('load', 175); await flush()
  const visibleStart = Math.ceil(beforeProfileRange.from)
  assert.ok(containsWindow(plotted[visibleStart + 1].time, plotted.at(-1).time + 3600), 'The line begins the profile at its candle')
  const cutoffHandle = container.querySelector('[aria-label="Move volume profile line"]')
  const cutoffLine = container.querySelector('[aria-label="Volume profile vertical line"]')
  const requestsBeforeDrag = profileRequests().length
  await pointerEvent(cutoffHandle, 'pointerdown', 80)
  await pointerEvent(cutoffLine, 'pointermove', 240)
  assert.equal(profileRequests().length, requestsBeforeDrag, 'Dragging previews the line without loading a different range')
  await pointerEvent(cutoffLine, 'pointerup', 240)
  await tick('load', 175); await flush()
  assert.ok(containsWindow(plotted[visibleStart + 3].time, plotted.at(-1).time + 3600), 'Dragging updates the start while keeping the latest candle')
  const beforeCalcSide = requests.length
  await chooseProfile('Volume profile calculation side', 'left')
  assert.equal(container.querySelector('[aria-label="Volume profile vertical line"]'), cutoffLine, 'Switching sides keeps the line in place')
  assert.match(profileControls().textContent, /POC \(—\)/, 'Switching sides clears levels from the other side')
  await tick('load', 175); await flush()
  const leftQueries = requests.slice(beforeCalcSide).filter(url => url.startsWith('/api/v1/volume-profile')).map(url =>
    new URL(url, 'http://localhost').searchParams)
  assert.equal(Math.min(...leftQueries.map(query => Number(query.get('start')))), plotted[0].time)
  assert.equal(Math.max(...leftQueries.map(query => Number(query.get('end')))), plotted[visibleStart + 3].time,
    'Left calculation excludes the candle at the line')
  drawProfile()
  assert.ok(fills.every(x => x === 4), 'Calculation side keeps the configured histogram placement')
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.volume-profile.v1')).cutoffSide, 'left')
  await chooseProfile('Volume profile calculation side', 'right')
  await tick('load', 175); await flush()
  await click(container.querySelector('button[aria-label="Volume Profile settings"]'))
  let profileDialog = container.querySelector('[role="dialog"]')
  assert.deepEqual(profileDialogOffset(profileDialog), ['130px', '-40px'], 'Reopening settings restores the last dragged position')
  assert.equal(profileDialog.querySelector('option[value="visible"]').textContent, 'Follow Camera')
  const preloadTimeout = () => profileDialog.querySelector('[aria-label="Preload timeout (seconds)"]')
  const setPreloadTimeout = value => React.act(async () => {
    const input = preloadTimeout()
    input.value = value
    props(input).onChange({ currentTarget: input })
  })
  assert.equal(preloadTimeout().value, '99', 'The moved control reads the existing timeout preference')
  await click(button('Preload EURUSD'))
  assert.equal(preloadCommands.at(-1).searchParams.get('symbol'), 'EURUSD')
  assert.equal(preloadCommands.at(-1).searchParams.get('timeout_seconds'), '99')
  assert.equal(preloadCommands.at(-1).searchParams.has('start'), false)
  assert.match(profileDialog.textContent, /Preloading · 0\/1 symbols · Checking available history for EURUSD/)
  await click(button('Pause preload'))
  assert.match(profileDialog.textContent, /Paused · 0\/1 symbols/)
  await click(container.querySelector('[aria-label="Close Volume Profile settings"]'))
  await click(container.querySelector('button[aria-label="Volume Profile settings"]'))
  profileDialog = container.querySelector('[role="dialog"]')
  assert.match(profileDialog.textContent, /Paused · 0\/1 symbols/, 'Closing settings leaves the preload running independently')
  await setPreloadTimeout('120')
  assert.equal(JSON.parse(localStorage.getItem('fyodor.chart-appearance.v1')).vpPreloadTimeout, 120)
  await click(button('Resume preload'))
  assert.equal(preloadCommands.at(-1).searchParams.get('timeout_seconds'), '120')
  await click(button('Cancel preload'))
  const preloadList = profileDialog.querySelector('details')
  assert.match(preloadList.querySelector('summary').textContent, /View all 36 preload symbols/)
  assert.deepEqual([...preloadList.querySelectorAll('strong')].map(heading => heading.textContent),
    ['Currency indices (8)', 'Forex majors (7)', 'Forex crosses (21)'])
  assert.doesNotMatch(preloadList.textContent, /CNH/)
  const preloadStart = profileDialog.querySelector('input[type="date"]')
  await React.act(async () => props(preloadStart).onChange({ target: { value: '2026-09-01' } }))
  await setPreloadTimeout('')
  await click(button('Preload all 36'))
  assert.equal(preloadCommands.at(-1).searchParams.has('symbol'), false)
  assert.equal(preloadCommands.at(-1).searchParams.has('timeout_seconds'), false)
  assert.equal(preloadCommands.at(-1).searchParams.get('start'), String(Date.UTC(2026, 8, 1) / 1000))
  assert.match(profileDialog.textContent, /Preloading · 0\/36 symbols/)
  preloadJob = { ...preloadJob, state: 'complete', completed_symbols: 36, available_symbols: 36, symbol: null,
    first_candles: { EURUSD: Date.UTC(2020, 0, 2) / 1000 }, incomplete_symbols: ['GBPX'] }
  await tick('pollPreload', 1000); await flush()
  assert.match(profileDialog.textContent, /36 with cached ticks/)
  assert.match(profileDialog.textContent, /EURUSD cached from 2020-01-02/)
  assert.match(profileDialog.textContent, /Cached with history gaps for GBPX/)
  await setPreloadTimeout('60')
  const profileTabs = [...profileDialog.querySelectorAll('[role="tab"]')]
  assert.deepEqual(profileTabs.map(tab => tab.textContent), ['Inputs', 'Style', 'Sensitivity'])
  assert.match(profileDialog.textContent, /Candle closeLive POC moves/)
  const profileRequestsBeforeSave = profileRequests().length
  await click(profileTabs[1])
  const pocColor = [...profileDialog.querySelectorAll('label')].find(label => label.textContent.trim() === 'Point of control').querySelector('input')
  await React.act(async () => props(pocColor).onChange({ target: { value: '#a16f22' } }))
  const vahColor = [...profileDialog.querySelectorAll('label')].find(label => label.textContent.trim() === 'VAH color').querySelector('input')
  await React.act(async () => props(vahColor).onChange({ target: { value: '#a180f2' } }))
  assert.equal(profileRequests().length, profileRequestsBeforeSave, 'Settings are applied only after saving')
  await click(profileDialog.querySelector('button[type="submit"]'))
  await flush()
  assert.equal(profileRequests().length, profileRequestsBeforeSave, 'Style changes reuse the exact profile')
  drawProfile()
  assert.ok(profileStrokes.includes('#a16f22'), 'The saved POC style reaches the chart')
  assert.ok(profileStrokes.includes('#a180f2') && profileStrokes.includes('#a78bfa'), 'Both Value Area boundary lines are drawn with their configured colors')
  await click(container.querySelector('[aria-label="Volume Profile settings"]'))
  await click(button('Style'))
  const levelLines = [...container.querySelectorAll('[role="dialog"] input[type="checkbox"]')]
  assert.deepEqual(levelLines.map(input => [input.closest('label').textContent, input.checked]),
    [['Show POC line', true], ['Show HVN line', true], ['Show LVN line', true], ['Show VAH line', true], ['Show VAL line', true]])
  await click(levelLines[0])
  await click(levelLines[3])
  await click(container.querySelector('[role="dialog"] button[type="submit"]'))
  drawProfile()
  assert.ok(!profileStrokes.includes('#a16f22'), 'Hiding the POC line preserves the histogram')
  assert.ok(!profileStrokes.includes('#a180f2') && profileStrokes.includes('#a78bfa'), 'Hiding VAH keeps VAL visible')
  assert.deepEqual(JSON.parse(localStorage.getItem('fyodor.indicators.volume-profile.v1')).lines, { POC: false, HVN: true, LVN: true, VAH: false, VAL: true })
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.volume-profile.v1')).cutoffSide, 'right')
  await chooseProfile('Volume profile range', 'visible')
  await React.act(async () => scale.setVisibleLogicalRange({ from: 735, to: 750 }))
  await cameraLoad()
  assert.ok(requests.some(url => url.startsWith('/api/v1/volume-profile/range?') && !url.includes('method=')))
  assert.match(profileControls().textContent, /POC \(1\.12/)
  await click(container.querySelector('[aria-label="Volume Profile settings"]'))
  await click(button('Style'))
  const savedProfile = () => JSON.parse(localStorage.getItem('fyodor.indicators.volume-profile.v1'))
  const draftColor = [...container.querySelectorAll('[role="dialog"] label')]
    .find(label => label.textContent.trim() === 'Point of control').querySelector('input')
  await React.act(async () => props(draftColor).onChange({ target: { value: '#bb6600' } }))
  await React.act(async () => button('Style').dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })))
  assert.equal(button('Sensitivity').getAttribute('aria-selected'), 'true', 'Sensitivity follows Style when using the keyboard')
  const sensitivityPanel = () => container.querySelector('[role="dialog"] [role="tabpanel"]')
  const sensitivityControl = label => sensitivityPanel().querySelector(`[aria-label="${label}"]`)
  const sensitivityValues = () => [...sensitivityPanel().querySelectorAll('select, input[type="number"]')].map(control => control.value)
  const editRange = (label, value) => React.act(async () => props(sensitivityControl(label)).onChange({ target: { value } }))
  const savedSensitivity = () => savedProfile().sensitivity
  assert.deepEqual(sensitivityValues(), ['1', '35', '100', '0', '40'])
  assert.equal(sensitivityControl('Value Area %').value, '70')
  const beforeSensitivity = requests.filter(url => url.startsWith('/api/v1/volume-profile')).length
  await editRange('Value Area %', '85')
  assert.equal(savedSensitivity().valueAreaPercent, 85, 'Value Area % applies immediately on the Sensitivity tab')
  await React.act(async () => {
    const smoothing = sensitivityPanel().querySelector('select')
    smoothing.value = '3'
    smoothing.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  assert.equal(savedSensitivity().pocRows, 3)
  await editRange('HVN range 1 minimum (%)', '25')
  assert.deepEqual(savedSensitivity().hvnRanges, [[25, 100]])
  await editRange('LVN range 1 minimum (%)', '34')
  await editRange('LVN range 1 maximum (%)', '36')
  await click(sensitivityControl('Add LVN range'))
  assert.deepEqual(sensitivityValues().slice(-2), ['', ''])
  await editRange('LVN range 2 minimum (%)', '95')
  assert.deepEqual(savedSensitivity().lvnRanges, [[34, 36]], 'Adding or partially editing a range preserves the last valid filter')
  await editRange('LVN range 2 maximum (%)', '97')
  const expectedSensitivity = { pocRows: 3, hvnRanges: [[25, 100]], lvnRanges: [[34, 36], [95, 97]], valueAreaPercent: 85 }
  assert.deepEqual(savedSensitivity(), expectedSensitivity, 'Both disjoint ranges are applied and saved immediately')
  const secondRangeVisibility = () => sensitivityControl('LVN range 2 visibility')
  assert.equal(secondRangeVisibility().getAttribute('aria-pressed'), 'true')
  await click(secondRangeVisibility())
  assert.equal(secondRangeVisibility().getAttribute('aria-pressed'), 'false')
  await editRange('LVN range 2 maximum (%)', '98')
  const hiddenSensitivity = { ...expectedSensitivity, lvnRanges: [[34, 36], [95, 98, true]] }
  assert.deepEqual(savedSensitivity(), hiddenSensitivity, 'Editing the bounds of a hidden range keeps it hidden')
  await editRange('LVN range 2 minimum (%)', '99')
  assert.equal(sensitivityControl('LVN range 2 minimum (%)').getAttribute('aria-invalid'), 'true')
  assert.deepEqual(savedSensitivity(), hiddenSensitivity, 'A reversed range preserves the last valid settings')
  assert.equal(savedProfile().colors.POC, '#a16f22', 'Live sensitivity changes leave other settings in the draft')
  assert.equal(requests.filter(url => url.startsWith('/api/v1/volume-profile')).length, beforeSensitivity, 'Retuning reuses the loaded profile')
  await click(button('Cancel'))
  assert.deepEqual(savedSensitivity(), hiddenSensitivity, 'Closing without OK keeps the applied sensitivity')
  await click(container.querySelector('[aria-label="Volume Profile settings"]'))
  await click(button('Sensitivity'))
  assert.deepEqual(sensitivityValues(), ['3', '25', '100', '34', '36', '95', '98'])
  assert.equal(sensitivityControl('Value Area %').value, '85')
  assert.equal(secondRangeVisibility().getAttribute('aria-pressed'), 'false')
  await click(secondRangeVisibility())
  assert.equal(secondRangeVisibility().getAttribute('aria-pressed'), 'true')
  await click(sensitivityControl('Remove LVN range 1'))
  assert.deepEqual(savedSensitivity().lvnRanges, [[95, 98]])
  await click(button('Reset sensitivity'))
  assert.deepEqual(sensitivityValues(), ['1', '35', '100', '0', '40'])
  assert.equal(sensitivityControl('Value Area %').value, '70')
  assert.deepEqual(savedSensitivity(), { pocRows: 1, hvnRanges: [[35, 100]], lvnRanges: [[0, 40]], valueAreaPercent: 70 })
  assert.equal(savedProfile().colors.POC, '#a16f22')
  await click(container.querySelector('[aria-label="Close Volume Profile settings"]'))
  const nodeVolumeControls = dialog => [...dialog.querySelectorAll('label')]
    .filter(label => label.textContent.startsWith('Show Total Tick/Delta/Delta % on ')).map(label => label.querySelector('input'))
  const setProfileBarStyle = async (value, configureNodeVolumes) => {
    await click(container.querySelector('[aria-label="Volume Profile settings"]'))
    await click(button('Style'))
    const dialog = container.querySelector('[role="dialog"]')
    const style = dialog.querySelector('option[value="delta"]').parentElement
    assert.deepEqual([...style.options].map(option => option.textContent), ['Total ticks', 'Split ticks', 'Delta'])
    await React.act(async () => {
      style.value = value
      style.dispatchEvent(new dom.Event('change', { bubbles: true }))
    })
    const controls = nodeVolumeControls(dialog)
    assert.equal(controls.length, value === 'split' ? 2 : 0)
    if (configureNodeVolumes) await configureNodeVolumes(controls)
    await click(dialog.querySelector('button[type="submit"]'))
  }
  const vpRequests = () => requests.filter(url => url.startsWith('/api/v1/volume-profile?') || url.startsWith('/api/v1/volume-profile/range?'))
  const beforeDelta = vpRequests().length
  await setProfileBarStyle('delta')
  assert.match(profileControls().textContent, /POC \(—\)/, 'Total-only data is not displayed as zero delta while directional counts load')
  await cameraLoad()
  const directionalRequests = vpRequests().slice(beforeDelta)
  assert.ok(directionalRequests.length && directionalRequests.every(url => url.includes('split_ticks=true')),
    'Delta asks for the same directional counts as Split ticks')
  const loadedDirectional = vpRequests().length
  await setProfileBarStyle('split', async controls => {
    assert.deepEqual(controls.map(control => control.closest('label').textContent),
      ['Show Total Tick/Delta/Delta % on node labels only', 'Show Total Tick/Delta/Delta % on all'])
    assert.deepEqual(controls.map(control => control.checked), [false, false])
    const labelSize = controls[0].closest('fieldset').querySelector('input[type="range"]')
    assert.deepEqual([labelSize.min, labelSize.max, labelSize.value], ['8', '24', '10'])
    await React.act(async () => props(labelSize).onChange({ target: { value: '18' } }))
    assert.equal(savedProfile().labelSize, 10, 'Label size waits for the Style settings to be confirmed')
    await click(controls[0])
    assert.deepEqual(controls.map(control => control.checked), [true, false])
    assert.equal(savedProfile().splitVolumeLabels, 'off')
  })
  assert.equal(savedProfile().splitVolumeLabels, 'nodes')
  assert.equal(savedProfile().labelSize, 18)
  await setProfileBarStyle('split', async controls => {
    assert.deepEqual(controls.map(control => control.checked), [true, false])
    assert.equal(controls[0].closest('fieldset').querySelector('input[type="range"]').value, '18')
    await click(controls[1])
    assert.deepEqual(controls.map(control => control.checked), [false, true])
  })
  assert.equal(savedProfile().splitVolumeLabels, 'all')
  await setProfileBarStyle('split', async controls => {
    assert.deepEqual(controls.map(control => control.checked), [false, true])
    await click(controls[1])
    assert.deepEqual(controls.map(control => control.checked), [false, false])
  })
  assert.equal(savedProfile().splitVolumeLabels, 'off')
  assert.equal(vpRequests().length, loadedDirectional, 'Switching between directional styles reuses the loaded profile')
  assert.ok(![...timers.values()].some(timer => timer.fn.name === 'load' && timer.ms === 0))
  await setProfileBarStyle('total')
  await click(container.querySelector('[aria-label="Hide Volume Profile"]')); await flush()
  await React.act(async () => scale.setVisibleLogicalRange(beforeProfileRange))
  assert.equal(profileControls(), null)
  assert.equal(primitives.size, beforeProfilePrimitives.size, 'Hiding VP removes its chart primitives')
  const closeChartSettings = () => click(container.querySelector('[aria-label="Close chart settings"]'))
  const priceLineMode = () => container.querySelector('.price-line-setting select')
  const priceLineSwatches = () => [...container.querySelectorAll('.price-line-colors label')]
  const priceLineSwatch = name => priceLineSwatches().find(label => label.textContent === name)?.querySelector('input')
  const setPriceLineColor = (name, value) => React.act(async () => props(priceLineSwatch(name)).onChange({ target: { value } }))
  const selectPriceLineMode = value => React.act(async () => {
    const select = priceLineMode()
    select.value = value
    select.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  const spreadLines = () => [...tradeLines].filter(line => ['Bid', 'Ask'].includes(line.options.title))
  await click(button('Settings'))
  assert.equal(priceLineMode().value, 'close')
  assert.deepEqual(priceLineSwatches().map(label => label.textContent), ['Close line'])
  assert.equal(priceLineSwatch('Close line').value, '#234567', 'Close inherits the saved light-theme color')
  await setPriceLineColor('Close line', '#39517e')
  assert.equal(candlePriceLineColor, '#39517e')
  assert.equal(spreadLines().length, 0)
  await selectPriceLineMode('spread')
  assert.equal(JSON.parse(localStorage.getItem('fyodor.chart-appearance.v1')).priceLineMode, 'spread')
  assert.deepEqual(closeGuide, { priceLineVisible: false, lastValueVisible: false })
  const [bidLine, askLine] = spreadLines()
  assert.deepEqual(spreadLines().map(({ options }) => [options.title, options.price]), [['Bid', quotes[0].bid], ['Ask', quotes[0].ask]])
  assert.deepEqual(priceLineSwatches().map(label => label.textContent), ['Bid line', 'Ask line'])
  assert.deepEqual([bidLine.options.color, askLine.options.color], ['#234567', '#d97706'], 'Bid inherits the legacy color independently of Close')
  await setPriceLineColor('Bid line', '#08735e')
  await setPriceLineColor('Ask line', '#ac3a51')
  assert.deepEqual(spreadLines(), [bidLine, askLine], 'Changing colors reuses both guides')
  assert.deepEqual([bidLine.options.color, askLine.options.color], ['#08735e', '#ac3a51'])
  const originalQuote = quotes[0]
  quotes[0] = { ...originalQuote, ask: 1.25 }
  const beforeQuoteUpdate = [counters.setData, counters.update]
  await tick('poll', 2500); await reply('watch')
  assert.deepEqual(spreadLines(), [bidLine, askLine], 'An Ask update reuses both guides')
  assert.equal(askLine.options.price, 1.25)
  assert.deepEqual([counters.setData, counters.update], beforeQuoteUpdate, 'Updating the spread leaves candle data alone')
  quotes[0] = { ...originalQuote, ask: 0 }
  await tick('poll', 2500); await reply('watch')
  assert.equal(spreadLines().length, 0, 'Invalid quotes restore the candle-close guide')
  assert.deepEqual(closeGuide, { priceLineVisible: true, lastValueVisible: true })
  assert.equal(candlePriceLineColor, '#39517e', 'Spread fallback uses the independently saved Close color')
  quotes[0] = originalQuote
  await tick('poll', 2500); await reply('watch')
  assert.equal(spreadLines().length, 2)
  await selectPriceLineMode('close')
  assert.equal(spreadLines().length, 0)
  assert.deepEqual(closeGuide, { priceLineVisible: true, lastValueVisible: true })
  await selectPriceLineMode('spread')
  await closeChartSettings()
  const liveEnd = plotted.at(-1).time
  await click(container.querySelector('[aria-label="Show MFDI"]'))
  const replayMacroLegend = container.querySelector('.macro-legend')
  assert.ok(replayMacroLegend)
  await click(button('Paper Trade'))
  const replayDock = container.querySelector('[aria-label="Paper Trade"]')
  const playhead = replayDock.querySelector('[aria-label="Replay playhead"]')
  assert.equal(playhead.parentElement.hidden, true, 'Paper Trade starts with the timeline hidden')
  const showTimeline = button('Show timeline')
  assert.equal(showTimeline.nextElementSibling, button('Strategy'))
  await click(showTimeline)
  assert.equal(playhead.parentElement.hidden, false)
  await click(button('Hide timeline'))
  assert.equal(playhead.parentElement.hidden, true)
  assert.equal(plotted.at(-1).time, liveEnd)
  await click(button('Show timeline'))
  assert.equal(playhead.parentElement.hidden, false)
  const replayIndex = bars.length - 10
  const pickReplayStart = replayDock.querySelector('[aria-label="Choose replay start on chart"]')
  assert.equal(pickReplayStart.textContent, '\u2316')
  await click(pickReplayStart)
  assert.equal(pickReplayStart.getAttribute('aria-pressed'), 'true')
  await React.act(async () => dom.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape' })))
  assert.equal(pickReplayStart.getAttribute('aria-pressed'), 'false')
  await click(pickReplayStart)
  const pickCandle = time => React.act(async () => {
    for (const handler of clickListeners) handler({ paneIndex: 0, time, point: { x: 200, y: 100 }, seriesData: new Map() })
  })
  await pickCandle(liveEnd + 3600)
  assert.equal(pickReplayStart.getAttribute('aria-pressed'), 'true', 'Empty future space cannot become a replay anchor')
  const beforeAnchorRange = { ...logicalRange }, beforeAnchorPrice = { ...priceRange }
  await pickCandle(bars[replayIndex].time)
  assert.equal(pickReplayStart.getAttribute('aria-pressed'), 'false')
  assert.equal(plotted.at(-1).time, bars[replayIndex].time, 'Picking a candle places the paused replay playhead at the anchor')
  assert.deepEqual(logicalRange, beforeAnchorRange, 'Picking an anchor preserves the time viewport')
  assert.deepEqual(priceRange, beforeAnchorPrice, 'Picking an anchor preserves the price viewport')
  await React.act(async () => props(playhead).onChange({ target: { valueAsNumber: replayIndex } }))
  assert.equal(plotted.at(-1).time, bars[replayIndex].time, 'Replay hides candles after the playhead')
  assert.equal(spreadLines().length, 0, 'Live Bid and Ask do not leak into historical replay')
  assert.deepEqual(closeGuide, { priceLineVisible: true, lastValueVisible: true })
  assert.equal(candlePriceLineColor, '#39517e')
  await click(button('Settings'))
  assert.equal(priceLineMode().value, 'spread', 'Replay fallback preserves the selected mode')
  await selectPriceLineMode('close')
  await closeChartSettings()
  assert.ok(container.querySelector('[aria-label="Rectangle"]'), 'The drawing toolbar stays available in replay')
  assert.equal(container.querySelector('.macro-legend'), replayMacroLegend, 'MFDI stays mounted after seeking into replay')

  const releaseIndex = bars.findIndex(bar => bar.time === events[0].chart_time_seconds)
  const replayViewport = { times: { ...range }, logical: { ...logicalRange } }
  const showReleaseSlot = () => React.act(async () => {
    scale.setVisibleRange({ from: bars[replayIndex - 2].time, to: plotted.at(-1).time })
    scale.setVisibleLogicalRange({ from: replayIndex - 2, to: releaseIndex + 2 })
  })
  const toggleReplayEvents = async () => { await click(container.querySelector('.chart-event-toggle')); await flush() }
  await showReleaseSlot()
  await toggleReplayEvents()
  assert.equal(container.querySelector('.chart-event-toggle').getAttribute('aria-label'), 'Event icons: Inspector only')
  const replayUsdIcon = () => container.querySelector('.inspector-chart-symbol .inspector-currency-USD')?.parentElement
  assert.equal(replayUsdIcon(), undefined, 'The pair filter stops at the replay playhead')
  await toggleReplayEvents()
  await toggleReplayEvents()
  assert.equal(container.querySelector('.chart-event-toggle').getAttribute('aria-label'), 'Event icons: Special filter')
  assert.equal(replayUsdIcon().parentElement.style.left, `${(releaseIndex - replayIndex + 2) * fixtureSpacing}px`,
    'Special projects the release onto its future slot even when the visible time range ends at the last candle')
  assert.ok(futureTimes.some(slot => slot.time === events[0].chart_time_seconds))
  assert.equal(plotted.some(bar => bar.time === events[0].chart_time_seconds), false, 'Its price candle is still hidden in replay')
  const hoverReplayEvent = () => React.act(async () => replayUsdIcon().dispatchEvent(new dom.PointerEvent('pointerover', { bubbles: true })))
  const hoverActuals = () => [...container.querySelectorAll('.inspector-marker-reading tbody td:first-child')].map(cell => cell.textContent)
  await hoverReplayEvent()
  assert.match(container.querySelector('.inspector-marker-tooltip').textContent, /USD CPI/)
  assert.ok(hoverActuals().length && hoverActuals().every(value => value === '—'), 'The future hover card withholds actuals')
  await React.act(async () => props(playhead).onChange({ target: { valueAsNumber: releaseIndex } }))
  await showReleaseSlot(); await flush()
  await hoverReplayEvent()
  assert.ok(hoverActuals().includes('0.3%'), 'The tooltip reveals the actual after the release candle appears')
  await toggleReplayEvents()
  await toggleReplayEvents()
  await React.act(async () => {
    props(playhead).onChange({ target: { valueAsNumber: replayIndex } })
  })
  await React.act(async () => {
    scale.setVisibleRange(replayViewport.times)
    scale.setVisibleLogicalRange(replayViewport.logical)
  })
  await click(replayDock.querySelector('[aria-label="Previous candle"]'))
  assert.equal(plotted.at(-1).time, bars[replayIndex - 1].time, 'Replay can step backward')
  await click(showProfile); await flush()
  await click(profileModeButton('Automatic'))
  assert.match(profileControls().textContent, /BOX SIZE \(360 min\)/)
  assert.equal(movingBox().getAttribute('fill'), rangeColor)
  assert.equal(movingBox().getAttribute('fill-opacity'), '0.47', 'Automatic uses the saved range style in replay')
  await tick('load', 175); await flush()
  assert.match(profileControls().textContent, /POC/)
  const speedPanel = () => document.querySelector('[role="dialog"][aria-label="Candle speed"]')
  const speedButton = label => [...speedPanel().querySelectorAll('button')].find(node => node.textContent === label)
  const openSpeed = () => click(container.querySelector('button[aria-label="Candle speed"]'))
  const changeReplaySpeed = async (mode, speed) => {
    await openSpeed()
    await click(speedButton(mode))
    await click(speedButton(speed))
  }
  await openSpeed()
  assert.deepEqual([...speedPanel().querySelectorAll('[aria-label="Speed mode"] button')].map(node => node.textContent), ['Tick', 'Standard', 'Fast'])
  const offeredSpeeds = () => [...speedPanel().querySelectorAll('[aria-label="Speed choices"] button')].map(node => node.textContent)
  assert.deepEqual(offeredSpeeds(), ['0.25×', '0.5×', '0.75×', '1×', '1.25×', '1.5×', '1.75×', '2×'])
  await click(speedButton('Tick'))
  assert.deepEqual(offeredSpeeds(), ['0.10 s/candle', '0.25 s/candle', '0.5 s/candle', '1 s/candle', '2 s/candle', '5 s/candle', '10 s/candle', '30 s/candle'])
  await click(speedButton('Fast'))
  assert.deepEqual(offeredSpeeds(), ['20 candles/s', '60 candles/s', '120 candles/s'])
  await click(speedButton('Standard'))
  await click(speedButton('2×'))
  const beforePlaying = new Set(timers.keys())
  await click(button('Play'))
  const replayChart = container.querySelector('.market-chart-canvas')
  await pointerEvent(replayChart, 'pointerdown', 240)
  const pannedReplayRange = { from: replayIndex - 24, to: replayIndex + 2 }
  await React.act(async () => scale.setVisibleLogicalRange(pannedReplayRange))
  await pointerEvent(replayChart, 'pointerup', 240)
  const advance = [...timers].find(([id, timer]) => !beforePlaying.has(id) && timer.ms === 500)
  assert.ok(advance, 'At 2× the next candle is scheduled after half a second')
  await click(button('Paper Trade'))
  assert.equal(container.querySelector('[aria-label="Paper Trade"]'), null)
  assert.equal(plotted.at(-1).time, bars[replayIndex - 1].time, 'Hiding the Replay dock keeps the playhead')
  assert.ok(timers.has(advance[0]), 'Playback stays scheduled while the dock is hidden')
  const beforeAdvanceSetData = counters.setData ?? 0
  const beforeAdvanceUpdate = counters.update ?? 0
  await React.act(async () => {
    for (const notify of hoverListeners) notify({ paneIndex: 0, time: plotted.at(-1).time, point: { x: 200, y: 100 } })
  })
  timers.delete(advance[0])
  await React.act(async () => advance[1].fn())
  assert.equal(plotted.at(-1).time, bars[replayIndex].time)
  assert.equal(counters.setData ?? 0, beforeAdvanceSetData, 'Forward replay with an active crosshair avoids replacing candle history')
  assert.equal(counters.update, beforeAdvanceUpdate + 1, 'Forward replay appends one candle')
  assert.deepEqual(logicalRange, pannedReplayRange, 'An advancing playhead preserves a manually panned viewport')
  assert.match(profileControls().textContent, /POC.*Updating tick history/, 'Replay keeps the exact histogram while loading the next candle')
  await click(button('Paper Trade'))
  const jumpInput = container.querySelector('[aria-label="Paper Trade"] input[type="number"]')
  assert.equal(jumpInput.value, '1')
  await React.act(async () => props(jumpInput).onChange({ target: { valueAsNumber: 3 } }))
  const replayKey = key => React.act(async () => replayChart.dispatchEvent(new dom.KeyboardEvent('keydown', { bubbles: true, key })))
  const beforeKeyboardJump = { ...logicalRange }, beforeKeyboardPrice = { ...priceRange }
  await replayKey('ArrowLeft')
  assert.equal(plotted.at(-1).time, bars[replayIndex - 3].time)
  assert.deepEqual(logicalRange, beforeKeyboardJump, 'Replay arrows preserve the time viewport')
  assert.deepEqual(priceRange, beforeKeyboardPrice, 'Replay arrows preserve the price viewport')
  assert.ok(button('Play'), 'Arrow-key jumps pause playback')
  assert.match(profileControls().textContent, /POC \(\d.*Updating tick history/, 'Rewinding keeps the previous histogram while loading')
  await replayKey('ArrowRight')
  assert.match(profileControls().textContent, /POC \(\d/, 'Stepping forward keeps the previous histogram while loading')
  await replayKey(' ')
  assert.ok(button('Pause'), 'Space starts replay from the chart')
  await replayKey(' ')
  assert.ok(button('Play'), 'Space pauses replay from the chart')
  await click(container.querySelector('[aria-label="Hide Volume Profile"]'))
  const followDock = container.querySelector('[aria-label="Paper Trade"]')
  const replayScroll = container.querySelector('.chart-scroll-tick-button')
  assert.equal(replayScroll.disabled, false, 'The scroll toggle is available during replay')
  const beforeFollow = { ...logicalRange }
  await click(replayScroll)
  assert.equal(replayScroll.getAttribute('aria-label'), 'Scroll chart to end of tick · Horizontal only')
  assert.deepEqual(logicalRange, beforeFollow, 'Turning on replay scroll does not jump the viewport')
  await click(followDock.querySelector('[aria-label="Next candle"]'))
  assert.equal(plotted.at(-1).time, bars[replayIndex + 3].time)
  assert.deepEqual(logicalRange, { from: beforeFollow.from + 3, to: beforeFollow.to + 3 })
  const beforeFollowPlayback = new Set(timers.keys())
  await click(button('Play'))
  const followingAdvance = [...timers].find(([id, timer]) => !beforeFollowPlayback.has(id) && timer.ms === 500)
  assert.ok(followingAdvance)
  timers.delete(followingAdvance[0])
  await React.act(async () => followingAdvance[1].fn())
  assert.equal(plotted.at(-1).time, bars[replayIndex + 4].time)
  const followedRange = { from: beforeFollow.from + 4, to: beforeFollow.to + 4 }
  assert.deepEqual(logicalRange, followedRange, 'Replay playback keeps the candle in the same screen position')
  await click(followDock.querySelector('[aria-label="Previous candle"]'))
  assert.equal(plotted.at(-1).time, bars[replayIndex + 1].time)
  assert.deepEqual(logicalRange, followedRange, 'Rewind preserves the viewport with replay scroll enabled')
  await click(replayScroll)
  assert.equal(replayScroll.getAttribute('aria-label'), 'Scroll chart to end of tick · Both')
  await click(replayScroll)
  assert.equal(replayScroll.getAttribute('aria-label'), 'Scroll chart to end of tick · Off')
  await React.act(async () => props(followDock.querySelector('[aria-label="Replay playhead"]')).onChange({ target: { valueAsNumber: replayIndex } }))
  await click(button('Inspector'))
  assert.equal(plotted.at(-1).time, bars[replayIndex].time, 'Inspector retains the replay position')
  await click(button('MS Backtest'))
  const backtestDock = container.querySelector('[aria-label="MS Backtest"]')
  const pickBacktestStart = backtestDock.querySelector('[aria-label="Choose backtest start on chart"]')
  assert.equal(plotted.at(-1).time, liveEnd, 'Backtest can pick from the full chart while Replay is paused')
  await click(pickBacktestStart)
  await pickCandle(liveEnd + 3600)
  assert.equal(pickBacktestStart.getAttribute('aria-pressed'), 'true')
  await pickCandle(bars[replayIndex].time)
  assert.equal(pickBacktestStart.getAttribute('aria-pressed'), 'false')
  assert.equal(plotted.at(-1).time, liveEnd, 'Choosing a backtest start leaves the chart on full history')
  await React.act(async () => backtestDock.querySelector('form').dispatchEvent(new dom.Event('submit', { bubbles: true, cancelable: true })))
  const inputFor = name => [...backtestDock.querySelectorAll('label')].find(node => node.textContent.trim() === name).querySelector('input')
  const ruleButton = button('Strategy rules')
  assert.equal(ruleButton.nextElementSibling, button('Run backtest'))
  await click(ruleButton)
  assert.equal(ruleButton.getAttribute('aria-expanded'), 'true')
  const ruleBox = backtestDock.querySelector('.backtest-rules')
  assert.deepEqual([...ruleBox.querySelectorAll('legend')].map(node => node.textContent), ['Signal rules', 'Exit rules', 'Swing levels'])
  const positionMode = ruleBox.querySelector('.backtest-position-mode select')
  assert.deepEqual([...positionMode.options].map(option => option.textContent), ['One at a time', 'Unlimited'])
  assert.equal(positionMode.value, 'single')
  await React.act(async () => {
    positionMode.value = 'unlimited'
    positionMode.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  assert.deepEqual([...ruleBox.querySelectorAll('input[type="checkbox"]')].map(input => input.checked), [true, false, false, false, false, true, true, true, false, false, false, false])
  const reactivateInBacktest = inputFor('Reactivate retested zones')
  await click(reactivateInBacktest)
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.market-structure.v2')).reactivateRetestedZones, true,
    'Backtest edits the shared MS reactivation setting')
  await click(reactivateInBacktest)
  const signalGroup = name => ruleBox.querySelector(`section[aria-label="${name}"]`)
  assert.ok(signalGroup('Breakout').contains(inputFor('ATR buffer (%)')))
  const internalBreak = [...signalGroup('Breakout').querySelectorAll('label')].find(label =>
    label.textContent.startsWith('Internal break')).querySelector('select')
  assert.deepEqual([...internalBreak.options].map(option => option.textContent), ['Enter immediately', 'Ignore', 'Wait for older break'])
  assert.equal(internalBreak.value, 'enter')
  await click(inputFor('Entry at confirmed breakout'))
  assert.equal(internalBreak.disabled, true)
  await click(inputFor('Entry at confirmed breakout'))
  assert.equal(internalBreak.disabled, false)
  await React.act(async () => {
    internalBreak.value = 'wait'
    internalBreak.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  assert.ok(signalGroup('Breakout').contains(inputFor('Efficiency Ratio filter')))
  assert.equal(inputFor('Lookback (candles)').value, '20')
  assert.equal(inputFor('ER must exceed').value, '0.4')
  assert.equal(inputFor('ER must exceed').disabled, true)
  assert.ok(signalGroup('Sweep').contains(inputFor('Entry at sweep')))
  assert.ok(signalGroup('Sweep').contains(inputFor('Safeguard')))
  assert.equal(inputFor('Safeguard').disabled, true)
  assert.ok(signalGroup('Rejection').querySelector('select'))
  assert.match(signalGroup('Reclaim').textContent, /fell short of the breakout threshold/)
  const exitGroup = name => ruleBox.querySelector(`[role="group"][aria-label="${name}"]`)
  assert.ok(exitGroup('Exit after failed breaks').contains(inputFor('Failed-break count')))
  assert.ok(exitGroup('Exit at ATR stop').contains(inputFor('Risk (× ATR)')))
  assert.ok(exitGroup('ATR step trailing stop').contains(inputFor('Trigger step (R)')))
  assert.ok(exitGroup('ATR step trailing stop').contains(inputFor('Stop move (R)')))
  assert.ok(exitGroup('Take profit at R').contains(inputFor('Target (R)')))
  assert.equal(inputFor('Target (R)').disabled, true)
  assert.equal(inputFor('Target (R)').value, '2')
  await click(inputFor('Exit after failed breaks'))
  assert.equal(inputFor('Failed-break count').disabled, true)
  await click(inputFor('Exit on opposite confirmed breakout'))
  assert.equal(inputFor('Failed-break count').disabled, true, 'The opposite breakout rule does not enable the failed-break count')
  await click(inputFor('Exit on opposite confirmed breakout'))
  await click(inputFor('Exit after failed breaks'))
  assert.equal(inputFor('Failed-break count').disabled, false)
  assert.equal(inputFor('Failed-break count').value, '3')
  assert.equal(inputFor('Swing strength').value, '8', 'Backtest starts with the chart’s MS settings')
  assert.equal(inputFor('Zone tolerance (% ATR)').value, '25')
  assert.equal(inputFor('Trigger step (R)').value, '1')
  assert.equal(inputFor('Trigger step (R)').disabled, true)
  assert.equal(inputFor('Stop move (R)').value, '')
  assert.equal(inputFor('Stop move (R)').disabled, true)
  await click(inputFor('Entry at sweep'))
  assert.equal(inputFor('Safeguard').disabled, false)
  await click(inputFor('Safeguard'))
  await click(inputFor('Entry at rejection'))
  await click(inputFor('Keep older outer levels'))
  await click(inputFor('ATR step trailing stop'))
  const confirmingCloses = [...ruleBox.querySelectorAll('label')].find(label => label.textContent.startsWith('Confirming closes')).querySelector('select')
  await React.act(async () => {
    confirmingCloses.value = '1'
    confirmingCloses.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  const setNumber = (name, valueAsNumber) => props(inputFor(name)).onChange({ currentTarget: { valueAsNumber }, target: { valueAsNumber } })
  assert.equal(inputFor('Stop move (R)').disabled, false)
  await React.act(async () => setNumber('Stop move (R)', 0))
  assert.equal(button('Run backtest').disabled, true, 'A custom stop move must be positive')
  await React.act(async () => setNumber('Stop move (R)', 0.25))
  await click(inputFor('Take profit at R'))
  assert.equal(inputFor('Target (R)').disabled, false)
  await React.act(async () => setNumber('Target (R)', 0))
  assert.equal(button('Run backtest').disabled, true, 'An active take-profit target must be positive')
  await React.act(async () => setNumber('Target (R)', 2.5))
  await click(inputFor('Efficiency Ratio filter'))
  assert.equal(inputFor('ER must exceed').disabled, false)
  await React.act(async () => setNumber('ER must exceed', 1))
  assert.equal(button('Run backtest').disabled, true, 'An active ER cutoff must be below 1')
  await React.act(async () => setNumber('ER must exceed', 0.45))
  assert.equal(button('Run backtest').disabled, false)
  await React.act(async () => setNumber('Failed-break count', 0))
  assert.equal(button('Run backtest').disabled, true, 'An invalid active failure count prevents running')
  await React.act(async () => {
    setNumber('Failed-break count', 5)
    setNumber('Trigger step (R)', 1.5)
    setNumber('ATR buffer (%)', 20)
    setNumber('Zone tolerance (% ATR)', 150)
    setNumber('Secondary strength (0 off)', 70)
    setNumber('Decisive close (% ATR)', 60)
    setNumber('Lots', 0.03)
    setNumber('Risk (× ATR)', 2.5)
  })
  await click(ruleButton)
  assert.equal(ruleButton.getAttribute('aria-expanded'), 'false')
  await React.act(async () => backtestDock.querySelector('form').dispatchEvent(new dom.Event('submit', { bubbles: true, cancelable: true })))
  const newBacktestKeys = () => Object.keys(localStorage).filter(key => key.startsWith('fyodor.backtest.ms.v1.') && key !== fixtureBacktestKey)
  const savedRuns = newBacktestKeys()
    .map(key => JSON.parse(localStorage.getItem(key)))
  assert.deepEqual(savedRuns.map(run => run.settings.atrBufferPercent), [10, 20])
  assert.deepEqual(savedRuns.map(run => run.settings.zoneTolerancePercent), [25, 150])
  assert.deepEqual(savedRuns.map(run => run.settings.confirmationCloses), [2, 1])
  assert.deepEqual(savedRuns.map(run => run.settings.decisiveClosePercent), [50, 60])
  assert.deepEqual(savedRuns.map(run => run.settings.secondarySwingStrength), [0, 70])
  assert.deepEqual(savedRuns.map(run => run.settings.keepOuterLevels), [false, true])
  assert.deepEqual(savedRuns.map(run => run.settings.enterRejection), [false, true])
  assert.deepEqual(savedRuns.map(run => [run.settings.useEfficiencyFilter, run.settings.efficiencyLookback, run.settings.efficiencyThreshold]),
    [[false, 20, 0.40], [true, 20, 0.45]], 'Saved runs retain the Efficiency Ratio configuration')
  assert.deepEqual(savedRuns.map(run => run.settings.internalBreakAction), ['enter', 'wait'])
  assert.equal(savedRuns[0].start, bars[replayIndex].time)
  assert.deepEqual(savedRuns.map(run => run.lots), [0.01, 0.03])
  assert.deepEqual(savedRuns[1].usd, { step: 0.00001, profit: 1, loss: 1 })
  assert.equal(savedRuns[1].settings.stopAtrMultiplier, 2.5)
  assert.deepEqual(savedRuns.map(run => run.settings.failedBreakoutLimit), [3, 5], 'Saved runs capture the configured failure count')
  assert.deepEqual(savedRuns.map(run => run.settings.atrStepR), [1, 1.5], 'Saved runs capture the configured trail step')
  assert.deepEqual(savedRuns.map(run => run.settings.atrTrailMoveR), [null, 0.25])
  assert.deepEqual(savedRuns.map(run => [run.settings.useTakeProfit, run.settings.takeProfitR]), [[false, 2], [true, 2.5]])
  assert.deepEqual(savedRuns.map(run => run.settings.enterSweep), [false, true])
  assert.deepEqual(savedRuns.map(run => run.settings.sweepSafeguard), [false, true])
  assert.deepEqual(savedRuns.map(run => run.settings.allowMultiplePositions), [false, true])
  assert.deepEqual(savedRuns.map(run => run.settings.useAtrStepTrail), [false, true])
  const msFromBacktest = JSON.parse(localStorage.getItem('fyodor.indicators.market-structure.v2'))
  assert.deepEqual([msFromBacktest.atrBufferPercent, msFromBacktest.zoneTolerancePercent, msFromBacktest.confirmationCloses,
    msFromBacktest.decisiveClosePercent, msFromBacktest.secondarySwingStrength, msFromBacktest.keepOuterLevels],
  [20, 150, 1, 60, 70, true], 'Backtest edits update the chart preferences')
  assert.equal(msFromBacktest.stopAtrMultiplier, undefined, 'Trade settings stay scoped to Backtest')
  assert.equal(msFromBacktest.useEfficiencyFilter, undefined, 'The Efficiency Ratio filter stays scoped to Backtest')
  assert.equal(savedRuns[1].end, savedRuns[0].end, 'Parameter changes keep the same backtest range')
  assert.equal(backtestDock.querySelector('form output'), null, 'The selected run shows the matching range once')
  assert.equal(backtestDock.querySelector('.backtest-run-settings'), null, 'Settings that match the controls are not listed again')
  const pickRun = () => [...backtestDock.querySelectorAll('label')].find(node => node.textContent.startsWith('Run')).querySelector('select')
  const saveRun = inputFor('Save run')
  assert.equal(saveRun.checked, true)
  await click(saveRun)
  await React.act(async () => backtestDock.querySelector('form').dispatchEvent(new dom.Event('submit', { bubbles: true, cancelable: true })))
  assert.equal(newBacktestKeys().length, 2, 'An unsaved Instant run does not write a history record')
  assert.equal(pickRun().selectedOptions[0].textContent, 'Unsaved run')
  assert.match(backtestDock.textContent, /No trades filled in this range/)
  await click(saveRun)
  // Happy DOM uses raw floating-point remainder for step validity.
  await React.act(async () => props(inputFor('Lots')).onChange({ target: { valueAsNumber: 0.02 } }))
  await click(button('True Replay'))
  assert.equal(button('True Replay').getAttribute('aria-pressed'), 'true')
  const replayControls = backtestDock.querySelector('.backtest-toolbar').lastElementChild
  assert.equal(replayControls.getAttribute('aria-label'), 'Replay controls')
  assert.ok(replayControls.contains(button('Start replay')))
  replayTickStart = bars.at(-3).time
  await click(pickBacktestStart)
  await pickCandle(replayTickStart)
  let prePlayback = new Set(timers.keys())
  const playFrame = async ms => {
    const frame = [...timers].find(([id, timer]) => !prePlayback.has(id) && timer.ms === ms)
    assert.ok(frame, `Expected a backtest frame after ${ms} ms`)
    timers.delete(frame[0])
    prePlayback = new Set(timers.keys())
    await React.act(async () => frame[1].fn())
    return frame[0]
  }
  await click(button('Start replay'))
  assert.ok(plotted.at(-1).time < replayTickStart, 'Replay hides the picked candle and everything after it until a tick arrives')
  await playFrame(500)
  assert.equal(plotted.at(-1).time, replayTickStart)
  assert.equal(plotted.at(-1).high, bars.at(-3).open, 'The first frame reveals only observed prices')
  await click(ruleButton)
  assert.equal(ruleButton.getAttribute('aria-expanded'), 'true')
  assert.ok(replayControls.contains(button('Restart replay')))
  const nextFrame = [...timers].find(([id, timer]) => !prePlayback.has(id) && timer.ms === 1000)
  assert.ok(nextFrame)
  assert.ok(replayControls.contains(button('Pause')))
  await click(button('Pause'))
  assert.ok(!timers.has(nextFrame[0]), 'Pausing cancels the current candle timer')
  assert.equal(ruleButton.getAttribute('aria-expanded'), 'true', 'Pausing keeps Strategy rules open')
  assert.ok(replayControls.contains(button('Play')))
  await click(ruleButton)
  const speedControl = [...backtestDock.querySelectorAll('label')].find(node => node.textContent.startsWith('Candle speed')).querySelector('select')
  const changeBacktestSpeed = value => React.act(async () => {
    speedControl.value = value
    speedControl.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  await changeBacktestSpeed('5')
  await click(button('Play'))
  await playFrame(2500)
  assert.equal(plotted.at(-1).high, bars.at(-3).high)
  await playFrame(1250)
  assert.match(backtestDock.textContent, /Tick read interrupted/)
  await click(button('Retry ticks'))
  assert.match(backtestDock.textContent, /This candle appears at close/)
  assert.equal(plotted.at(-1).time, replayTickStart, 'Missing ticks do not reveal the next candle early')
  await playFrame(5000)
  assert.match(backtestDock.textContent, /Replay complete.*1 candle shown at close/)
  assert.equal(plotted.at(-1).time, bars.at(-2).time)
  assert.equal(newBacktestKeys().length, 3,
    'A completed replay saves one run')

  await click(pickBacktestStart)
  const acceleratedStart = bars.length - 30
  await pickCandle(bars[acceleratedStart].time)
  const candleTickRequests = () => requests.filter(url => url.startsWith('/api/v1/candle-replay?')).length
  const beforeFastForward = candleTickRequests()
  await changeBacktestSpeed('fast-120')
  prePlayback = new Set(timers.keys())
  await click(button('Start replay'))
  const fastStartRange = { ...logicalRange }
  await playFrame(100)
  assert.equal(plotted.at(-1).time, bars[acceleratedStart + 11].time, 'Fast-forward draws 12 completed candles per update at 120/s')
  assert.deepEqual(logicalRange, { from: fastStartRange.from + 12, to: fastStartRange.to + 12 },
    'The viewport follows a fast-forward batch when following the previous candle')
  assert.equal(candleTickRequests(), beforeFastForward, 'Fast-forward does not ask MT5 for candle ticks')

  replayTickStart = bars[acceleratedStart + 12].time
  assert.ok([...speedControl.options].some(option => option.textContent === '0.10 s / candle'))
  await changeBacktestSpeed('0.1')
  await playFrame(25)
  assert.equal(plotted.at(-1).time, replayTickStart, 'Switching to ticks continues at the same playhead')
  assert.equal(plotted.at(-1).high, bars[acceleratedStart + 12].open)
  await changeBacktestSpeed('fast-120')
  await playFrame(100)
  await click(saveRun)
  await playFrame(100)
  assert.equal(plotted.at(-1).time, bars.at(-2).time)
  assert.match(backtestDock.textContent, /Replay complete.*Unsaved run/)
  assert.equal(newBacktestKeys().length, 3, 'Turning off saving before replay completion leaves all saved runs intact')
  assert.equal(localStorage.getItem('fyodor.backtest.save-runs.v1'), 'off')
  assert.equal(candleTickRequests(), beforeFastForward + 1, 'Only the candle viewed in tick mode needs an MT5 request')
  await click(button('Instant'))
  assert.equal(plotted.at(-1).time, liveEnd, 'Instant mode restores the full chart')
  const runPicker = pickRun()
  assert.equal(runPicker.selectedOptions[0].textContent, 'Unsaved run')
  await React.act(async () => {
    runPicker.value = 'entry-jump'
    runPicker.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  assert.ok([...runPicker.options].every(option => option.textContent !== 'Unsaved run'), 'Selecting saved history discards the temporary result')
  const runSummary = backtestDock.querySelector('.backtest-toolbar [aria-label="Backtest run summary"]')
  const metrics = [...runSummary.children].map(node => node.textContent)
  assert.deepEqual(metrics.slice(0, 5), ['2.00 R', '$1.00 USD', '100%', '1 Win · 0 Lose', '1 closed · 1 open'])
  assert.match(metrics[5], /.+ → .+/)
  const beforeEntryJump = { ...logicalRange }
  const beforeArrowProjection = { ...range }
  await React.act(async () => scale.setVisibleRange({ from: bars[fixtureEntryIndex - 2].time, to: bars[fixtureEntryIndex + 9].time }))
  const [firstTrade, secondTrade] = backtestDock.querySelectorAll('tbody tr')
  const header = label => [...backtestDock.querySelectorAll('thead button')].find(node => node.textContent === label)
  assert.equal(firstTrade.children[1].textContent, 'Confirmed breakout', 'Legacy runs still show their entry reason')
  assert.equal(firstTrade.querySelector('td:nth-last-child(2)').textContent, '2.00', 'Legacy R also appears in the trade table')
  assert.match(secondTrade.lastElementChild.textContent, /\$0\.50 Unrealized/)
  assert.equal(secondTrade.children[1].textContent, 'Sweep')
  await click(header('Entry fill'))
  const columnMenu = () => document.querySelector('[aria-label="Trade columns"]')
  const entryFillColumn = () => columnMenu().querySelector('[data-column="entryFill"] input')
  assert.equal(entryFillColumn().checked, true)
  await click(entryFillColumn())
  assert.equal(header('Entry fill'), undefined, 'Hiding Entry fill removes its heading and cells')
  assert.equal(firstTrade.querySelector('.backtest-entry-link'), null)
  assert.deepEqual(JSON.parse(localStorage.getItem('fyodor.backtest.hidden-columns.v1')), ['entryFill'])
  await React.act(async () => dom.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape' })))
  assert.equal(columnMenu(), null)
  const arrow = side => container.querySelector(`.backtest-entry-arrow[data-side="${side}"]`)
  const overlayLabels = () => [...container.querySelectorAll('.backtest-stop-label')].map(node => node.textContent)
  await click(firstTrade)
  assert.equal((logicalRange.from + logicalRange.to) / 2, fixtureEntryIndex, 'Clicking a trade row centers the chart on the fill candle')
  assert.equal(logicalRange.to - logicalRange.from, beforeEntryJump.to - beforeEntryJump.from, 'Trade jumps preserve the candle zoom')
  assert.deepEqual(overlayLabels(), ['SL 1.05000'])
  assert.equal(arrow('long').getAttribute('aria-pressed'), 'true')
  await React.act(async () => { secondTrade.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
  assert.equal((logicalRange.from + logicalRange.to) / 2, fixtureEntryIndex + 6)
  assert.deepEqual(overlayLabels(), ['SL 1.19000'], 'A row click closes the previous trade overlay and opens the selected trade')
  assert.equal(arrow('long').getAttribute('aria-pressed'), 'false')
  assert.equal(arrow('short').getAttribute('aria-pressed'), 'true')
  await click(secondTrade)
  assert.deepEqual(overlayLabels(), ['SL 1.19000'], 'Clicking the selected row again leaves its overlay open')
  await click(header('Entry reason'))
  assert.equal(entryFillColumn().checked, false)
  await click(entryFillColumn())
  assert.ok(header('Entry fill'), 'Any remaining heading can reopen the picker and restore the hidden column')
  await React.act(async () => dom.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape' })))
  assert.match(backtestDock.querySelector('.backtest-run-settings').textContent, /ATR buffer 10%/)
  assert.match(backtestDock.querySelector('.backtest-run-settings').textContent, /Single-price levels/)
  assert.match(backtestDock.querySelector('.backtest-run-settings').textContent, /Internal break · Ignore/,
    'Legacy runs retain the old Ignore checkbox setting')

  const msHeaderSettings = container.querySelector('[aria-label="Market Structure settings"]')
  await click(ruleButton)
  await click(msHeaderSettings)
  const chartMsDialog = container.querySelector('.market-structure-dialog')
  const msField = name => [...chartMsDialog.querySelectorAll('label')].find(label => label.textContent.startsWith(name)).querySelector('input, select')
  assert.equal(msField('Zone tolerance').value, '150', 'The chart dialog opens on the values edited in Backtest')
  assert.equal(msField('Zone tolerance').max, '300')
  assert.equal(inputFor('Zone tolerance (% ATR)').max, '300')
  const changeMsSelect = (name, value) => React.act(async () => {
    const field = msField(name)
    field.value = value
    field.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  await changeMsSelect('Confirming closes', '1')
  await changeMsSelect('Failure window', '4')
  await changeMsSelect('Rejection rule', 'atr')
  await changeMsSelect('Rejection window', '2')
  assert.equal(msField('Keep older outer levels').checked, true)
  for (const [name, valueAsNumber] of [
    ['Swing strength', 36], ['Zone tolerance', 300], ['ATR buffer', 12], ['Decisive close', 65],
    ['Secondary strength', 95], ['Touch (% ATR)', 15], ['Reversal (% ATR)', 75],
  ]) {
    const target = { value: String(valueAsNumber), valueAsNumber }
    await React.act(async () => props(msField(name)).onChange({ target, currentTarget: target }))
  }
  await click(chartMsDialog.querySelector('button[type="submit"]'))
  const sourceSettings = JSON.parse(localStorage.getItem('fyodor.indicators.market-structure.v2'))
  assert.equal(sourceSettings.swingStrength, 36)
  assert.equal(sourceSettings.rejectionMode, 'atr')
  assert.equal(inputFor('Swing strength').value, '36', 'Chart edits update the open Backtest controls')
  assert.equal(inputFor('Zone tolerance (% ATR)').value, '300')
  assert.equal(inputFor('Reversal (% ATR)').value, '75')
  assert.equal(newBacktestKeys().length, 3, 'Editing shared settings does not run a backtest')
  await React.act(async () => setNumber('Swing strength', NaN))
  assert.equal(inputFor('Swing strength').value, '')
  assert.equal(button('Run backtest').disabled, true)
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.market-structure.v2')).swingStrength, 36,
    'An unfinished numeric edit stays in the Backtest field')
  await React.act(async () => setNumber('Swing strength', 36))

  await click(saveRun)
  const beforeSyncedRun = new Set(newBacktestKeys())
  await React.act(async () => backtestDock.querySelector('form').dispatchEvent(new dom.Event('submit', { bubbles: true, cancelable: true })))
  const syncedRunKey = newBacktestKeys().find(key => !beforeSyncedRun.has(key))
  const syncedRun = JSON.parse(localStorage.getItem(syncedRunKey))
  for (const key of ['swingStrength', 'zoneTolerancePercent', 'atrBufferPercent', 'confirmationCloses', 'failureWindow',
    'decisiveClosePercent', 'keepOuterLevels', 'secondarySwingStrength', 'rejectionMode', 'rejectionWindow',
    'rejectionTouchPercent', 'rejectionMovePercent']) {
    assert.equal(syncedRun.settings[key], sourceSettings[key], `Run uses shared chart ${key}`)
  }
  assert.equal(syncedRun.lots, 0.02)
  assert.equal(syncedRun.settings.stopAtrMultiplier, 2.5)
  assert.equal(syncedRun.settings.failedBreakoutLimit, 5)
  assert.equal(syncedRun.settings.enterSweep, true)
  assert.equal(syncedRun.settings.useAtrStepTrail, true)
  assert.equal(syncedRun.settings.enabled, undefined, 'Chart visibility is excluded from strategy settings')
  await click(msHeaderSettings)
  const restoreMs = container.querySelector('.market-structure-dialog')
  await click([...restoreMs.querySelectorAll('button')].find(node => node.textContent === 'Reset defaults'))
  await click(restoreMs.querySelector('button[type="submit"]'))
  assert.equal(inputFor('Swing strength').value, '8')
  assert.equal(JSON.parse(localStorage.getItem(syncedRunKey)).settings.swingStrength, 36, 'Saved runs keep their recorded settings')
  await click(saveRun)

  const clearBacktests = backtestDock.querySelector('[aria-label="Delete all saved backtest runs"]')
  const nativeConfirm = window.confirm
  try {
    window.confirm = () => false
    await click(clearBacktests)
    assert.equal(newBacktestKeys().length, 4, 'Dismissing confirmation keeps saved runs')
    window.confirm = () => true
    await click(clearBacktests)
  } finally {
    window.confirm = nativeConfirm
  }
  assert.equal(newBacktestKeys().length, 0)
  assert.equal(localStorage.getItem(fixtureBacktestKey), null)
  assert.equal(localStorage.getItem('fyodor.backtest.save-runs.v1'), 'off', 'Deleting runs leaves the save preference intact')
  assert.equal(clearBacktests.disabled, true)
  assert.equal(backtestDock.querySelector('.backtest-summary'), null)
  await React.act(async () => scale.setVisibleRange(beforeArrowProjection))
  await click(button('Paper Trade'))
  assert.equal(plotted.at(-1).time, bars[replayIndex].time, 'Returning to Replay restores its previous playhead')
  await click(button('Return to live'))
  assert.equal(plotted.at(-1).time, liveEnd, 'Return to live restores the newest candle')
  const liveKeyboardRange = { ...logicalRange }
  const liveKeyboardPrice = { ...priceRange }
  await replayKey('ArrowLeft')
  assert.deepEqual(logicalRange, { from: liveKeyboardRange.from - 3, to: liveKeyboardRange.to - 3 })
  assert.deepEqual(priceRange, liveKeyboardPrice, 'Live keyboard pan preserves the price scale')
  assert.equal(plotted.at(-1).time, liveEnd, 'Live keyboard pan keeps the latest candle in the series')
  await replayKey('ArrowRight')
  assert.deepEqual(logicalRange, liveKeyboardRange)
  const liveJumpInput = container.querySelector('[aria-label="Paper Trade"] input[type="number"]')
  await React.act(async () => props(liveJumpInput).onChange({ target: { valueAsNumber: 1 } }))
  await click(button('Paper Trade'))
  assert.equal(container.querySelector('[aria-label="Paper Trade"]'), null)
  await replayKey('ArrowRight')
  assert.deepEqual(logicalRange, { from: liveKeyboardRange.from + 1, to: liveKeyboardRange.to + 1 })
  await replayKey('ArrowLeft')
  assert.deepEqual(logicalRange, liveKeyboardRange)
  await replayKey(' ')
  assert.equal(plotted.at(-1).time, liveEnd, 'Space outside replay leaves the chart live')
  await click(container.querySelector('[aria-label="Hide MFDI"]'))
  await React.act(async () => scale.setVisibleLogicalRange(beforeProfileRange))
  await click(showProfile)
  await click(button('Monitor this symbol'))
  const savedVp = JSON.parse(localStorage.getItem('fyodor.volume-profile-monitors.v1'))
  assert.deepEqual(savedVp, [{ symbol: 'EURUSD', broker, timeframe: 'H1', lookbackMinutes: 360, nodes: [], pocChanges: false }])
  assert.match(container.querySelector('.vp-monitor-card').textContent, /EURUSD.*360 min/)
  await click(profileModeButton('Manual'))
  assert.match(container.querySelector('.vp-monitor-card').textContent, /EURUSD.*360 min/, 'The Automatic monitor remains available in Manual')
  await reply('ohlc'); await flush()
  await tick('load', 175); await tick('load', 175); await flush()
  const monitorTable = () => container.querySelector('.vp-monitor-table')
  const cardPocs = () => [...monitorTable().querySelectorAll('tbody:nth-child(2) td:first-of-type')].map(cell => cell.textContent)
  assert.match(cardPocs()[0], /^1\.11/)
  const pocAlerts = () => [...container.querySelectorAll('.vp-monitor-card label')].find(label => label.textContent.includes('POC changes')).querySelector('input')
  const monitorGear = () => container.querySelector('[aria-label="EURUSD alert settings"]')
  assert.equal(monitorGear().getAttribute('aria-pressed'), 'false')
  assert.match(container.querySelector('.vp-monitor-trigger').textContent, /Off/)
  await click(monitorGear())
  assert.equal(monitorTable(), null)
  await click(pocAlerts())
  assert.match(container.querySelector('.vp-monitor-trigger').textContent, /Armed/)
  await click(monitorGear())
  assert.deepEqual([...monitorTable().querySelectorAll('th')].map(cell => cell.textContent),
    ['Currently at', 'Nearest level', 'Current POC', 'Previous POC', 'Nearest HVN', 'Nearest LVN'])
  profileLivePeak = 113000
  await tick('refresh', 5000); await flush()
  assert.match(container.querySelector('.vp-monitor-card').textContent, /Live POC 1\.13/)
  assert.equal(container.querySelector('.vp-alert-notice'), null, 'Live POC movement does not alert with candle-close timing')
  await click(container.querySelector('[aria-label="Volume Profile settings"]'))
  const timingSelect = [...container.querySelectorAll('[role="dialog"] select')].find(select => select.value === 'close')
  await React.act(async () => {
    timingSelect.value = 'live'
    timingSelect.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  await click(container.querySelector('[role="dialog"] button[type="submit"]'))
  await reply('ohlc'); await flush(); await tick('load', 175); await flush()
  assert.equal(container.querySelector('.vp-alert-notice'), null, 'Changing timing establishes a fresh baseline')
  profileLivePeak = 111000
  await tick('refresh', 5000); await flush()
  assert.match(container.querySelector('.vp-alert-notice').textContent, /POC changed 1\.13\d+ → 1\.11/)
  assert.match(cardPocs()[0], /^1\.11/)
  assert.match(cardPocs()[1], /^1\.13/)
  await click(container.querySelector('[aria-label="Dismiss VP alert"]'))
  await click(profileModeButton('Automatic'))
  const sizeInput = () => profileControls().querySelector('[aria-label="Box Size in minutes"]')
  const editBoxSize = () => React.act(async () => profileControls().querySelector('.volume-profile-size-trigger')
    .dispatchEvent(new dom.MouseEvent('dblclick', { bubbles: true })))
  const sizeKey = key => React.act(async () => sizeInput().dispatchEvent(new dom.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
  const savedProfileSettings = () => JSON.parse(localStorage.getItem('fyodor.indicators.volume-profile.v1'))
  const manualBoxSize = savedProfileSettings().lookbackMinutes
  await editBoxSize()
  assert.equal(sizeInput().value, '360')
  sizeInput().value = '0'
  await sizeKey('Enter')
  assert.ok(sizeInput(), 'Invalid Box Size stays open for correction')
  await sizeKey('Escape')
  assert.equal(sizeInput(), null)
  assert.equal(savedProfileSettings().autoLookbackMinutes, 360)
  await editBoxSize()
  sizeInput().value = '1094'
  await sizeKey('Enter')
  assert.match(profileControls().textContent, /BOX SIZE \(1094 min\)/)
  assert.equal(savedProfileSettings().autoLookbackMinutes, 1094)
  assert.equal(savedProfileSettings().lookbackMinutes, manualBoxSize, 'Editing Automatic leaves the Manual Box Size intact')
  await editBoxSize()
  sizeInput().value = '360'
  await sizeKey('Enter')
  const beforeReplayTestView = { ...logicalRange }, beforeReplayTestPrices = { ...priceRange }
  await click(container.querySelector('[aria-label="Hide Volume Profile"]'))
  await click(button('Paper Trade'))
  const seekReplayTest = index => React.act(async () => props(container.querySelector('[aria-label="Replay playhead"]')).onChange({ target: { valueAsNumber: index } }))
  const replayAlertsCheckbox = () => container.querySelector('.vp-replay-toggle input')
  const loadReplayAlert = async () => { await tick('load', 175); await flush() }
  replayProfileChangeAt = bars[replayIndex + 1].time + 3600
  await seekReplayTest(replayIndex + 2)
  assert.equal(replayAlertsCheckbox().checked, false)
  await click(replayAlertsCheckbox())
  await loadReplayAlert()
  assert.match(cardPocs()[0], /^1\.13/)
  const nearestCells = monitorTable().querySelectorAll('tbody:first-child tr:nth-child(2) td')
  assert.equal(nearestCells[0].textContent, 'POC below')
  assert.match(nearestCells[1].textContent, /away/)
  assert.equal(container.querySelector('.vp-alert-notice'), null, 'Enabling replay tests reads a baseline silently')
  await loadReplayAlert()
  await loadReplayAlert()
  assert.match(cardPocs()[1], /^1\.11/)
  assert.match(container.querySelector('.vp-monitor-notes').textContent, /Last seen 2 H1 candles ago/)
  await seekReplayTest(replayIndex)
  await loadReplayAlert()
  await replayKey('ArrowRight')
  await loadReplayAlert()
  assert.match(container.querySelector('.vp-alert-notice').textContent, /Replay test · EURUSD · POC changed 1\.11\d+ → 1\.13/)
  assert.match(container.querySelector('.vp-monitor-notes').textContent, /Last seen 1 H1 candle ago/)
  assert.match(container.querySelector('.vp-monitor-trigger').textContent, /Triggered just now/)
  now += 60000
  await React.act(async () => { for (const interval of intervals.values()) if (interval.ms === 15000) interval.fn() })
  assert.match(container.querySelector('.vp-monitor-trigger').textContent, /Triggered 1 min ago/)
  now -= 60000
  await click(container.querySelector('[aria-label="Dismiss VP alert"]'))
  await replayKey('ArrowLeft')
  await loadReplayAlert()
  assert.equal(container.querySelector('.vp-alert-notice'), null, 'Rewinding is silent')
  await replayKey('ArrowRight')
  await loadReplayAlert()
  assert.match(container.querySelector('.vp-alert-notice').textContent, /Replay test.*POC changed/)
  await click(container.querySelector('[aria-label="Dismiss VP alert"]'))
  await click(button('Return to live'))
  assert.equal(replayAlertsCheckbox(), null)
  assert.match(cardPocs()[0], /^1\.11/, 'The live reading is independent of the replay test')
  const beforeManualReplayRange = { ...range }
  const liveTradeControls = container.querySelector('[aria-label="Live paper trade"]')
  const liveLong = liveTradeControls.querySelector('[data-side="long"]')
  const liveShort = liveTradeControls.querySelector('[data-side="short"]')
  const liveTable = () => container.querySelector('[aria-label="Live paper trades"]')
  assert.equal(liveLong.disabled, false)
  assert.equal(liveShort.disabled, false)
  const paperOneClick = () => liveTradeControls.querySelector('input[type="checkbox"]')
  await click(paperOneClick())
  await click(liveShort)
  assert.ok(container.querySelector('[aria-label="Confirm paper market order"]'))
  await click(button('Choose entry candle'))
  assert.equal(liveShort.getAttribute('aria-pressed'), 'true')
  await click(liveShort)
  await click(paperOneClick())
  await click(liveShort)
  assert.equal(liveShort.getAttribute('aria-pressed'), 'true')
  await click(liveLong)
  const liveEntryIndex = Number(container.querySelector('[aria-label="Replay playhead"]').max)
  assert.ok(liveEntryIndex < plotted.length - 1, 'The live fixture includes a forming candle')
  await pickCandle(plotted.at(-1).time)
  assert.equal(liveLong.getAttribute('aria-pressed'), 'true')
  assert.equal(liveTable(), null, 'The forming candle cannot fill a live paper entry')
  const liveEntry = plotted[liveEntryIndex], liveMark = plotted.at(-1)
  await pickCandle(liveEntry.time)
  assert.equal(plotted.at(-1).time, liveMark.time, 'A paper entry leaves the chart live')
  assert.equal(liveTable().querySelector('tbody tr').cells[4].textContent, liveEntry.close.toFixed(5))
  assert.ok(container.querySelector('[aria-label="Live paper chart trades"]'))
  await seekReplayTest(replayIndex)
  assert.equal(liveTable(), null, 'Live positions are separate from replay positions')
  const strategyButton = button('Strategy')
  assert.equal(strategyButton.nextElementSibling, button('Return to live'))
  await click(strategyButton)
  const strategyPanel = () => document.querySelector('[role="dialog"][aria-label="Strategy"]')
  const doneStrategy = () => [...strategyPanel().querySelectorAll('button')].find(node => node.textContent === 'Done')
  const strategyField = label => [...strategyPanel().querySelectorAll('label')]
    .find(node => node.firstChild.textContent.trim() === label).querySelector('input, select')
  const strategyCheck = label => [...strategyPanel().querySelectorAll('label')]
    .find(node => node.textContent === label).querySelector('input')
  const strategySelect = (label, value) => React.act(async () => {
    const field = strategyField(label)
    field.value = value
    field.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  const strategyNumber = (label, value) => React.act(async () => {
    const input = strategyField(label)
    props(input).onChange({ currentTarget: { valueAsNumber: value } })
  })
  assert.equal(strategyPanel().querySelector('[role="tablist"]'), null, 'Paper Trade opens directly to its strategy controls')
  assert.ok(strategyPanel().querySelector('[aria-label="Move Strategy window"]'))
  assert.equal(strategyCheck('Force close one hour before New York rollover').checked, true)
  await React.act(async () => strategyPanel().querySelector('input').dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  await React.act(async () => document.body.dispatchEvent(new dom.PointerEvent('pointerdown', { bubbles: true })))
  await React.act(async () => window.dispatchEvent(new dom.Event('resize')))
  await click(strategyButton)
  assert.equal(strategyButton.getAttribute('aria-expanded'), 'true', 'Outside clicks, Escape, resizing, and the trigger keep Strategy open')
  assert.equal(strategyField('Maximum loss').value, '0')
  assert.equal(strategyField('Maximum profit (pips)').value, '0')
  assert.deepEqual([...strategyField('SL and SL+ units').options].map(option => option.value), ['usd', 'cnt', 'pips'])
  const milestoneRows = () => [...strategyPanel().querySelectorAll('[role="group"][aria-label^="Milestone "]')]
  const repeatTradeInterval = () => strategyField('For each extra profit of (pips)')
  const repeatAfterMilestones = () => strategyCheck('Repeat after the last milestone')
  assert.equal(strategyCheck('Milestones').checked, false)
  assert.equal(repeatAfterMilestones().checked, false)
  assert.equal(repeatAfterMilestones().disabled, true)
  assert.equal(strategyField('When profit reaches (pips)').disabled, true)
  assert.equal(repeatTradeInterval().disabled, true)
  await click(strategyCheck('Milestones'))
  assert.equal(strategyField('Move stop to (pips)').value, '0')
  assert.equal(repeatAfterMilestones().disabled, true, 'A zero trigger leaves the repeat checkbox disabled')
  await strategyNumber('When profit reaches (pips)', 5)
  const addMilestone = [...strategyPanel().querySelectorAll('button')].find(node => node.textContent === '+ Add milestone')
  await click(addMilestone)
  await click(addMilestone)
  assert.equal(milestoneRows().length, 3)
  await React.act(async () => {
    props(milestoneRows()[1].querySelector('input')).onChange({ currentTarget: { valueAsNumber: 10 } })
  })
  await React.act(async () => {
    props(milestoneRows()[1].querySelectorAll('input')[1]).onChange({ currentTarget: { valueAsNumber: 4.5 } })
  })
  await click(milestoneRows()[2].querySelector('button'))
  assert.deepEqual(milestoneRows().map(row => [...row.querySelectorAll('input')].map(input => input.value)), [['5', '0'], ['10', '4.5']])
  assert.equal(addMilestone.parentElement.lastElementChild.contains(repeatAfterMilestones()), true,
    'The repeat controls sit at the bottom of the milestones section')
  await click(repeatAfterMilestones())
  assert.equal(repeatTradeInterval().disabled, false)
  assert.match(strategyPanel().textContent, /one profit interval after the highest milestone/)
  await strategyNumber('For each extra profit of (pips)', 5)
  await strategyNumber('Tighten SL by (pips)', 2)
  await strategySelect('SL and SL+ units', 'usd')
  await strategySelect('SL and SL+ units', 'cnt')
  assert.deepEqual(milestoneRows().map(row => [...row.querySelectorAll('input')].map(input => input.value)), [['500', '0'], ['1000', '450']])
  assert.equal(strategyField('For each extra profit of (CNT)').value, '500')
  assert.equal(strategyField('Tighten SL by (CNT)').value, '200')
  await strategySelect('SL and SL+ units', 'usd')
  await strategySelect('SL and SL+ units', 'pips')
  await click(strategyCheck('Milestones'))
  assert.equal(strategyField('When profit reaches (pips)').disabled, true)
  assert.equal(repeatAfterMilestones().disabled, true, 'Turning off milestones pauses the repeat')
  assert.equal(repeatTradeInterval().disabled, true)
  await click(strategyCheck('Milestones'))
  assert.equal(repeatAfterMilestones().checked, true, 'Turning milestones back on restores the repeat setting')
  assert.equal(repeatTradeInterval().disabled, false)
  await click(repeatAfterMilestones())
  assert.equal(repeatTradeInterval().disabled, true)
  assert.equal(repeatTradeInterval().value, '5', 'Pausing the repeating trail retains its amounts')
  await click(strategyCheck('Milestones'))
  await click(strategyCheck('Exit on MA crossover'))
  assert.match(strategyPanel().textContent, /Uses the chart timeframe \(H1\)/)
  await click(strategyCheck('Fixed timeframe'))
  assert.equal(strategyField('MA timeframe').value, 'H1')
  assert.ok([...strategyField('MA timeframe').options].some(option => option.value === 'H4'))
  assert.equal(strategyField('First average').value, 'exponential')
  assert.equal(strategyField('First average period').value, '75')
  assert.equal(strategyField('Second average').value, 'simple')
  assert.equal(strategyField('Second average period').value, '200')
  await click(strategyCheck('Exit on MA crossover'))
  await strategyNumber('Maximum loss', -20)
  await strategyNumber('Maximum profit (pips)', 100)
  assert.equal(strategyPanel().querySelector('button[type="submit"]'), null)
  await click([...strategyPanel().querySelectorAll('button')].find(node => node.textContent === 'Done'))
  assert.equal(strategyPanel(), null)

  replayTickStart = bars[replayIndex + 1].time
  await changeReplaySpeed('Tick', '0.10 s/candle')
  await flush()
  assert.doesNotMatch(container.querySelector('[aria-label="Paper Trade"]').textContent, /Loading historical ticks/)
  prePlayback = new Set(timers.keys())
  await click(button('Play'))
  await playFrame(25)
  assert.equal(plotted.at(-1).time, replayTickStart)
  assert.equal(plotted.at(-1).high, bars[replayIndex + 1].open, 'Replay draws the current historical tick without revealing the candle high')
  const manualTradeControls = container.querySelector('[aria-label="Manual replay trade"]')
  await React.act(async () => props(manualTradeControls.querySelector('input')).onChange({ target: { valueAsNumber: 0.04 } }))
  const longReplay = manualTradeControls.querySelector('[data-side="long"]')
  await click(longReplay)
  assert.equal(longReplay.getAttribute('aria-pressed'), 'true')
  await pickCandle(bars[replayIndex + 2].time)
  assert.equal(longReplay.getAttribute('aria-pressed'), 'true', 'Manual entries cannot fill on unrevealed candles')
  await React.act(async () => scale.setVisibleRange({ from: bars[replayIndex - 2].time, to: replayTickStart }))
  await pickCandle(replayTickStart)
  assert.equal(longReplay.getAttribute('aria-pressed'), 'false')
  const manualTable = () => container.querySelector('[aria-label="Manual replay trades"]')
  assert.equal(manualTable().parentElement.previousElementSibling, manualTradeControls)
  assert.equal(manualTradeControls.previousElementSibling.className, 'chart-replay-ruler')
  const manualCells = [...manualTable().querySelectorAll('tbody td')].map(cell => cell.textContent)
  assert.deepEqual(manualCells.slice(0, 5), ['Long', '$0.00', '0.00', '0.04', bars[replayIndex + 1].open.toFixed(5)])
  assert.deepEqual(manualCells.slice(5, 7), [
    (bars[replayIndex + 1].open - .002).toFixed(5), (bars[replayIndex + 1].open + .01).toFixed(5),
  ])
  await click(manualTable().querySelector('thead button'))
  const paperColumns = document.querySelector('[aria-label="Trade columns"]')
  const cntColumn = paperColumns.querySelector('[data-column="profitCnt"] input')
  assert.equal(cntColumn.checked, false)
  await click(cntColumn)
  assert.match(manualTable().textContent, /0 CNT/)
  await click(cntColumn)
  const commentColumn = paperColumns.querySelector('[data-column="comment"] input')
  assert.equal(commentColumn.checked, false)
  const backtestColumnsBefore = localStorage.getItem('fyodor.backtest.hidden-columns.v1')
  await click(commentColumn)
  assert.equal(manualTable().querySelector('thead button[title="Show or hide trade columns"]')?.textContent, 'Side')
  assert.match(manualTable().querySelector('thead').textContent, /Comment/)
  assert.ok(!JSON.parse(localStorage.getItem('fyodor.paper-trade.hidden-columns.v1')).includes('comment'))
  assert.equal(localStorage.getItem('fyodor.backtest.hidden-columns.v1'), backtestColumnsBefore)
  await click(commentColumn)
  await React.act(async () => window.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  const manualArrow = container.querySelector('[aria-label="Replay chart trades"] .backtest-entry-arrow')
  assert.ok(manualArrow)
  await React.act(async () => manualArrow.dispatchEvent(new dom.MouseEvent('click', { bubbles: true })))
  assert.equal(manualArrow.getAttribute('aria-pressed'), 'true')
  const riskLadder = () => container.querySelector('[aria-label="Replay risk ladder"]')
  assert.ok(riskLadder().querySelector('[aria-label="Drag Stop Loss price"]'))
  await click(strategyButton)
  const originalEntry = bars[replayIndex + 1].open
  const paperCell = index => manualTable().querySelector('tbody tr').cells[index].textContent
  await strategyNumber('Maximum loss', -25)
  const editedStop = (originalEntry - .0025).toFixed(5)
  assert.equal(paperCell(5), editedStop, 'An SL edit applies to the existing trade while Strategy is open')
  assert.equal(riskLadder().querySelector('.risk-ladder-current-stop text').textContent.trim(), `SL ${editedStop} · -25 pips`)
  await strategyNumber('Maximum profit (pips)', 80)
  const editedTarget = (originalEntry + .008).toFixed(5)
  assert.equal(paperCell(6), editedTarget)
  assert.equal(riskLadder().querySelector('.paper-trade-target text').textContent, `MAX TP ${editedTarget} · +80 pips`)
  assert.ok(riskLadder().querySelector('.risk-ladder-target-fill'), 'The target area is shaded even before it is reached')
  assert.equal(container.querySelector('[aria-label="Replay chart trades"] .backtest-entry-arrow'), manualArrow)
  await strategyNumber('Maximum loss', NaN)
  assert.equal(paperCell(5), editedStop, 'An empty input keeps the last valid levels')
  await click(doneStrategy())
  await click(strategyButton)
  assert.equal(strategyField('Maximum loss').value, '-25', 'Reopening restores the last valid value')
  await strategySelect('SL and SL+ units', 'usd')
  await strategyNumber('Maximum loss', -4)
  assert.match(riskLadder().querySelector('.risk-ladder-current-stop text').textContent, /-\$4\.00/)
  assert.match(riskLadder().querySelector('.paper-trade-target text').textContent, /\+80 pips/)
  await strategySelect('SL and SL+ units', 'pips')
  await strategyNumber('Maximum loss', -25)
  await click([...strategyPanel().querySelectorAll('button')].find(node => node.textContent === 'Done'))
  await flush()
  const editStops = manualTable().querySelector('[aria-label^="Strategy for paper trade"]')
  const paperStrategyPriceScale = { range: { ...priceRange }, shift: priceShift }
  const zoomedAway = { from: 2.5, to: 2.6 }
  await React.act(async () => priceScale.setVisibleRange(zoomedAway))
  await click(editStops)
  await flush()
  assert.deepEqual(priceRange, zoomedAway, 'Opening Paper Trade Strategy preserves a zoomed price scale with off-screen levels')
  await click(editStops)
  await React.act(async () => { priceRange = paperStrategyPriceScale.range; priceShift = paperStrategyPriceScale.shift })
  await click(editStops)
  await flush()
  const stopEditor = document.getElementById(editStops.getAttribute('aria-controls'))
  assert.equal(editStops.getAttribute('aria-expanded'), 'true')
  assert.equal(stopEditor.getAttribute('role'), 'dialog')
  assert.equal(manualTable().querySelector('.paper-editor-row'), null, 'Paper positions use the Strategy popover')
  assert.ok(container.querySelector('[aria-label="Drag Take Profit price"]'))
  const overrideTarget = Number((Math.max(originalEntry, plotted.at(-1).close) + .013).toFixed(5))
  const positionTarget = () => [...document.querySelectorAll('.replay-popover label')].find(label => label.textContent === 'TP amount').querySelector('input')
  const positionButton = label => [...document.querySelectorAll('.replay-popover button')].find(node => node.textContent === label)
  const overridePips = (overrideTarget - originalEntry) * 10_000
  await React.act(async () => props(positionTarget()).onChange({ currentTarget: { value: String(overridePips) } }))
  await click(positionButton('Cancel'))
  assert.equal(editStops.getAttribute('aria-expanded'), 'false')
  assert.equal(stopEditor.isConnected, false)
  assert.equal(document.activeElement, editStops)
  assert.equal(paperCell(6), editedTarget)
  await click(editStops)
  await React.act(async () => props(positionTarget()).onChange({ currentTarget: { value: String(overridePips - .1) } }))
  const targetGrip = container.querySelector('[aria-label="Drag Take Profit price"]')
  await React.act(async () => targetGrip.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
  assert.ok(Math.abs(Number(positionTarget().value) - overridePips) < .0001, 'A chart edit updates the Strategy input')
  await click(positionButton('Apply'))
  assert.equal(editStops.getAttribute('aria-expanded'), 'false')
  assert.equal(paperCell(6), overrideTarget.toFixed(5))
  await click(strategyButton)
  await strategyNumber('Maximum profit (pips)', 90)
  assert.equal(paperCell(6), overrideTarget.toFixed(5), 'A manual TP overrides subsequent strategy edits')
  await strategyNumber('Maximum profit (pips)', 80)
  await click([...strategyPanel().querySelectorAll('button')].find(node => node.textContent === 'Done'))
  await click(strategyButton)
  if (strategyCheck('Milestones').checked) await click(strategyCheck('Milestones'))
  await click(doneStrategy())
  await click(editStops)
  const currentPaperArrow = container.querySelector('[aria-label="Replay chart trades"] .backtest-entry-arrow')
  assert.ok(currentPaperArrow)
  await React.act(async () => currentPaperArrow.dispatchEvent(new dom.MouseEvent('click', { bubbles: true })))
  assert.equal(editStops.getAttribute('aria-expanded'), 'false', 'The entry arrow leaves the position Strategy popover')
  const chartLevels = manualTable().querySelector('[aria-label^="Chart levels for paper trade"]')
  await click(chartLevels)
  assert.equal(chartLevels.getAttribute('aria-pressed'), 'false')
  await click(chartLevels)
  assert.equal(chartLevels.getAttribute('aria-pressed'), 'true')
  const paperGrip = label => riskLadder().querySelector(`[aria-label="${label}"]`)
  const nudgePaperLevel = (label, key) => React.act(async () => {
    const handle = paperGrip(label)
    assert.ok(handle, label)
    handle.dispatchEvent(new dom.KeyboardEvent('keydown', { key, bubbles: true }))
  })
  await nudgePaperLevel('Drag Stop Loss price', 'ArrowDown')
  assert.equal(paperCell(5), (Number(editedStop) - .00001).toFixed(5), 'Chart SL edits apply directly to Paper Trade')
  await nudgePaperLevel('Drag MAX TP', 'ArrowUp')
  assert.equal(paperCell(6), (overrideTarget + .00001).toFixed(5), 'Chart TP edits apply directly to Paper Trade')
  await click(strategyButton)
  await click(strategyCheck('Milestones'))
  await click(doneStrategy())
  const milestoneGrip = 'Drag SL+ milestone 1 lock'
  const oldLock = Number(paperGrip(milestoneGrip).getAttribute('aria-valuenow'))
  await nudgePaperLevel(milestoneGrip, 'ArrowDown')
  assert.equal(Number(paperGrip(milestoneGrip).getAttribute('aria-valuenow')).toFixed(5), (oldLock - .00001).toFixed(5),
    'Enabling SL+ after moving the stop exposes a working blue lock')
  await click(manualTable().querySelector('[aria-label^="Close position"]'))
  assert.match(manualTable().textContent, /Manual exit/)
  prePlayback = new Set(timers.keys())
  await click(button('Play'))
  const beforeTickSetData = counters.setData ?? 0
  const beforeTickUpdate = counters.update ?? 0
  await React.act(async () => {
    for (const notify of hoverListeners) notify({ paneIndex: 0, time: replayTickStart, point: { x: 240, y: 100 } })
  })
  await playFrame(50)
  assert.equal(plotted.at(-1).high, bars[replayIndex + 1].high)
  assert.equal(counters.setData ?? 0, beforeTickSetData, 'The next tick with an active crosshair keeps the loaded candle series')
  assert.equal(counters.update, beforeTickUpdate + 1, 'The next tick updates only the forming candle')
  await click(button('Pause'))
  await changeReplaySpeed('Fast', '20 candles/s')
  prePlayback = new Set(timers.keys())
  await click(button('Play'))
  await playFrame(100)
  assert.equal(plotted.at(-1).time, bars[replayIndex + 2].time, 'Replay fast-forward completes a batch from the current tick')
  await seekReplayTest(replayIndex)
  assert.equal(manualTable(), null, 'Rewind hides the entry and exit created after the playhead')
  await seekReplayTest(replayIndex + 2)
  assert.match(manualTable().textContent, /Manual exit/, 'Seeking forward restores the same manual exit')
  await click(manualTable().querySelector('[aria-label^="Delete closed trade"]'))
  assert.equal(container.querySelector('[aria-label="Replay chart trades"]'), null)
  await seekReplayTest(replayIndex)
  await seekReplayTest(replayIndex + 2)
  assert.equal(manualTable(), null, 'Rewinding does not restore a deleted paper trade')
  await changeReplaySpeed('Standard', '2×')
  await seekReplayTest(replayIndex)
  const paperOrderSelect = () => container.querySelector('[aria-label="Manual replay trade"] select')
  const setPaperOrderType = value => React.act(async () => {
    const select = paperOrderSelect()
    select.value = value
    select.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  const limitInput = () => container.querySelector('[aria-label="Paper limit order"] input[type="number"]')
  const setLimitPrice = price => React.act(async () => props(limitInput()).onChange({ target: { value: String(price) } }))
  const limitEntry = Number((Math.min(plotted.at(-1).close, bars[replayIndex + 1].low + .00001) - .00002).toFixed(5))
  await setPaperOrderType('buy-limit')
  await setLimitPrice(limitEntry)
  await click(button('Place limit'))
  assert.match(manualTable().textContent, /Working/)
  const editLimit = button('Edit order')
  await click(editLimit)
  const limitEditor = document.getElementById(editLimit.getAttribute('aria-controls'))
  assert.equal(limitEditor.previousElementSibling, editLimit.closest('tr'))
  await setLimitPrice(Number((limitEntry - .0001).toFixed(5)))
  await click(button('Review changes'))
  await click(button('Save limit changes'))
  assert.equal(limitEditor.isConnected, false)
  assert.match(manualTable().textContent, /Working/)
  await click(button('Cancel order'))
  assert.equal(manualTable(), null)
  await setPaperOrderType('buy-limit')
  const fillableEntry = Number((plotted.at(-1).close - .0001).toFixed(5))
  assert.ok(bars[replayIndex + 1].low <= fillableEntry, 'The next fixture candle touches the limit')
  await setLimitPrice(fillableEntry)
  await click(button('Place limit'))
  await click(button('Edit order'))
  await seekReplayTest(replayIndex + 1)
  assert.match(manualTable().textContent, /Open/)
  assert.equal(limitInput(), null, 'Filling a working limit closes its editor')
  assert.equal(paperCell(4), fillableEntry.toFixed(5))
  await click(manualTable().querySelector('[aria-label^="Show entry for paper"]'))
  assert.equal((logicalRange.from + logicalRange.to) / 2, replayIndex + 1)
  await seekReplayTest(replayIndex)
  assert.match(manualTable().textContent, /Working/, 'Rewinding before a limit fill restores its working state')
  assert.equal(limitInput(), null, 'Rewinding leaves the restored limit editor collapsed')
  await click(strategyButton)
  assert.deepEqual(milestoneRows().map(row => [...row.querySelectorAll('input')].map(input => input.value)), [['5', '0'], ['10', '4.5']],
    'Reopening Strategy preserves milestone rows')
  assert.equal(repeatTradeInterval().value, '5')
  await click(doneStrategy())
  await seekReplayTest(replayIndex + 1)
  assert.equal(paperCell(5), (fillableEntry - .0025).toFixed(5), 'A filled limit uses the configured strategy stop')
  await click(strategyButton)
  await strategyNumber('Maximum loss', 0)
  await strategyNumber('Maximum profit (pips)', 0)
  await click(doneStrategy())
  await click(container.querySelector('[aria-label="Manual replay trade"] [data-side="long"]'))
  await pickCandle(bars[replayIndex + 1].time)
  const blankMarketTrade = () => [...manualTable().querySelectorAll('tbody tr')].find(row =>
    row.cells[4].textContent === bars[replayIndex + 1].close.toFixed(5))
  const blankTradeRow = blankMarketTrade()
  assert.deepEqual([blankTradeRow.cells[5].textContent, blankTradeRow.cells[6].textContent], ['—', '—'],
    'Paper Trade can place a trade with both protective levels disabled')
  assert.equal(blankTradeRow.cells[2].textContent, '—', 'A trade without an initial SL has no R value')
  await click(blankTradeRow.querySelector('[aria-label^="Chart levels for paper trade"]'))
  assert.ok([...blankTradeRow.querySelectorAll('button')].some(button => button.textContent === 'Add SL'))
  assert.ok([...blankTradeRow.querySelectorAll('button')].some(button => button.textContent === 'Add TP'))
  await click(blankTradeRow.querySelector('[aria-label^="Chart levels for paper trade"]'))
  const crossStart = Math.floor(bars[replayIndex + 2].time / 1800) * 1800
  paperMaCandles = [1.10, 1.10, 1.10, 1.10, 1.14, 1.18, 1.14, 1.14].map((close, i) => ({
    time: crossStart + (i - 6) * 1800, open: close, high: close, low: close, close,
  }))
  await click(strategyButton)
  await click(strategyCheck('Exit on MA crossover'))
  await strategySelect('MA timeframe', 'M30')
  await strategyNumber('First average period', 2)
  await strategyNumber('Second average period', 3)
  await click(doneStrategy())
  assert.match(blankTradeRow.textContent, /Open/)
  await seekReplayTest(replayIndex + 2)
  assert.ok(requests.some(url => url.startsWith('/api/v1/technical/candles?') && url.includes('timeframe=M30')))
  assert.equal(blankMarketTrade().cells[7].textContent,
    '1.14000 · MA crossover', 'The paper exit uses the M30 candle price on the H1 chart')
  await click(button('Return to live'))
  paperMaCandles = []
  assert.equal(manualTable(), null, 'Returning to live clears the manual replay session')
  await click(liveTable().querySelector('[aria-label^="Chart levels for paper trade"]'))
  for (const label of ['Add SL', 'Add TP']) {
    const add = [...liveTable().querySelectorAll('button')].find(button => button.textContent === label)
    if (add) await click(add)
  }
  const livePaperLadder = container.querySelector('[aria-label="Live paper risk ladder"]')
  assert.ok(livePaperLadder?.querySelector('[aria-label="Drag Stop Loss price"]'))
  const livePaperTarget = livePaperLadder.querySelector('[aria-label="Drag MAX TP"]')
  const beforePaperTarget = Number(livePaperTarget.getAttribute('aria-valuenow'))
  await React.act(async () => livePaperTarget.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
  assert.equal(liveTable().querySelector('tbody tr').cells[6].textContent, (beforePaperTarget + .00001).toFixed(5),
    'Adding and moving a TP from Chart levels also works with a live paper position')
  const closePaper = liveTable().querySelector('[aria-label^="Close position"]')
  assert.equal(closePaper.textContent, 'Close position', 'The live paper position is still open after returning from replay')
  const liveExitPrice = plotted.at(-1).close.toFixed(5)
  await click(closePaper)
  assert.equal(liveTable().querySelector('tbody tr').cells[7].textContent, `${liveExitPrice} · Manual exit`)
  await click(liveTable().querySelector('[aria-label^="Delete closed trade"]'))
  assert.equal(liveTable(), null)
  await React.act(async () => scale.setVisibleRange(beforeManualReplayRange))
  await click(button('Paper Trade'))
  replayProfileChangeAt = null
  await React.act(async () => {
    replayChart.dispatchEvent(new dom.Event('wheel', { bubbles: true }))
    scale.setVisibleLogicalRange(beforeReplayTestView)
    priceScale.setVisibleRange(beforeReplayTestPrices)
  })
  await click(monitorGear())
  await click(container.querySelector('[aria-label="Stop monitoring EURUSD"]'))
  assert.equal(JSON.parse(localStorage.getItem('fyodor.volume-profile-monitors.v1')).length, 0)
  if (pending.get('ohlc')?.length) await reply('ohlc')
  await click(button('Market Watch'))
  const pctlToggle = container.querySelector('[aria-label="Show PCTL"]')
  const pctlSlider = () => container.querySelector('[aria-label="PCTL swing strength"]')
  assert.equal(pctlToggle.parentElement.nextElementSibling, showProfile.parentElement)
  const msv2Toggle = container.querySelector('[aria-label="Show MSV2"]')
  const reactionBandToggle = container.querySelector('[aria-label="Show Reaction Band"]')
  assert.equal(reactionBandToggle.textContent, 'RB')
  assert.equal(reactionBandToggle.parentElement.nextElementSibling, msv2Toggle.parentElement)
  const reactionSettingsButton = container.querySelector('[aria-label="Reaction Band settings"]')
  const beforeReactionBand = primitives.size
  await click(reactionSettingsButton)
  const reactionSettings = dom.document.querySelector('.reaction-band-popover')
  assert.equal(reactionSettingsButton.getAttribute('aria-expanded'), 'true')
  const reactionTabs = [...reactionSettings.querySelectorAll('[role="tab"]')]
  assert.deepEqual(reactionTabs.map(tab => tab.textContent), ['Input', 'Style'])
  assert.equal(reactionTabs[0].getAttribute('aria-selected'), 'true')
  const reactionField = name => [...reactionSettings.querySelectorAll('label')]
    .find(label => label.firstChild.textContent === name).querySelector('input, select')
  assert.equal(reactionField('Breakaway distance (% of band)').value, '100')
  const setReactionNumber = (name, valueAsNumber) => React.act(async () =>
    props(reactionField(name)).onChange({ currentTarget: { valueAsNumber } }))
  const applyReactionSettings = reactionSettings.querySelector('button[type="submit"]')
  await setReactionNumber('Acceptance buffer (% of band)', 101)
  await click(applyReactionSettings)
  assert.match(reactionSettings.querySelector('[role="alert"]').textContent, /Hold cannot exceed breakaway/)
  await setReactionNumber('Acceptance buffer (% of band)', 50)
  await click(reactionTabs[1])
  assert.equal(reactionTabs[1].getAttribute('aria-selected'), 'true')
  assert.equal(reactionField('Past band opacity (%)').value, '100')
  assert.equal(reactionField('Markers').value, 'hover')
  assert.equal(reactionField('Range history').value, 'current')
  assert.equal(reactionField('Project bands during a test').checked, false)
  await click(reactionField('Project bands during a test'))
  await setReactionNumber('Projection (minutes)', 90)
  await setReactionNumber('Marker size (px)', 24)
  await setReactionNumber('Number size (px)', 13)
  const setReactionSelect = (name, value) => React.act(async () => {
    const select = reactionField(name)
    select.value = value
    select.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  await setReactionSelect('Markers', 'off')
  await setReactionSelect('Marker placement', 'close')
  await setReactionSelect('Range history', 'all')
  await click(applyReactionSettings)
  const reactionPreferences = () => JSON.parse(localStorage.getItem('fyodor.indicators.reaction-band.v1'))
  assert.equal(dom.document.querySelector('.reaction-band-popover'), null)
  assert.equal(reactionPreferences().markerVisibility, 'off')
  assert.equal(reactionPreferences().extendBands, true)
  assert.equal(reactionPreferences().projectionMinutes, 90)
  assert.equal(reactionPreferences().markerSize, 24)
  assert.equal(reactionPreferences().numberSize, 13)
  assert.equal(reactionPreferences().markerPlacement, 'close')
  assert.equal(reactionPreferences().rangeHistory, 'all')
  await click(reactionBandToggle)
  assert.equal(primitives.size, beforeReactionBand + 1, 'RB attaches its own price-chart primitive')
  assert.equal(reactionPreferences().enabled, true)
  assert.ok(requests.some(url => url.startsWith('/api/v1/reaction-quotes?')), 'The chart requests raw broker quotes for RB')
  assert.ok(requests.some(url => url.startsWith('/api/v1/reaction-history?')), 'RB requests its own market history')
  assert.equal(msv2Toggle.getAttribute('aria-pressed'), 'false')
  await click(container.querySelector('[aria-label="Hide Reaction Band"]'))
  assert.equal(primitives.size, beforeReactionBand)
  assert.equal(msv2Toggle.parentElement.nextElementSibling, pctlToggle.parentElement)
  const beforeMsv2 = new Set(primitives)
  await click(msv2Toggle)
  assert.equal(container.querySelector('[aria-label="Hide MSV2"]').getAttribute('aria-pressed'), 'true')
  assert.equal(pctlToggle.getAttribute('aria-pressed'), 'false')
  assert.equal(showMarketStructure.getAttribute('aria-pressed'), 'false')
  assert.equal(primitives.size, beforeMsv2.size + 1)
  const msv2Primitive = [...primitives].find(primitive => !beforeMsv2.has(primitive))
  assert.ok(container.querySelector('[aria-label="MSV2 line actions"]'))
  assert.ok(container.querySelector('[aria-label="Save MSV2 middle as trend line"]').disabled, 'Unavailable lines cannot be saved')
  await click(container.querySelector('[aria-label="Hide MSV2"]'))
  assert.equal(container.querySelector('[aria-label="MSV2 line actions"]'), null)
  assert.ok(primitives.has(msv2Primitive), 'Hiding MSV2 preserves the indicator session')
  await click(container.querySelector('[aria-label="Show MSV2"]'))
  assert.equal(primitives.size, beforeMsv2.size + 1, 'Showing MSV2 again uses the same primitive')
  await click(container.querySelector('[aria-label="Hide MSV2"]'))
  assert.equal(pctlSlider(), null)
  const beforePctl = primitives.size
  await click(pctlToggle)
  assert.equal(primitives.size, beforePctl + 1)
  assert.deepEqual([pctlSlider().min, pctlSlider().max, pctlSlider().value], ['1', '99', '8'])
  await React.act(async () => props(pctlSlider()).onChange({ currentTarget: { valueAsNumber: 32 } }))
  assert.equal(pctlSlider().value, '32')
  assert.deepEqual(JSON.parse(localStorage.getItem('fyodor.indicators.pctl.v1')), { enabled: true, swingStrength: 32 })
  assert.equal(primitives.size, beforePctl + 1, 'PCTL slider keeps the same price-pane primitive attached')
  await click(container.querySelector('[aria-label="Hide PCTL"]'))
  assert.equal(primitives.size, beforePctl)
  assert.equal(pctlSlider(), null)

  const marketStructureSettings = container.querySelector('[aria-label="Market Structure settings"]')
  const swingSlider = () => container.querySelector('[aria-label="Market Structure indicator"] input[type="range"]')
  const extendMarketStructure = () => container.querySelector('[aria-label="Reactivate retested zones"]')
  const majorTrendlines = () => container.querySelector('[aria-label="Major trendlines"]')
  const minorTrendlines = () => container.querySelector('[aria-label="Minor trendlines"]')
  assert.equal(swingSlider(), null)
  assert.equal(extendMarketStructure(), null)
  assert.equal(showMarketStructure.nextElementSibling, marketStructureSettings)
  const showEfficiencyRatio = container.querySelector('[aria-label="Show Efficiency Ratio"]')
  assert.equal(showMarketStructure.parentElement.nextElementSibling,
    showEfficiencyRatio.parentElement, 'Efficiency Ratio follows Market Structure')
  assert.equal(showEfficiencyRatio.parentElement.nextElementSibling,
    container.querySelector('[aria-label="Show ATR"]').parentElement, 'Efficiency Ratio sits immediately left of ATR')
  await click(marketStructureSettings)
  const marketStructureDialog = container.querySelector('[role="dialog"]')
  const marketStructureTabs = [...marketStructureDialog.querySelectorAll('[role="tab"]')]
  assert.deepEqual(marketStructureTabs.map(button => button.textContent), ['Inputs', 'Style'])
  assert.equal(marketStructureTabs[0].getAttribute('aria-selected'), 'true')
  assert.deepEqual([...marketStructureDialog.querySelectorAll('legend')].map(legend => legend.textContent),
    ['Swing levels', 'Breakouts', 'Rejections'])
  assert.equal(marketStructureDialog.querySelector('[aria-expanded]'), null)
  assert.equal(marketStructureDialog.querySelector('input[type="number"]').value, '8')
  assert.deepEqual([...marketStructureDialog.querySelectorAll('select')].map(select => select.value), ['2', '3', 'simple'])
  const msExample = marketStructureDialog.querySelector('[aria-label="M5 examples"]')
  assert.match(msExample.textContent, /40 minutes/)
  assert.match(msExample.textContent, /The next candle closes back below/)
  const rejectionMode = [...marketStructureDialog.querySelectorAll('label')].find(label => label.textContent.startsWith('Rejection rule')).querySelector('select')
  const selectRejection = value => React.act(async () => {
    rejectionMode.value = value
    rejectionMode.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  await selectRejection('atr')
  assert.ok([...marketStructureDialog.querySelectorAll('label')].some(label => label.textContent.startsWith('Touch (% ATR)')))
  assert.match(msExample.textContent, /within 3 candles/)
  await selectRejection('simple')
  assert.ok(![...marketStructureDialog.querySelectorAll('label')].some(label => label.textContent.startsWith('Touch (% ATR)')))
  const structureInput = name => [...marketStructureDialog.querySelectorAll('label')]
    .find(label => label.textContent === name).querySelector('input')
  const zoneTolerance = structureInput('Zone tolerance (% ATR)')
  const breakoutBuffer = structureInput('ATR buffer (%)')
  assert.equal(zoneTolerance.value, '25')
  assert.equal(breakoutBuffer.value, '10')
  await React.act(async () => props(zoneTolerance).onChange({ target: { valueAsNumber: 35 } }))
  await click(marketStructureTabs[1])
  assert.equal(marketStructureTabs[1].getAttribute('aria-selected'), 'true')
  assert.ok(marketStructureDialog.querySelector('[aria-label="Style examples"] .joined'))
  assert.deepEqual([...marketStructureDialog.querySelectorAll('legend')].map(legend => legend.textContent),
    ['Visibility', 'Appearance', 'Marker colors'])
  const structureCheckbox = name => [...marketStructureDialog.querySelectorAll('label')]
    .find(label => label.textContent === name).querySelector('input')
  const levelHistory = [...marketStructureDialog.querySelectorAll('label')].find(label => label.textContent.startsWith('Level history')).querySelector('select')
  assert.equal(levelHistory.value, 'tested')
  await React.act(async () => {
    levelHistory.value = 'all'
    levelHistory.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  await click(structureCheckbox('Group nearby zones'))
  assert.ok(!marketStructureDialog.querySelector('[aria-label="Style examples"] .joined'))
  assert.ok(marketStructureDialog.querySelector('[aria-label="Style examples"] .second'))
  const dashedLines = structureCheckbox('Dashed outlines')
  const solidLines = structureCheckbox('Solid outlines')
  const untouchedLevels = structureCheckbox('Show untouched levels')
  assert.equal(dashedLines.checked, true)
  assert.equal(solidLines.checked, true)
  await click(dashedLines)
  assert.equal(untouchedLevels.disabled, true)
  assert.equal(solidLines.checked, true)
  await click(dashedLines)
  assert.equal(untouchedLevels.disabled, false)
  const historicalTrendlines = structureCheckbox('Show historical trendlines')
  assert.equal(historicalTrendlines.disabled, true)
  assert.equal(historicalTrendlines.checked, false)
  await click(structureCheckbox('Auto Trendlines'))
  assert.equal(historicalTrendlines.disabled, false)
  await click(historicalTrendlines)
  const sweepColor = [...marketStructureDialog.querySelectorAll('label')].find(label => label.textContent === 'Sweep').querySelector('input')
  await React.act(async () => props(sweepColor).onChange({ target: { value: '#123456' } }))
  await click(marketStructureDialog.querySelector('button[type="submit"]'))
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.market-structure.v2')).markerColors.sweep, '#123456')
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.market-structure.v2')).showHistoricalTrendlines, true)
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.market-structure.v2')).zoneTolerancePercent, 35)
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.market-structure.v2')).rejectionMode, 'simple')
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.market-structure.v2')).levelHistory, 'all')
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.market-structure.v2')).groupNearbyZones, false)
  const beforeMarketStructure = primitives.size
  await click(showMarketStructure)
  assert.equal(primitives.size, beforeMarketStructure + 1, 'Market Structure attaches to the existing price pane')
  assert.equal(panes.length, 1)
  const hideMarketStructure = container.querySelector('[aria-label="Hide Market Structure"]')
  assert.equal(swingSlider().parentElement.nextElementSibling, extendMarketStructure())
  assert.equal(extendMarketStructure().nextElementSibling, majorTrendlines())
  assert.equal(majorTrendlines().nextElementSibling, minorTrendlines())
  assert.equal(minorTrendlines().nextElementSibling, hideMarketStructure)
  assert.deepEqual([extendMarketStructure(), majorTrendlines(), minorTrendlines()].map(button => button.textContent), ['E', 'M', 'm'])
  assert.equal(extendMarketStructure().getAttribute('aria-pressed'), 'false')
  await click(extendMarketStructure())
  assert.equal(extendMarketStructure().getAttribute('aria-pressed'), 'true')
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.market-structure.v2')).reactivateRetestedZones, true)
  assert.equal(majorTrendlines().getAttribute('aria-pressed'), 'true')
  await click(minorTrendlines())
  assert.equal(minorTrendlines().getAttribute('aria-pressed'), 'false')
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.market-structure.v2')).showMinorTrendlines, false)
  await click(majorTrendlines())
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.market-structure.v2')).showAutoTrendlines, false)
  await click(majorTrendlines())
  assert.equal(majorTrendlines().getAttribute('aria-pressed'), 'true')
  assert.equal(minorTrendlines().getAttribute('aria-pressed'), 'false')
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.market-structure.v2')).showAutoTrendlines, true)
  assert.deepEqual([swingSlider().min, swingSlider().max, swingSlider().step, swingSlider().value], ['1', '200', '1', '8'])
  const slideStructure = valueAsNumber => React.act(async () => props(swingSlider()).onChange({ currentTarget: { valueAsNumber } }))
  const sliderLabel = swingSlider().parentElement.querySelector('button')
  assert.equal(sliderLabel.textContent, 'Swing strength')
  await click(sliderLabel)
  assert.equal(sliderLabel.textContent, 'Lookback')
  assert.deepEqual([swingSlider().min, swingSlider().max, swingSlider().step, swingSlider().value], ['100', '20000', '100', '500'])
  await slideStructure(1100)
  assert.equal(swingSlider().getAttribute('aria-valuetext'), '1100 candles')
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.market-structure.v2')).trendlineLookback, 1100)
  await click(sliderLabel)
  assert.equal(swingSlider().value, '8', 'Changing the lookback preserves swing strength')
  await slideStructure(200)
  assert.equal(swingSlider().value, '200')
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.market-structure.v2')).swingStrength, 200)
  assert.equal(primitives.size, beforeMarketStructure + 1, 'Scrubbing keeps the existing price-pane overlay attached')
  await click(marketStructureSettings)
  const syncedSettings = container.querySelector('[role="dialog"]')
  const swingSetting = syncedSettings.querySelector('input[type="number"]')
  assert.equal(swingSetting.value, '200')
  assert.equal(swingSetting.max, '200')
  await click([...syncedSettings.querySelectorAll('button')].find(button => button.textContent === 'Cancel'))
  await slideStructure(8)
  await click(sliderLabel)
  assert.equal(swingSlider().value, '1100')
  await slideStructure(500)
  await click(sliderLabel)
  await click(container.querySelector('[aria-label="Hide Market Structure"]'))
  assert.equal(primitives.size, beforeMarketStructure)
  assert.equal(swingSlider(), null)
  assert.equal(extendMarketStructure(), null)
  assert.equal(majorTrendlines(), null)
  assert.equal(minorTrendlines(), null)
  assert.equal(container.querySelector('[aria-label="Show ATR"]').parentElement.nextElementSibling,
    container.querySelector('[aria-label="Show Volume"]').parentElement, 'ATR sits immediately left of Volume')
  await click(container.querySelector('[aria-label="ATR settings"]')); await flush()
  assert.equal(container.querySelector('[aria-label="ATR length"]').value, '14')
  await click([...container.querySelectorAll('.rsi-settings-dialog button')].find(button => button.textContent === 'Cancel')); await flush()
  await click(container.querySelector('[aria-label="Efficiency Ratio settings"]')); await flush()
  const erDialog = container.querySelector('.rsi-settings-dialog')
  const erLength = erDialog.querySelector('[aria-label="ER length"]')
  assert.equal(erLength.value, '20')
  await React.act(async () => props(erLength).onChange({ target: { value: '25' } }))
  await React.act(async () => erDialog.dispatchEvent(new dom.Event('submit', { bubbles: true, cancelable: true })))
  await click(showEfficiencyRatio); await flush()
  const erPreferences = JSON.parse(localStorage.getItem('fyodor.indicators.efficiency-ratio.v1'))
  assert.deepEqual([erPreferences.enabled, erPreferences.length], [true, 25])
  assert.match(container.querySelector('[aria-label="Efficiency Ratio values"]').textContent, /^ER 25/)
  await click(container.querySelector('[aria-label="Hide Efficiency Ratio"]')); await flush()
  assert.equal(container.querySelector('[aria-label="Efficiency Ratio values"]'), null)
  const macroControls = indicatorControls.nextElementSibling
  assert.equal(macroControls.getAttribute('aria-label'), 'MFDI indicator', 'MFDI is available beside RSI on FX pairs')
  const maControls = macroControls.nextElementSibling
  assert.equal(maControls.getAttribute('aria-label'), 'MA indicator')
  assert.equal(maControls.nextElementSibling.getAttribute('role'), 'separator')
  assert.equal(maControls.nextElementSibling.nextElementSibling, container.querySelector('.chart-event-toggle'))
  assert.equal(container.querySelector('.chart-toolbar-center').firstElementChild.getAttribute('aria-label'), 'Chart timeframe')
  assert.equal(container.querySelector('.timeframe-selector').nextElementSibling.getAttribute('aria-label'), 'Refocus chart')
  for (const label of ['Show events', 'Show Detail']) assert.ok(container.querySelector(`[aria-label="${label}"] svg`), 'Panel buttons use matching outline SVG icons')
  const beforeRsiRange = { ...logicalRange }
  const beforeEmptyMacroQueries = requests.filter(url => url.startsWith('/storage-api/calendar')).length
  await click(container.querySelector('[aria-label="Show MFDI"]')); await flush()
  assert.equal(panes.length, 2, 'A new FX symbol can open an empty MFDI pane')
  assert.match(container.querySelector('.macro-note').textContent, /No numerical events selected/)
  assert.equal(requests.filter(url => url.startsWith('/storage-api/calendar')).length, beforeEmptyMacroQueries, 'An empty MFDI selection does not poll calendar history')
  await click(container.querySelector('[aria-label="Hide MFDI"]')); await flush()
  assert.equal(panes.length, 1)
  reset()
  await click(container.querySelector('[aria-label="Show RSI"]')); await flush(); drawChartFrame()
  assert.equal(panes.length, 2); assert.equal(indicatorSeries.size, 3)
  assert.equal(counters.rsiCandle, 800, 'Enabling RSI seeds exactly the loaded candle count')
  assert.equal(counters.setData ?? 0, 0, 'Enabling RSI does not replace price candles')
  assert.equal(counters.chartCreated ?? 0, 0, 'Enabling RSI keeps the existing chart')
  assert.deepEqual(logicalRange, beforeRsiRange)
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.rsi.v1')).enabled, true)
  await click(container.querySelector('[aria-label="RSI settings"]'))
  assert.ok(container.querySelector('[role="dialog"][aria-modal="true"]'))
  await click([...container.querySelectorAll('.rsi-settings-dialog button')].find(button => button.textContent === 'Cancel'))
  const maSettingsButton = container.querySelector('[aria-label="MA settings"]')
  await click(maSettingsButton)
  const maDialog = container.querySelector('[role="dialog"].ma-settings-dialog')
  assert.equal(maDialog.getAttribute('aria-modal'), null)
  assert.equal(maDialog.querySelector('input[type="number"]').value, '20')
  assert.equal(maDialog.querySelectorAll('select')[1].selectedOptions[0].textContent, 'Chart timeframe')
  assert.equal(maDialog.querySelectorAll('select')[2].value, '1', 'MA settings saved before thickness use 1 px')
  await click(maDialog.querySelector('[aria-label="Add MA line"]'))
  const [mode, length, fixedFrame, color, thickness, remove] = maDialog.querySelector('fieldset:nth-child(2)').querySelectorAll('select, input, button')
  assert.deepEqual([...fixedFrame.options].map(option => option.value), ['', 'M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'])
  assert.equal(color.type, 'color')
  assert.equal(thickness.parentElement.firstChild.textContent, 'Thickness')
  assert.deepEqual([...thickness.options].map(option => option.textContent), ['1 px', '2 px', '3 px', '4 px'])
  assert.equal(thickness.value, '1')
  assert.equal(remove.textContent, '×')
  await React.act(async () => {
    mode.value = 'exponential'
    mode.dispatchEvent(new dom.Event('change', { bubbles: true }))
    props(length).onChange({ currentTarget: { value: '50' } })
    props(color).onChange({ currentTarget: { value: '#9050a0' } })
    thickness.value = '3'
    thickness.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  const { readMaPreferences } = await server.ssrLoadModule('./src/market-data/indicators/ma/ma-preferences.ts')
  const maPreferences = readMaPreferences()
  assert.deepEqual(maPreferences, { enabled: true, lines: [
    { id: 0, mode: 'simple', length: 20, color: '#4079e2', lineWidth: 1 },
    { id: 1, mode: 'exponential', length: 50, color: '#9050a0', lineWidth: 3 },
  ] })
  await React.act(async () => props(length).onChange({ currentTarget: { value: '' } }))
  assert.deepEqual(readMaPreferences(), maPreferences, 'An empty length keeps the last valid live setting')
  assert.equal(maDialog.querySelector('button[type="submit"]'), null)
  const maTitleBar = maDialog.querySelector('header')
  maDialog.getBoundingClientRect = () => new dom.DOMRect(50, 60, 450, 180)
  maTitleBar.setPointerCapture = () => {}
  await pointer(maTitleBar, 'pointerdown', 70, 90)
  await pointer(maTitleBar, 'pointermove', 150, 165)
  await pointer(maTitleBar, 'pointerup', 150, 165)
  assert.deepEqual([maDialog.style.left, maDialog.style.top], ['130px', '135px'])
  await click(maDialog.querySelector('[aria-label="Close MA settings"]'))
  assert.equal(document.activeElement, maSettingsButton)
  await click(maSettingsButton)
  const reopenedMa = container.querySelector('.ma-settings-dialog')
  assert.deepEqual([reopenedMa.style.left, reopenedMa.style.top], ['130px', '135px'])
  await click(reopenedMa.querySelector('[aria-label="Close MA settings"]'))
  await click(container.querySelector('[aria-label="Hide MA"]'))
  assert.deepEqual(readMaPreferences(), { ...maPreferences, enabled: false }, 'Hiding MA keeps both line settings')
  reset(); await tick('poll', 2500); await reply('watch')
  assertQuiet('RSI enabled, unchanged watch poll')
  reset(); await tick('poll', 2000); await reply('ohlc')
  assert.equal(counters.rsiCandle ?? 0, 0, 'Unchanged OHLC poll performs no RSI calculation')
  const closeBefore = bars.at(-1).close
  bars[bars.length - 1] = { ...bars.at(-1), close: closeBefore + .001 }
  reset(); await tick('poll', 2000); await reply('ohlc')
  assert.equal(counters.rsiCandle, 1, 'Assembled live quote replays one RSI candle')
  assert.equal(counters.rsiUpdate, 2, 'Assembled live quote updates RSI and smoothing once each')
  assert.equal(counters.rsiSetData ?? 0, 0, 'A live tick does not replace indicator history')
  bars[bars.length - 1] = { ...bars.at(-1), close: closeBefore }
  await tick('poll', 2000); await reply('ohlc')
  reset()
  await click(container.querySelector('[aria-label="Show Volume"]')); await flush(); drawChartFrame()
  assert.equal(panes.length, 3)
  assert.equal(counters.volumeCandle, 800, 'Enabling Volume processes the loaded history once')
  assert.equal(counters.chartCreated ?? 0, 0); assert.equal(counters.setData ?? 0, 0)
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.volume.v1')).enabled, true)
  const layerWindow = { ...logicalRange }
  const layerControl = label => container.querySelector(`[aria-label="Show ${label}"]`)
  reset(); await click(layerControl('volume bars')); await flush()
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.volume.v1')).barsVisible, false)
  assert.equal(counters.volumeCandle ?? 0, 0, 'Hiding bars does not recalculate baseline history')
  assert.equal(counters.setData ?? 0, 0, 'Hiding a Volume layer never replaces price candles')
  await click(layerControl('relative line')); await flush()
  assert.equal(container.querySelectorAll('.volume-controls button').length, 4, 'All visibility controls remain reachable with every layer hidden')
  const axisControl = () => container.querySelector('[aria-label="Right axis target"]')
  assert.equal(axisControl().disabled, false, 'The Raw-mode axis selector stays clickable with hidden layers')
  await click(axisControl()); await flush()
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.volume.v1')).relativeLineVisible, true, 'Choosing the Relative axis reveals its hidden line')
  assert.equal(axisControl().textContent, 'Axis: Relative')
  await click(axisControl()); await flush()
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.volume.v1')).barsVisible, true, 'Choosing Volume reveals bars if no tick layer was visible')
  assert.equal(axisControl().textContent, 'Axis: Volume')
  await click(layerControl('volume bars')); await click(layerControl('relative line')); await flush()
  await click(layerControl('average line')); await flush()
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.volume.v1')).averageVisible, true)
  await click(layerControl('average line')); await click(layerControl('volume bars')); await click(layerControl('relative line')); await flush()
  assert.deepEqual(logicalRange, layerWindow, 'Layer switches preserve the chart viewport')
  reset(); await tick('poll', 2000); await reply('ohlc')
  assert.equal(counters.volumeCandle ?? 0, 0, 'Unchanged replies do no Volume calculation')
  bars[bars.length - 1] = { ...bars.at(-1), tick_volume: 150 }
  reset(); await tick('poll', 2000); await reply('ohlc')
  assert.equal(counters.volumeCandle, 1, 'A volume-only feed update calculates one row')
  assert.equal(counters.volumeUpdate, 3, 'Histogram, optional average and exact Relative line each update once')
  assert.equal(counters.volumeSetData ?? 0, 0, 'A volume tick never replaces indicator history')
  assert.match(container.querySelector('.volume-readout').textContent, /Ticks 150/)
  const activeSessions = () => [...container.querySelectorAll('.volume-session-name[data-active="true"]')].map(node => node.textContent)
  assert.deepEqual([...container.querySelectorAll('.volume-session-name')].map(node => node.textContent), ['Sydney','Tokyo','London','New York'])
  assert.deepEqual(activeSessions(), ['London', 'New York'])
  const fireVolumeHover = async event => {
    await React.act(async () => { for (const fn of hoverListeners) fn(event) }); await flush()
  }
  const sessionBars = [...plotted]
  reset()
  const tokyoUtc = Date.UTC(2026, 9, 8, 1)
  await fireVolumeHover({ point: { x: 200, y: 200 }, time: tokyoUtc / 1000 + 10800 })
  assert.deepEqual(activeSessions(), ['Sydney', 'Tokyo'])
  const volumeSessionTimer = [...intervals.values()].filter(timer => timer.ms === 30000).at(-1)
  await React.act(async () => volumeSessionTimer.fn())
  assert.deepEqual(activeSessions(), ['Sydney', 'Tokyo'], 'A historical hover stays put while the current session clock ticks')
  assert.equal(counters.volumeCandle ?? 0, 0); assert.equal(counters.volumeSetData ?? 0, 0); assert.equal(counters.volumeUpdate ?? 0, 0)
  await fireVolumeHover({})
  assert.deepEqual(activeSessions(), ['London', 'New York'], 'Leaving hover returns to actual current time')
  const originalSessionNow = now
  now = Date.UTC(2026, 9, 10, 12)
  reset(); await React.act(async () => volumeSessionTimer.fn())
  assert.deepEqual(activeSessions(), [], 'All four session labels stay visible but inactive over the weekend')
  assert.match(container.querySelector('.volume-readout-note').textContent, /No current candle loaded/, 'A historical final candle is never presented as current activity')
  assert.equal(counters.workspace ?? 0, 0); assert.equal(counters.volumeCandle ?? 0, 0); assert.equal(counters.volumeSetData ?? 0, 0)
  now = originalSessionNow
  await React.act(async () => volumeSessionTimer.fn())
  assert.deepEqual(plotted, sessionBars, 'Hover and idle session updates never change price candles')
  await click(container.querySelector('[aria-label="Volume settings"]'))
  assert.doesNotMatch(container.querySelector('[role="dialog"]').textContent, /Comparison clock/)
  assert.match(container.querySelector('[role="dialog"]').textContent, /Sessions are automatic/)
  await React.act(async () => {
    const mode = container.querySelector('.rsi-settings-dialog select')
    mode.value = 'relative'; mode.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  const volumeStyleTab = () => [...container.querySelectorAll('[role="tab"]')].find(tab => tab.textContent === 'Style')
  await click(volumeStyleTab())
  const volumeCheckbox = text => [...container.querySelectorAll('.rsi-settings-dialog label')].find(label => label.textContent.trim() === text).querySelector('input')
  const changeCheckbox = async (text, checked) => React.act(async () => {
    const input = volumeCheckbox(text)
    input[Object.getOwnPropertyNames(input).find(key => key.startsWith('__reactProps$'))].onChange({ target: { checked } })
  })
  await changeCheckbox('Show volume bars', false)
  await changeCheckbox('Show Relative activity line', false)
  await click([...container.querySelectorAll('.rsi-settings-dialog button')].find(button => button.textContent === 'OK')); await flush()
  assert.equal(container.querySelector('[aria-label="Show volume bars"]').getAttribute('aria-pressed'), 'false')
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.volume.v1')).barsVisible, false)
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.volume.v1')).relativeLineVisible, false)
  await click(container.querySelector('[aria-label="Volume settings"]'))
  await click(volumeStyleTab())
  assert.equal(volumeCheckbox('Show volume bars').checked, false)
  await changeCheckbox('Show volume bars', true)
  await changeCheckbox('Show Relative activity line', true)
  await click([...container.querySelectorAll('.rsi-settings-dialog button')].find(button => button.textContent === 'Cancel')); await flush()
  assert.equal(container.querySelector('[aria-label="Show volume bars"]').getAttribute('aria-pressed'), 'false', 'Cancel leaves the saved layer visibility intact')
  await click(container.querySelector('[aria-label="Hide Volume"]')); await flush()
  assert.equal(panes.length, 2); assert.equal(indicatorSeries.size, 3, 'Volume removal preserves the RSI series')
  assert.equal(container.querySelector('.volume-legend'), null)
  await click(container.querySelector('[aria-label="Volume settings"]'))
  await React.act(async () => {
    const mode = container.querySelector('.rsi-settings-dialog select')
    mode.value = 'tick-delta'; mode.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  await click([...container.querySelectorAll('.rsi-settings-dialog button')].find(button => button.textContent === 'OK'))
  await click(container.querySelector('[aria-label="Show Volume"]')); await flush()
  const candleVolume = () => container.querySelector('[aria-label="Candle volume"]')
  assert.match(candleVolume().textContent, /Upticks62Downticks38Unchanged7Tick Delta\+24/)
  assert.ok(candleVolume().closest('.market-chart-canvas'), 'Tick Delta controls belong to the chart')
  assert.equal(panes.length, 3, 'Tick Delta adds a native pane below price alongside RSI')
  const tickPane = panes.find(pane => [...(pane.fixtureSeries ?? [])].some(line => line.options().pointMarkersVisible))
  const [upTicks, downTicks, upLine, downLine, deltaLine, totalLine, deltaDots, totalDots] = tickPane.fixtureSeries
  const tickSeries = [upTicks, downTicks]
  const lineSeries = [upLine, downLine, deltaLine]
  const tickVisibility = () => [...tickPane.fixtureSeries].map(series => series.options().visible)
  const requestedHistory = () => requests.filter(url => url.startsWith('/api/v1/candle-tick-history?'))
    .flatMap(url => new URL(url, 'http://localhost').searchParams.getAll('start').map(Number))
  assert.ok(requestedHistory().includes(plotted.at(-5).time), 'Visible candle history loads without a click')
  assert.equal(candleVolume().querySelector('[aria-label="Select candle"]'), null)
  assert.deepEqual(tickSeries.map(line => line.data().at(-1).value), [62, -38])
  const selectedCandle = plotted.at(-40)
  await React.act(async () => {
    for (const fn of hoverListeners) fn({ paneIndex: 0, time: selectedCandle.time, point: { x: 200, y: 100 } })
  })
  await flush()
  assert.ok(requestedHistory().includes(selectedCandle.time), 'Hovering an uncached candle loads its exact tick counts')
  assert.match(candleVolume().textContent, /Upticks11Downticks7Unchanged3Tick Delta\+4/)
  assert.deepEqual(tickSeries.map(line => line.data().find(bar => bar.time === selectedCandle.time)?.value), [11, -7])
  const zoomedCandle = plotted.at(-60)
  await React.act(async () => scale.setVisibleLogicalRange({ from: plotted.length - 65, to: plotted.length - 55 }))
  await flush()
  assert.ok(requestedHistory().includes(zoomedCandle.time), 'Panning loads older visible candles automatically')
  await React.act(async () => scale.setVisibleLogicalRange(layerWindow))
  await flush()
  const requestsBeforeLine = requests.length
  await click([...candleVolume().querySelectorAll('button')].find(button => button.textContent === 'Delta Line')); await flush()
  assert.equal(panes.length, 3, 'Switching visualizations keeps the same native pane')
  assert.deepEqual(tickVisibility(), [false, false, true, true, true, false, true, false])
  assert.deepEqual(lineSeries.map(line => line.data().at(-1).value), [62, 38, 24])
  assert.equal(deltaLine.priceLines[0].price, 0)
  assert.equal(deltaLine.data().find(bar => bar.time === plotted.at(-4).time).value, -5)
  assert.equal(deltaLine.data().find(bar => bar.time === plotted.at(-3).time).value, 0)
  assert.equal(deltaDots.data().find(bar => bar.time === plotted.at(-4).time).color, '#ffeb3b')
  assert.equal(deltaDots.data().find(bar => bar.time === plotted.at(-3).time).color, undefined, 'Zero delta uses the line colour')
  assert.match(candleVolume().querySelector('dl').textContent, /Upticks11Downticks7Tick Delta\+4/)
  const lineControls = () => candleVolume().querySelector('[aria-label="Tick Delta axis and visibility"]')
  const axisButton = name => lineControls().querySelector(`[aria-label="Resize ${name} axis"]`)
  const visibilityCheckbox = name => lineControls().querySelector(`[aria-label="Show ${name} line"]`)
  assert.equal(axisButton('delta').getAttribute('aria-pressed'), 'true')
  await click(visibilityCheckbox('total ticks')); await flush()
  assert.deepEqual(tickVisibility(), [false, false, true, true, true, true, true, false])
  assert.equal(totalLine.data().at(-1).value, 109, 'The live total includes flat and unclassified ticks')
  assert.match(candleVolume().querySelector('dl').textContent, /Total Ticks21/, 'The historical readout includes flat ticks')
  await click(axisButton('total ticks')); await flush()
  assert.equal(totalLine.options().priceScaleId, 'right')
  await click(visibilityCheckbox('total ticks')); await flush()
  await click(axisButton('downticks')); await flush()
  assert.equal(axisButton('downticks').getAttribute('aria-pressed'), 'true')
  assert.equal(downLine.options().priceScaleId, 'right')
  assert.deepEqual(tickVisibility(), [false, false, true, true, true, false, true, false], 'Selecting an axis preserves line visibility')
  await click(visibilityCheckbox('delta')); await flush()
  assert.deepEqual(tickVisibility(), [false, false, true, true, false, false, false, false])
  assert.equal(axisButton('delta').disabled, true)
  await click(visibilityCheckbox('upticks')); await flush()
  assert.deepEqual(tickVisibility(), [false, false, false, true, false, false, false, false])
  assert.equal(candleVolume().querySelector('dl').textContent, 'Downticks7')
  await click(visibilityCheckbox('downticks')); await flush()
  assert.deepEqual(tickVisibility(), [false, false, false, false, false, false, false, false])
  assert.equal(candleVolume().querySelector('dl'), null)
  await click(visibilityCheckbox('delta')); await flush()
  assert.deepEqual(tickVisibility(), [false, false, false, false, true, false, true, false])
  assert.equal(axisButton('delta').getAttribute('aria-pressed'), 'true', 'A visible line owns the axis when the preferred line is hidden')
  assert.equal(requests.length, requestsBeforeLine, 'Switching views and lines reuses already loaded tick history')
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.volume.v1')).tickDeltaView, 'line')
  assert.deepEqual(JSON.parse(localStorage.getItem('fyodor.indicators.volume.v1')).tickDeltaLines, { up: false, down: false, total: false, delta: true })
  assert.equal(JSON.parse(localStorage.getItem('fyodor.indicators.volume.v1')).tickDeltaAxis, 'down')
  const tickCandle = bars.at(-1)
  assert.equal(deltaDots.data().at(-1).color, undefined)
  bars[bars.length - 1] = { ...tickCandle, close: tickCandle.open - 0.01 }
  reset(); await tick('poll', 2000); await reply('ohlc'); await flush()
  assert.equal(deltaDots.data().at(-1).color, '#ffeb3b', 'The live dot follows candle direction even before tick counts refresh')
  assert.equal(counters.volumeSetData, 1, 'A candle direction change updates the dots without replacing the count lines')
  bars[bars.length - 1] = { ...tickCandle, close: tickCandle.open }
  await tick('poll', 2000); await reply('ohlc'); await flush()
  assert.equal(deltaDots.data().at(-1).color, undefined, 'A doji uses the line colour')
  bars[bars.length - 1] = tickCandle
  await tick('poll', 2000); await reply('ohlc'); await flush()
  await click(visibilityCheckbox('total ticks'))
  await click(container.querySelector('[aria-label="Volume settings"]'))
  await click(volumeStyleTab())
  await changeCheckbox('Show Delta dots', false)
  await changeCheckbox('Show Total Ticks dots', true)
  await click([...container.querySelectorAll('.rsi-settings-dialog button')].find(button => button.textContent === 'OK')); await flush()
  assert.deepEqual(tickVisibility(), [false, false, false, false, true, true, false, true], 'The Style switches change dot visibility independently of the lines')
  assert.equal(totalDots.data().at(-1).value, 109)
  await click(visibilityCheckbox('total ticks')); await flush()
  await click([...candleVolume().querySelectorAll('button')].find(button => button.textContent === 'Uptick / Downtick Bars')); await flush()
  assert.deepEqual(tickVisibility(), [true, true, false, false, false, false, false, false])
  assert.equal(lineControls(), null)
  await click([...candleVolume().querySelectorAll('button')].find(button => button.textContent === 'Currency Activity')); await flush()
  assert.ok(requests.includes(`/api/v1/currency-activity?timeframe=H1&start=${selectedCandle.time}`))
  assert.match(candleVolume().textContent, /GBPJPY125Unavailable/)
  await click(container.querySelector('[aria-label="Hide Volume"]')); await flush()
  assert.equal(candleVolume(), null)
  assert.equal(panes.length, 2, 'Closing Tick Delta preserves the price and RSI panes')
  const beforeNumbers = new Set(primitives), beforeNumbersRange = { ...range }, beforeNumbersLogical = { ...logicalRange }
  const setNumbers = async (values) => {
    await click(container.querySelector('[aria-label="Volume settings"]'))
    await click(volumeStyleTab())
    const fieldset = [...container.querySelectorAll('.rsi-settings-dialog fieldset')].find(node => node.querySelector('legend').textContent === 'Candle delta numbers')
    for (const [index, value] of values) await React.act(async () => {
      const select = fieldset.querySelectorAll('select')[index]
      select.value = value
      select.dispatchEvent(new dom.Event('change', { bubbles: true }))
    })
    await click([...container.querySelectorAll('.rsi-settings-dialog button')].find(button => button.textContent === 'OK')); await flush()
  }
  await React.act(async () => {
    scale.setVisibleRange({ from: plotted.at(-8).time, to: plotted.at(-1).time })
    scale.setVisibleLogicalRange({ from: plotted.length - 8, to: plotted.length - 1 })
  })
  const requestsBeforeNumbers = requests.length
  await setNumbers([[0, 'above'], [1, 'hover']])
  assert.equal(candleVolume(), null)
  assert.equal(panes.length, 2, 'Enabling candle numbers by themselves adds no pane')
  const numbersPrimitive = [...primitives].find(primitive => !beforeNumbers.has(primitive))
  const drawNumbers = () => {
    const labels = []
    numbersPrimitive.paneViews()[0].renderer().draw({ useMediaCoordinateSpace: draw => draw({ mediaSize: { width: 900, height: 420 }, context: {
      save() {}, restore() {}, measureText: label => ({ width: label.length * 7 }), fillText: label => labels.push(label),
    } }) })
    return labels
  }
  assert.deepEqual(drawNumbers(), [])
  assert.equal(requests.slice(requestsBeforeNumbers).filter(url => /candle-tick/.test(url)).length, 0, 'Hover-only labels do no reads until hovering a candle')
  await React.act(async () => {
    for (const notify of hoverListeners) notify({ paneIndex: 0, time: plotted.at(-4).time, point: { x: 320, y: 100 } })
  })
  await flush()
  assert.deepEqual(drawNumbers(), ['-5'], 'Only the hovered candle shows its exact delta when the pane is hidden')
  await React.act(async () => { for (const notify of hoverListeners) notify({}) })
  assert.deepEqual(drawNumbers(), [])
  await setNumbers([[1, 'always']])
  assert.ok(drawNumbers().length > 1, 'Always shows multiple candle numbers with the pointer away and no Volume pane')
  await setNumbers([[0, 'off']])
  assert.ok(!primitives.has(numbersPrimitive), 'Turning off candle numbers removes the price overlay')
  await React.act(async () => {
    scale.setVisibleRange(beforeNumbersRange)
    scale.setVisibleLogicalRange(beforeNumbersLogical)
  })
  const dockButtons = () => [...container.querySelectorAll('[aria-label="App features"] button')]
    .map(node => node.textContent.trim().replace(/\s+\d+$/, ''))
  const defaultDockButtons = ['Technical', 'Profile', 'Alert', 'Wildcards', 'Ledger', 'Heatmap', 'Inspector',
    'Trade Entry', 'Activity', 'Paper Trade', 'MS Backtest', '⚙ Settings']
  assert.deepEqual(dockButtons(), defaultDockButtons)
  await click(button('Settings'))
  const dockSettings = () => container.querySelector('.chart-settings-content > :last-child')
  const dockEye = (action, label) => dockSettings().querySelector(`button[aria-label="${action} ${label} dock button"]`)
  const chartSettingsGear = () => container.querySelector('.chart-tab-strip button[aria-label="Chart settings"]')
  const changeDockPosition = async (label, position) => {
    const select = dockSettings().querySelector(`select[aria-label="Position of ${label}"]`)
    await React.act(async () => {
      select.value = String(position)
      select.dispatchEvent(new dom.Event('change', { bubbles: true }))
    })
  }
  const expandDockSettings = () => click(dockSettings().querySelector('summary'))
  assert.equal(dockSettings().querySelector('summary').textContent, 'Bottom dock buttons')
  await expandDockSettings()
  assert.equal(dockSettings().open, true)
  assert.equal(dockSettings().querySelectorAll('li button svg').length, defaultDockButtons.length)
  await changeDockPosition('Settings', 1)
  assert.equal(dockButtons()[0], '⚙ Settings', 'Settings itself can be moved')
  await click(button('Settings'))
  assert.ok(!container.querySelector('[role="dialog"][aria-label="Chart settings"]'))
  await click(button('Settings'))
  await expandDockSettings()
  await click(dockEye('Hide', 'Settings'))
  assert.ok(!dockButtons().includes('⚙ Settings'))
  await click(chartSettingsGear())
  assert.ok(!container.querySelector('[role="dialog"][aria-label="Chart settings"]'))
  await click(chartSettingsGear())
  await expandDockSettings()
  await click(button('Reset dock buttons'))
  assert.ok(!chartSettingsGear())
  assert.deepEqual(dockButtons(), defaultDockButtons)
  await changeDockPosition('Paper Trade', 9)
  await changeDockPosition('Activity', 11)
  const customDockButtons = [...defaultDockButtons.slice(0, 8), 'Paper Trade', 'MS Backtest', 'Activity', '⚙ Settings']
  assert.deepEqual(dockButtons(), customDockButtons, 'Dock positions update immediately')
  assert.ok(button('Activity').querySelector('.activity-count'))
  const sessionSetting = title => [...container.querySelectorAll('.chart-settings-popover label')]
    .find(label => label.querySelector('strong')?.textContent === title)?.querySelector('input')
  const changeSessionSetting = (title, checked) => React.act(async () => props(sessionSetting(title)).onChange({ target: { checked } }))
  await changeSessionSetting('Session cursor', true)
  const focusCandle = plotted.at(-2)
  await React.act(async () => {
    for (const notify of hoverListeners) notify({ point: { x: 80, y: 100 }, time: focusCandle.time, seriesData: new Map([[series, focusCandle]]) })
  })
  assert.ok(container.querySelector('.session-timeline-cursor'), 'The hovered candle drives the dashed session marker')
  assert.ok(container.querySelector('.session-timeline-now'), 'Hover preserves the real-time session line')
  const sessionCursorX = () => container.querySelector('.session-timeline-cursor')?.getAttribute('x1')
  const candleCursorX = sessionCursorX()
  ledgerPickTime = plotted.at(-1).time + 3600
  await React.act(async () => {
    for (const notify of hoverListeners) notify({ paneIndex: 0, point: { x: 240, y: 100 }, seriesData: new Map() })
  })
  assert.ok(sessionCursorX() && sessionCursorX() !== candleCursorX, 'The cursor follows future space even when only the time scale has a timestamp')
  ledgerPickTime = null
  await React.act(async () => { for (const notify of hoverListeners) notify({}) })
  assert.equal(sessionCursorX(), undefined, 'Leaving the chart clears the cursor')
  await changeSessionSetting('Session cursor', false)
  assert.equal(container.querySelector('.session-timeline-cursor'), null)
  const beforeBreaks = primitives.size
  await changeSessionSetting('Session breaks', true)
  assert.equal(primitives.size, beforeBreaks + 1, 'Session breaks use a chart primitive independent of the normal grid')
  const sessionChoices = () => [...container.querySelectorAll('[aria-label="Sessions to show"] label')]
  const checkedSessions = () => sessionChoices().filter(label => label.querySelector('input').checked).map(label => label.textContent)
  assert.deepEqual(checkedSessions(), ['Sydney', 'Tokyo', 'London', 'New York'])
  for (const label of sessionChoices().slice(0, 3)) await click(label.querySelector('input'))
  assert.deepEqual(checkedSessions(), ['New York'])
  const { readChartAppearance } = await server.ssrLoadModule('./src/market-data/chart-settings/chart-appearance-preference.ts')
  assert.deepEqual(readChartAppearance().sessionBreakSessions, ['New York'])
  const sessionColor = session => container.querySelector(`[aria-label="${session} session break color"]`)
  assert.deepEqual(['Sydney', 'Tokyo', 'London', 'New York'].map(session => sessionColor(session).value),
    ['#0284c7', '#9333ea', '#b45309', '#059669'])
  await React.act(async () => props(sessionColor('New York')).onChange({ currentTarget: { value: '#aabbcc' } }))
  assert.equal(sessionColor('New York').value, '#aabbcc')
  assert.deepEqual(readChartAppearance().sessionBreakColors, { 'New York': '#aabbcc' })
  assert.equal(primitives.size, beforeBreaks + 1, 'Changing the session selection updates the same chart overlay')
  await changeSessionSetting('Session breaks', false)
  assert.equal(primitives.size, beforeBreaks)
  await changeSessionSetting('Session breaks', true)
  assert.deepEqual(checkedSessions(), ['New York'], 'The master toggle preserves the selection')
  await changeSessionSetting('Session breaks', false)
  assert.equal(primitives.size, beforeBreaks)
  await click(button('Settings'))
  await flush()
  reset()
  const ledgerRequests = requests.length
  await click(button('Ledger'))
  assert.ok(container.querySelector('[aria-label="Open EUR developments"]'))
  assert.ok(container.querySelector('[aria-label="Resize Ledger dock"]'))
  assert.equal(requests.slice(ledgerRequests).some(url => url.startsWith('/storage-api/currency-ledger')), true, 'Every major pair can load Ledger data')
  assertQuiet('Opening EUR/USD Ledger')
  await click(button('Ledger'))
  reset()
  await click(button('Wildcards'))
  assert.ok(container.querySelector('[aria-label="Wildcards"]'))
  assert.ok([...container.querySelectorAll('.wildcards-dock header button')].some(n=>n.textContent==='Add wildcard'))
  assert.equal(container.querySelectorAll('[data-news-story]').length,0)
  assertQuiet('Opening manual Wildcards')
  await click(button('Wildcards'))
  await click(button('Alert'))
  assert.ok(container.querySelector('[aria-label="Alert"]'))
  assert.equal(container.querySelector('[aria-label="Event view"]'), null)
  assert.equal(container.querySelector('.event-timeline-row'), null)
  const beforeAlertScrollRequests = requests.length
  reset()
  await React.act(async () => { for (let i = 0; i < 200; i++) container.querySelector('.alert-date-scroll').dispatchEvent(new dom.Event('scroll')) })
  await flush()
  for (const key of ['highlightSort', 'highlightCard', 'alarmButton', 'eventsDock', 'alertScroll'])
    assert.equal(counters[key] ?? 0, 0, `Scrolling Alert performs zero ${key} work`)
  assert.equal(requests.length, beforeAlertScrollRequests, 'Native Alert scrolling makes no data requests')
  assertQuiet('Scrolling Alert', true)
  reset()
  now += 1000
  await React.act(async () => { for (const timer of intervals.values()) if (timer.ms === 1000) timer.fn() })
  assertQuiet('Events countdown', true)
  for (const key of ['highlightSort', 'highlightCard', 'alarmButton', 'eventsDock'])
    assert.equal(counters[key] ?? 0, 0, `A real countdown tick leaves ${key} unchanged`)
  reset()
  await React.act(async () => { for (let i = 0; i < 200; i++) for (const notify of rangeListeners) notify(logicalRange) })
  await flush()
  assertQuiet('Panning with Alert open', true)
  for (const key of ['highlightSort', 'highlightCard', 'alarmButton', 'eventsDock'])
    assert.equal(counters[key] ?? 0, 0, `Panning leaves ${key} unchanged`)
  now -= 1000 // Keep the later drawing-coordinate fixtures anchored to their original clock.
  assert.ok(container.querySelector('.alert-event-group'), 'Alert retains the date table')
  assert.ok(container.querySelector('.alert-event-table'))
  await click(button('Alert'))
  // One header button cycles the calendar layers without changing Inspector filters.
  const iconKey = 'fyodor.chart-event-icons-visible.v1'
  const inspectorChoices = localStorage.getItem('fyodor.inspector.shared.v1')
  const refocusButton = container.querySelector('[aria-label="Refocus chart"]')
  assert.equal(refocusButton.textContent.trim(), '⛶')
  assert.equal(container.querySelector('.timeframe-selector').nextElementSibling, refocusButton)
  const syncTimeButton = container.querySelector('[aria-label="Refocus Multi-Pane"]')
  const scrollTickButton = container.querySelector('.chart-scroll-tick-button')
  const headerSettingsButton = container.querySelector('[aria-label="Customize header buttons"]')
  assert.equal(refocusButton.nextElementSibling, syncTimeButton)
  assert.equal(syncTimeButton.nextElementSibling, scrollTickButton.parentElement)
  assert.equal(scrollTickButton.nextElementSibling, headerSettingsButton)
  assert.equal(scrollTickButton.getAttribute('aria-label'), 'Scroll chart to end of tick · Off')
  assert.equal(syncTimeButton.disabled, true, 'A single chart has no peer to synchronize')
  const headerSettings = () => document.querySelector('.chart-header-settings')
  const headerActionOrder = () => [...container.querySelector('.chart-header-actions').children]
    .filter(node => node.getAttribute('role') !== 'separator')
    .map(node => (node.querySelector('button') ?? node).getAttribute('aria-label'))
  const eventIconCheckbox = () => [...headerSettings().querySelectorAll('label')]
    .find(label => label.textContent === 'Event icons').querySelector('input')
  const headerSettingsAction = name => [...headerSettings().querySelectorAll('footer button')]
    .find(node => node.textContent === name)
  const defaultHeaderOrder = headerActionOrder()
  const originalIconMode = localStorage.getItem(iconKey)
  await click(headerSettingsButton)
  assert.equal(headerSettingsButton.getAttribute('aria-expanded'), 'true')
  assert.ok([...headerSettings().querySelectorAll('label')].some(label => label.textContent === 'MA' && label.querySelector('input').checked))
  await click(eventIconCheckbox())
  assert.deepEqual(headerActionOrder(), defaultHeaderOrder, 'Header edits stay in the popover until applied')
  await React.act(async () => window.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape' })))
  assert.equal(headerSettings(), null)
  assert.equal(document.activeElement, headerSettingsButton)
  await click(headerSettingsButton)
  assert.equal(eventIconCheckbox().checked, true)
  await click(eventIconCheckbox())
  const headerHandle = name => headerSettings().querySelector(`[aria-label="Reorder ${name}"]`)
  const headerDraftOrder = () => [...headerSettings().querySelectorAll('.chart-header-settings-list label')].map(label => label.textContent)
  const reactionBandHandle = headerHandle('Reaction Band (RB)')
  const dropRow = headerHandle('Parallel Channel Trend Line (PCTL)').closest('li')
  assert.equal(reactionBandHandle.getAttribute('draggable'), 'true')
  const dragData = new dom.DataTransfer()
  let dragPreview
  dragData.setDragImage = row => { dragPreview = row }
  const dragHeader = (node, type) => React.act(async () => {
    const bounds = dropRow.getBoundingClientRect()
    const event = new dom.DragEvent(type, { bubbles: true, cancelable: true })
    Object.defineProperties(event, { dataTransfer: { value: dragData }, clientY: { value: bounds.bottom + 1 } })
    node.dispatchEvent(event)
  })
  await dragHeader(reactionBandHandle, 'dragstart')
  assert.equal(dragPreview, reactionBandHandle.closest('li'))
  await dragHeader(dropRow, 'dragover')
  assert.equal(dropRow.dataset.dropPosition, 'after')
  await dragHeader(dropRow, 'drop')
  assert.equal(dropRow.dataset.dropPosition, undefined)
  assert.deepEqual(headerDraftOrder().slice(0, 3), ['MSV2', 'Parallel Channel Trend Line (PCTL)', 'Reaction Band (RB)'])
  assert.deepEqual(headerActionOrder(), defaultHeaderOrder, 'Dragging only reorders the draft until Apply')
  await React.act(async () => reactionBandHandle.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })))
  assert.equal(document.activeElement, reactionBandHandle)
  await click(headerSettingsAction('Apply'))
  assert.equal(container.querySelector('.chart-event-toggle'), null)
  assert.deepEqual(headerActionOrder().slice(0, 2), defaultHeaderOrder.slice(0, 2).reverse())
  assert.equal(localStorage.getItem(iconKey), originalIconMode, 'Hiding the action preserves the event icon mode')
  const savedHeader = JSON.parse(localStorage.getItem('fyodor.chart-header-buttons.v1'))
  assert.deepEqual(savedHeader.slice(0, 2).map(button => button.id), ['msv2', 'reactionBand'])
  assert.equal(savedHeader.find(button => button.id === 'eventIcons').visible, false)
  const { readChartHeaderLayout } = await server.ssrLoadModule('./src/terminal-shell/chart-header-preferences.ts')
  assert.deepEqual(readChartHeaderLayout(), savedHeader, 'A fresh header reads the saved visibility and order')
  await click(headerSettingsButton)
  assert.equal(eventIconCheckbox().checked, false)
  await click(headerSettingsAction('Reset'))
  await click(headerSettingsAction('Apply'))
  assert.deepEqual(headerActionOrder(), defaultHeaderOrder)
  const visibleWindow = { ...logicalRange }, beforeIconToggle = counters.setData ?? 0
  const assertEventIconMode = (mode, label, wildcards, inspector) => {
    assert.equal(container.querySelector('.chart-event-toggle').getAttribute('aria-label'), `Event icons: ${label}`)
    assert.equal(localStorage.getItem(iconKey), mode)
    assert.equal(Boolean(container.querySelector('.wildcard-chart-layer')), wildcards)
    assert.equal(Boolean(container.querySelector('.inspector-chart-markers')), inspector)
  }
  const cycleEventIcons = async () => { await click(container.querySelector('.chart-event-toggle')); await flush() }
  const reverseEventIcons = async () => {
    const event = new dom.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })
    await React.act(async () => container.querySelector('.chart-event-toggle').dispatchEvent(event))
    assert.ok(event.defaultPrevented, 'Right-clicking Event icons suppresses the context menu')
    await flush()
  }
  assertEventIconMode('wildcards', 'Wildcards only', true, false)
  await cycleEventIcons()
  assertEventIconMode('inspector', 'Inspector only', false, true)
  await cycleEventIcons()
  assertEventIconMode('all', 'All', true, true)
  await cycleEventIcons()
  assertEventIconMode('special', 'Special filter', false, true)
  await cycleEventIcons()
  assertEventIconMode('off', 'Off', false, false)
  await reverseEventIcons()
  assertEventIconMode('special', 'Special filter', false, true)
  await reverseEventIcons()
  assertEventIconMode('all', 'All', true, true)
  await cycleEventIcons()
  await cycleEventIcons()
  assertEventIconMode('off', 'Off', false, false)
  assert.deepEqual(logicalRange, visibleWindow)
  assert.equal(counters.setData ?? 0, beforeIconToggle, 'Visibility changes do not rewrite candle data')
  await click([...container.querySelectorAll('[aria-label="Chart timeframe"] button')].find(node => node.textContent === 'M30'))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  await flush()
  await click([...container.querySelectorAll('[aria-label="Chart timeframe"] button')].find(node => node.textContent === 'H1'))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  assertEventIconMode('off', 'Off', false, false)
  await cycleEventIcons()
  assertEventIconMode('wildcards', 'Wildcards only', true, false)
  await cycleEventIcons()
  assertEventIconMode('inspector', 'Inspector only', false, true)
  await cycleEventIcons()
  assertEventIconMode('all', 'All', true, true)
  assert.equal(localStorage.getItem('fyodor.inspector.shared.v1'), inspectorChoices)
  // A nearby-release chooser dismisses on blank chart clicks before selecting.
  await click(container.querySelector('[aria-label="2 nearby Inspector releases"]'))
  assert.equal(container.querySelectorAll('.inspector-marker-popup button').length, 3)
  await React.act(async () => { for (const handler of clickListeners) handler({ point: { x: 100, y: 100 } }) })
  assert.equal(container.querySelector('.inspector-marker-popup'), null)
  await click(container.querySelector('[aria-label="2 nearby Inspector releases"]'))
  await click(container.querySelector('.inspector-marker-popup .inspector-currency-USD').parentElement)
  await flush()
  assert.ok(container.querySelector('.inspector-panel'), 'Calendar symbols open Inspector first')
  assert.equal(container.querySelector('.inspector-pin'), null)
  await click(button('View in Alert')); await flush()
  assert.ok(container.querySelector('[aria-label="Alert"] [data-alert-focused="true"]'), 'View in Alert focuses the exact selected release')
  await click(button('Inspector'))
  const usdCount = events.filter(event => event.currency === 'USD' && event.actual !== null).length
  assert.equal(container.querySelectorAll('.inspector-panel tr[data-series-id]').length, usdCount)
  assert.equal(container.querySelector('[aria-label="Inspector view"]'), null, 'Legacy R1 preferences still open raw tables')
  assert.equal(container.querySelector('.inspector-histogram-btn'), null)
  assert.ok(container.querySelector('.inspector-panel').textContent.includes('Forecast'))
  // Save/Cancel retains the selection and shows the preview immediately.
  const savedBefore = localStorage.getItem('fyodor.inspector.eurusd.v1')
  const sharedBefore = localStorage.getItem('fyodor.inspector.shared.v1')
  await click(container.querySelector('[data-inspector-filter-trigger]'))
  assert.equal(document.querySelector('.inspector-symbol-toggle'), null, 'Visibility lives in the universal header button')
  const change = async (element, value) => React.act(async () => {
    assert.ok(element)
    const native = props(element)
    if (native) native.onChange({ target: { value }, currentTarget: { value } })
    else { element.value = value; element.dispatchEvent(new dom.Event('change', { bubbles: true })) }
  })
  await change(document.querySelector('[aria-label="Group Inspector symbols"]'), 'day')
  assert.ok(container.querySelector('.inspector-day-symbol'))
  await click([...document.querySelectorAll('dialog button')].find(node => node.textContent === 'Cancel'))
  assert.equal(localStorage.getItem('fyodor.inspector.eurusd.v1'), savedBefore)
  assert.equal(localStorage.getItem('fyodor.inspector.shared.v1'), sharedBefore)
  await click(container.querySelector('[data-inspector-filter-trigger]'))
  await change(document.querySelector('[aria-label="Group Inspector symbols"]'), 'day')
  await click([...document.querySelectorAll('dialog button')].find(node => node.textContent === 'Save'))
  await flush()
  const saved = JSON.parse(localStorage.getItem('fyodor.inspector.shared.v1')).pairs.EURUSD
  assert.equal(saved.symbolGrouping, 'day'); assert.equal(saved.detailView, undefined); assert.equal(saved.showHistograms, undefined)
  const dailyIcon = container.querySelector('.inspector-day-symbol.inspector-currency-USD')
  await click(dailyIcon)
  await flush()
  assert.ok(container.querySelector('.inspector-panel'), 'A daily symbol also opens Inspector first')
  await click(button('View in Alert')); await flush()
  assert.ok(container.querySelector('[aria-label="Alert"] [data-alert-focused="true"]'), 'View in Alert focuses a daily selection’s original publication')
  await click(button('Inspector'))
  assert.equal(container.querySelectorAll('.inspector-day-table tr[data-series-id]').length, Number(dailyIcon.textContent))
  assert.ok([...container.querySelectorAll('.inspector-day-table tr[data-series-id]')].every(row => row.querySelector('.inspector-day-time').textContent))
  // Current date range and anchor/QoL: twelve months before today, 90 after.
  await click(container.querySelector('[aria-label="Inspector date range"]'))
  assert.equal(document.querySelector('[aria-label="Days after anchor date"]').value, '90')
  const before = Number(document.querySelector('[aria-label="Days before anchor date"]').value)
  assert.ok(before === 365 || before === 366)
  await React.act(async () => window.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape' })))
  await React.act(async () => { for (const handler of clickListeners) handler({ point: { x: 100, y: 100 } }) })
  assert.equal(container.querySelector('.inspector-panel'), null, 'Blank chart deselects the icon and collapses Inspector')
  await click(dailyIcon)
  assert.ok(container.querySelector('.inspector-panel'))
  // Settings retains existing options, with no Workspace backup child.
  const watermark = container.querySelector('.chart-watermark')
  let watermarkWidth = 1350, watermarkHeight = 690
  Object.defineProperties(watermark, { clientWidth: { get: () => watermarkWidth }, clientHeight: { get: () => watermarkHeight } })
  Object.defineProperties(watermark.querySelector('.chart-watermark-text'), { offsetWidth: { value: 140 }, offsetHeight: { value: 40 } })
  const labelSlider = axis => container.querySelector(`[aria-label="Symbol label from ${axis}"]`)
  await click(button('Settings'))
  assert.ok(container.querySelector('[aria-label="Chart settings"]'))
  assert.equal(container.querySelector('.workspace-transfer'), null)
  assert.ok(!container.querySelector('[aria-label="Chart settings"]').textContent.includes('Workspace backup'))
  const candleCount = label => container.querySelector(`[aria-label="${label}"]`)
  const setCandleCount = (label, count) => React.act(async () => {
    const input = candleCount(label)
    props(input).onChange({ currentTarget: { value: String(count) } })
    props(input).onBlur({ currentTarget: { valueAsNumber: count } })
  })
  assert.deepEqual([candleCount('Initial candles').value, candleCount('Older candles per load').value], ['800', '5000'])
  const beforeCandlePreference = [...plotted]
  await setCandleCount('Initial candles', 1200)
  await setCandleCount('Older candles per load', 1000)
  await setCandleCount('Older candles per load', 5001)
  assert.equal(candleCount('Older candles per load').value, '1000', 'An invalid page size keeps the previously saved count')
  assert.deepEqual(readChartAppearance().candleHistory, { initialCandles: 1200, olderCandlesPerLoad: 1000 })
  assert.deepEqual(plotted, beforeCandlePreference, 'Editing candle counts keeps the plotted history')
  await setCandleCount('Initial candles', 800)
  await setCandleCount('Older candles per load', 5000)
  await click(container.querySelector('[aria-label="Use dark theme"]'))
  assert.equal(candlePriceLineColor, '#39517e')
  assert.equal(priceLineSwatch('Close line').disabled, false)
  await setPriceLineColor('Close line', '#9851c3')
  assert.equal(candlePriceLineColor, '#9851c3')
  await click(container.querySelector('[aria-label="Use light theme"]'))
  assert.equal(candlePriceLineColor, '#9851c3')
  const grid = container.querySelector('.toggle-setting input')
  await React.act(async () => props(grid).onChange({ target: { checked: false } }))
  assert.equal(JSON.parse(localStorage.getItem('fyodor.chart-appearance.v1')).showGrid, false)
  const logoSetting = () => container.querySelector('.theme-section input[type="checkbox"]')
  const readmeCredit = () => container.querySelector('.chart-attribution-readme')
  assert.equal(logoSetting().checked, true, 'Existing settings show the chart logo by default')
  await React.act(async () => props(logoSetting()).onChange({ target: { checked: false } }))
  assert.equal(JSON.parse(localStorage.getItem('fyodor.chart-appearance.v1')).showTradingViewLogo, false)
  assert.equal(readmeCredit().querySelector('a').getAttribute('href'), 'https://www.tradingview.com/')
  assert.match(readmeCredit().textContent, /TradingView Lightweight Charts™/)
  const labelPosition = () => {
    const { style } = container.querySelector('.chart-workspace')
    return [style.getPropertyValue('--chart-watermark-left'), style.getPropertyValue('--chart-watermark-top')]
  }
  assert.deepEqual(labelPosition(), ['24px', '60px'])
  const chartOptionsBeforeLabel = counters.chartOptions ?? 0
  assert.deepEqual([labelSlider('left').max, labelSlider('top').max], ['1210', '650'], 'Sliders account for pane and label sizes')
  await React.act(async () => props(labelSlider('left')).onChange({ target: { valueAsNumber: 840 } }))
  await React.act(async () => props(labelSlider('top')).onChange({ target: { valueAsNumber: 310 } }))
  assert.deepEqual(labelPosition(), ['840px', '310px'], 'The label can move past the old fixed limits')
  assert.deepEqual(JSON.parse(localStorage.getItem('fyodor.chart-symbol-label.v1')), { x: 840, y: 310 })
  assert.equal(counters.chartOptions ?? 0, chartOptionsBeforeLabel, 'Moving symbol labels does not reconfigure the charts')
  await closeChartSettings()
  watermarkWidth = 320; watermarkHeight = 220
  await click(button('Settings'))
  assert.deepEqual([labelSlider('left').value, labelSlider('top').value], ['180', '180'], 'A smaller pane reports the visible offsets')
  assert.deepEqual(labelPosition(), ['840px', '310px'], 'Smaller panes retain the shared offsets for when more space is available')
  await closeChartSettings()
  // Polling/activity/viewport work never creates workers or resubmits unchanged data.
  reset()
  await React.act(async () => append('Application', 'Manual activity regression'))
  assert.equal(counters.workspace ?? 0, 0, 'Logging does not invalidate the workspace')
  assert.equal(counters.chartRender ?? 0, 0)
  reset(); await tick('poll', 2500); await reply('watch'); assertQuiet('Identical Market Watch quotes')
  const beforeFavouriteRequests = requests.length
  reset()
  await click(container.querySelector('[aria-label="Add TEST1 to favourites"]'))
  assert.equal(counters.quoteRows, 1, 'Starring a symbol renders only that row in the assembled terminal')
  assert.equal(counters.workspace ?? 0, 0); assert.equal(counters.chartRender ?? 0, 0)
  assert.equal(container.querySelector('.market-watch-row.selected strong').textContent, 'EURUSD', 'Starring does not change the active chart')
  const marketCategory = async value => React.act(async () => {
    const select = container.querySelector('select[aria-label="Symbol category filter"]')
    select.value = value
    select.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  await marketCategory('favourites')
  assert.deepEqual([...container.querySelectorAll('.market-watch-row strong')].map(node => node.textContent), ['EURUSD', 'TEST1'])
  await click(container.querySelector('[aria-label="Remove TEST1 from favourites"]'))
  await marketCategory('all')
  assert.equal(requests.length, beforeFavouriteRequests, 'Favourite controls add no chart or polling requests')
  reset(); await tick('poll', 2000); await reply('ohlc'); assertQuiet('Identical candles')
  reset()
  await React.act(async () => { for (let i = 0; i < 200; i++) for (const notify of rangeListeners) notify() })
  await flush()
  assert.equal(counters.dailyGrouping ?? 0, 0); assert.equal(counters.futureSetData ?? 0, 0)
  const stableWindow = { ...logicalRange }
  await click(button('Alert'))
  assert.equal(container.querySelectorAll('[aria-label="Alert currency"] button').length, 9)
  assert.ok(container.querySelectorAll('.alert-event-table .alert-event-group').length > 0, 'The selected day has calendar and external event groups')
  await click([...container.querySelectorAll('.market-watch-row')].find(row => row.textContent.includes('TEST1')))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  assert.deepEqual(logicalRange, stableWindow, 'Pair selection preserves date zoom/pan')
  assert.equal(container.querySelectorAll('[aria-label="Alert currency"] button').length, 9)
  reset()
  now += 1000
  await React.act(async () => { for (const timer of intervals.values()) if (timer.ms === 1000) timer.fn() })
  assertQuiet('Alert countdown', true)
  now -= 1000
  // Genuine price and calendar corrections continue to reach the UI.
  bars = bars.map((bar, i) => i === bars.length - 1 ? { ...bar, close: 1.17 } : bar)
  reset(); await tick('poll', 2000); await reply('ohlc')
  assert.equal(counters.update, 1); assert.equal(counters.futureSetData ?? 0, 0)
  assert.equal(plotted.at(-1).close, 1.17)
  await click(button('Activity'))
  assert.ok(container.querySelector('[aria-label="Activity log"]'))
  reset(); await tick('pollHealth', 2000)
  assertQuiet('Bridge probe starts with Activity open', true)
  assert.equal(counters.workspaceContent ?? 0, 0, 'Starting a probe leaves the workspace content idle')
  await reply('health')
  assertQuiet('Bridge reply with the same terminal connections and new diagnostics', true)
  assert.equal(counters.workspaceContent ?? 0, 0, 'An equivalent terminal list leaves the workspace content idle')
  await tick('pollHealth', 2000)
  now += 3400
  await React.act(async () => { for (const timer of intervals.values()) if (timer.ms === 250) timer.fn() })
  const bridgeCardStatus = () => container.querySelector('.heartbeat-card strong').textContent
  assert.equal(bridgeCardStatus(), 'Checking')
  const panWindow = { from: logicalRange.from - 4, to: logicalRange.to - 4 }
  await React.act(async () => {
    container.querySelector('.market-chart-canvas').dispatchEvent(new dom.Event('wheel', { bubbles: true }))
    scale.setVisibleLogicalRange(panWindow)
  })
  await flush()
  reset()
  await reply('health')
  assert.equal(bridgeCardStatus(), 'Running')
  assertQuiet('A slow health reply during chart navigation', true)
  assert.equal(counters.workspaceContent ?? 0, 0, 'A slow probe cannot correct the workspace clock')
  assert.deepEqual(logicalRange, panWindow)
  now -= 3400
  await click([...container.querySelectorAll('.market-watch-row')].find(row => row.textContent.includes('EURUSD')))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  await flush()
  await click(container.querySelector('.inspector-day-symbol.inspector-currency-USD'))
  const id = events.find(event => event.currency === 'USD' && event.actual !== null).value_id
  events = events.map(event => event.value_id === id ? { ...event, actual: .8, revision: 2 } : event)
  calendarRevision++
  const poll = [...timers].find(([, timer]) => timer.fn.name === 'poll' && timer.ms === 10000)
  timers.delete(poll[0]); await React.act(async () => poll[1].fn())
  assert.match(container.querySelector('.inspector-day-table').textContent, /0.8%/)
  assert.match(container.querySelector('.inspector-day-table').textContent, /Revision 2/)
  const drawing = () => container.querySelector('.drawing-object')
  const drawingSvg = () => container.querySelector('.chart-drawing-overlay')
  const canvasForDrawing = container.querySelector('.market-chart-canvas')
  canvasForDrawing.getBoundingClientRect = () => ({ top: 200, left: 0, right: 900 })
  drawingSvg().getBoundingClientRect = () => ({ top: 200, left: 0 })
  async function pointer(element, type, x, y, shiftKey = false) {
    await React.act(async () => element.dispatchEvent(new dom.PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: y, shiftKey })))
  }
  await pointer(drawing(), 'pointerdown', 400, 310)
  assert.ok(drawing().classList.contains('selected'), 'The terminal selects a saved channel')
  await pointer(drawing(), 'pointerdown', 400, 310)
  await pointer(drawingSvg(), 'pointermove', 440, 315)
  await pointer(drawingSvg(), 'pointerup', 440, 315)
  assert.equal(captures.size, 0)
  const dragged = JSON.parse(localStorage.getItem('fyodor.chart-drawings.v1'))[0]
  assert.equal(dragged.points[0].time, now / 1000 - 5 * 3600 + 1800, 'Fractional body movement is persisted through terminal callbacks')
  assert.ok(Math.abs(dragged.points[0].price - 1.15) < 1e-9)
  assert.equal([...panListeners.values()].reduce((sum, listeners) => sum + listeners.size, 0), 0, 'Dragging drawings does not start chart panning')
  await pointer(canvasForDrawing, 'pointerdown', 100, 300)
  assert.ok(!drawing().classList.contains('selected'), 'Clicking blank chart space deselects drawings through the host capture handler')
  pointerPrices.length = 0
  const priorY = Number(drawing().querySelector('line').getAttribute('y1'))
  const postsBeforeDrawingPan = workerInputs.length
  await pointer(window, 'pointermove', 100, 315)
  assert.deepEqual(pointerPrices, [100, 115], 'Vertical pan converts client coordinates to chart-local coordinates')
  await React.act(async () => drawChartFrame())
  assert.ok(Math.abs(Number(drawing().querySelector('line').getAttribute('y1')) - priorY - 15) < 1e-9,
    'A vertical pan without a horizontal event updates the drawing in the same chart frame')
  await pointer(window, 'pointerup', 100, 315)
  assert.equal(workerInputs.length, postsBeforeDrawingPan, 'Drawing navigation never starts calculation workers')
  assert.deepEqual(JSON.parse(localStorage.getItem('fyodor.chart-drawings.v1'))[0], dragged, 'Chart pan preserves saved drawing anchors')
  const rectangleIcon = container.querySelector('[aria-label="Rectangle"] svg rect')
  assert.ok(rectangleIcon, 'The assembled drawing toolbar uses a real SVG rectangle icon')
  const postsBeforeText = workerInputs.length
  await click(container.querySelector('[aria-label="Text"]'))
  const sameOverlay = drawingSvg()
  await pointer(sameOverlay, 'pointerdown', 520, 315)
  assert.equal(drawingSvg(), sameOverlay, 'Exiting drawing mode does not remount the overlay and discard its editor state')
  let textInput = container.querySelector('[aria-label="Drawing text"]')
  assert.ok(textInput, 'Creating text in the real terminal opens an editable input after exiting drawing mode')
  await React.act(async () => props(textInput).onChange({ target: { value: 'Terminal annotation' } }))
  await React.act(async () => textInput.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  let savedText = JSON.parse(localStorage.getItem('fyodor.chart-drawings.v1')).find(item => item.tool === 'text')
  assert.equal(savedText.text, 'Terminal annotation', 'Text commits through the assembled terminal callback and persists')
  const textDrawing = () => [...container.querySelectorAll('.drawing-object')].find(node => node.getAttribute('data-drawing-id') === savedText.id)
  await React.act(async () => textDrawing().dispatchEvent(new dom.MouseEvent('dblclick', { bubbles: true })))
  textInput = container.querySelector('[aria-label="Drawing text"]')
  assert.ok(textInput, 'Saved text can be reopened in the terminal')
  await React.act(async () => props(textInput).onChange({ target: { value: 'Edited annotation' } }))
  await React.act(async () => textInput.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  savedText = JSON.parse(localStorage.getItem('fyodor.chart-drawings.v1')).find(item => item.tool === 'text')
  assert.equal(savedText.text, 'Edited annotation')
  assert.equal(workerInputs.length, postsBeforeText, 'Text creation and editing never launch calculation jobs')
  for (const [label, tool] of [['Trend line', 'trend-line'], ['Price note', 'price-note']]) {
    await click(container.querySelector(`[aria-label="${label}"]`))
    await pointer(drawingSvg(), 'pointerdown', 320, 310, true)
    await pointer(drawingSvg(), 'pointermove', 480, 350, true)
    await pointer(drawingSvg(), 'pointerup', 480, 350, true)
    const saved = JSON.parse(localStorage.getItem('fyodor.chart-drawings.v1')).find(item => item.tool === tool)
    assert.equal(saved.points[0].price, saved.points[1].price, `${label}: the assembled terminal saves Shift-constrained prices`)
  }
  const drawingSettingsKey = 'fyodor.drawing-toolbar-settings.v1'
  const drawingSettings = () => document.querySelector('.drawing-toolbar-settings')
  const settingsTrigger = () => container.querySelector('button[aria-label="Drawing toolbar settings"]')
  const drawingSettingsButton = name => [...drawingSettings().querySelectorAll('button')].find(node => node.textContent === name)
  const drawingGrip = name => drawingSettings().querySelector(`[aria-label="Reorder ${name}"]`)
  const drawingOrder = () => [...container.querySelectorAll('.floating-drawing-toolbar > button')].map(node => node.getAttribute('aria-label'))
  const updateAppearance = (label, value) => React.act(async () => {
    const field = [...drawingSettings().querySelectorAll('label')].find(node => node.firstChild.textContent === label)
    const input = field.querySelector('input')
    props(input).onChange({ currentTarget: { value, valueAsNumber: Number(value) } })
  })
  const initialDrawingOrder = drawingOrder()
  assert.equal(settingsTrigger().previousElementSibling.getAttribute('aria-label'), 'Move drawing toolbar')
  await click(container.querySelector('[aria-label="Rectangle"]'))
  await pointer(drawingSvg(), 'pointerdown', 320, 310)
  await pointer(drawingSvg(), 'pointermove', 480, 350)
  await pointer(drawingSvg(), 'pointerup', 480, 350)
  const rectangleDrawing = () => container.querySelector('rect.drawing-rectangle')
  const drawingStyle = name => rectangleDrawing().closest('.chart-workspace').style.getPropertyValue(`--drawing-${name}`)
  const drawingsBeforeSettings = localStorage.getItem('fyodor.chart-drawings.v1')
  await click(settingsTrigger())
  assert.equal(drawingSettings().open, true)
  assert.equal(document.activeElement.textContent, 'Rectangle')
  let shortcutReachedChart = false
  const captureShortcut = () => { shortcutReachedChart = true }
  window.addEventListener('keydown', captureShortcut)
  try {
    await React.act(async () => document.activeElement.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Delete', bubbles: true })))
    assert.equal(shortcutReachedChart, false, 'Keyboard events in the modal stay out of the chart shortcuts')
  } finally { window.removeEventListener('keydown', captureShortcut) }
  await updateAppearance('Fill color', '#c026d3')
  assert.equal(drawingStyle('rectangle-fill'), '#c026d3', 'Draft styles reach the workspace containing saved shapes')
  const pressGrip = (name, key) => React.act(async () => drawingGrip(name).dispatchEvent(new dom.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })))
  await pressGrip('Rectangle', 'ArrowUp')
  assert.equal(document.activeElement, drawingGrip('Rectangle'))
  assert.ok(drawingOrder().indexOf('Rectangle') < drawingOrder().indexOf('Trend line'), 'Keyboard moves preview the toolbar order')
  assert.equal(localStorage.getItem(drawingSettingsKey), null, 'Preview stays out of storage')
  await React.act(async () => document.activeElement.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
  assert.equal(drawingSettings(), null)
  assert.equal(document.activeElement, settingsTrigger())
  assert.equal(drawingStyle('rectangle-fill'), '')
  assert.deepEqual(drawingOrder(), initialDrawingOrder)

  await click(settingsTrigger())
  const draggedTool = drawingGrip('Rectangle')
  const dropToolRow = drawingGrip('Trend line').closest('li')
  const toolDragData = new dom.DataTransfer()
  let toolDragImage
  toolDragData.setDragImage = row => { toolDragImage = row }
  const dragTool = (node, type) => React.act(async () => {
    const event = new dom.DragEvent(type, { bubbles: true, cancelable: true })
    Object.defineProperties(event, { dataTransfer: { value: toolDragData }, clientY: { value: dropToolRow.getBoundingClientRect().top - 1 } })
    node.dispatchEvent(event)
  })
  await dragTool(draggedTool, 'dragstart')
  assert.equal(toolDragImage, draggedTool.closest('li'))
  await dragTool(dropToolRow, 'dragover')
  assert.equal(dropToolRow.dataset.dropPosition, 'before')
  await dragTool(dropToolRow, 'drop')
  assert.equal(dropToolRow.dataset.dropPosition, undefined)
  await updateAppearance('Fill color', '#217a65')
  await updateAppearance('Fill opacity', 43)
  await updateAppearance('Border color', '#0b2e4a')
  await updateAppearance('Border width', 4)
  await click(drawingSettingsButton('Trend line'))
  await updateAppearance('Line color', '#7532ab')
  await updateAppearance('Line width', 3)
  await click(drawingSettings().querySelector('input[type="checkbox"]'))
  await updateAppearance('Outer stroke color', '#392e2c')
  await updateAppearance('Outer stroke thickness', 2)
  assert.ok(container.querySelector('.drawing-trend-line .drawing-trend-outline'))
  assert.equal(drawingStyle('trend-outline-display'), 'inline')
  await click(drawingSettingsButton('Zone Alert'))
  await updateAppearance('Dashed border color', '#aa4e10')
  await updateAppearance('Selected border color', '#38a582')
  await updateAppearance('Paused border color', '#654693')
  await updateAppearance('Border width', 2.5)
  await updateAppearance('Fill color', '#c98222')
  await updateAppearance('Fill opacity', 18)
  await updateAppearance('Extension opacity', 6)
  assert.equal(drawingStyle('zone-selected-border'), '#38a582', 'Zone colors preview through the drawing overlay variables')
  assert.equal(drawingStyle('zone-extension-opacity'), '0.06')
  await click(drawingSettingsButton('Apply'))
  assert.equal(drawingSettings(), null)
  assert.equal(drawingStyle('rectangle-fill'), '#217a65')
  assert.equal(drawingStyle('rectangle-opacity'), '0.43')
  assert.equal(drawingStyle('rectangle-width'), '4px')
  assert.equal(drawingStyle('trend-width'), '3px')
  assert.equal(drawingStyle('trend-outline-width'), '2px')
  const savedDrawingSettings = JSON.parse(localStorage.getItem(drawingSettingsKey))
  assert.deepEqual(savedDrawingSettings.order.slice(0, 2), ['rectangle', 'trend-line'])
  assert.deepEqual(savedDrawingSettings.rectangle, { fillColor: '#217a65', fillOpacity: 43, borderColor: '#0b2e4a', borderWidth: 4 })
  assert.deepEqual(savedDrawingSettings.trendLine, { color: '#7532ab', width: 3, outline: true, outlineColor: '#392e2c', outlineWidth: 2 })
  assert.deepEqual(savedDrawingSettings.zoneAlert, { borderColor: '#aa4e10', selectedBorderColor: '#38a582', pausedBorderColor: '#654693',
    borderWidth: 2.5, fillColor: '#c98222', fillOpacity: 18, extensionOpacity: 6 })
  const { readDrawingToolbarPreferences } = await server.ssrLoadModule('./src/market-data/chart-drawings/drawing-toolbar-preferences.ts')
  assert.deepEqual(readDrawingToolbarPreferences(), savedDrawingSettings)
  const beforeZoneOrder = savedDrawingSettings.order.filter(tool => tool !== 'zone-price-alert').reverse()
  localStorage.setItem(drawingSettingsKey, JSON.stringify({ ...savedDrawingSettings, order: beforeZoneOrder, zoneAlert: undefined }))
  assert.deepEqual(readDrawingToolbarPreferences().order, [...beforeZoneOrder, 'zone-price-alert'], 'A saved tool order gains Zone Alert without reordering other tools')
  assert.equal(readDrawingToolbarPreferences().zoneAlert.selectedBorderColor, '#0891b2', 'Older settings gain the default highlight color')
  assert.equal(localStorage.getItem('fyodor.chart-drawings.v1'), drawingsBeforeSettings, 'Appearance changes preserve drawing records')
  localStorage.setItem(drawingSettingsKey, JSON.stringify({ order: ['rectangle', 'retired-tool', 'rectangle'], rectangle: { fillOpacity: 200 } }))
  const restoredDrawingSettings = readDrawingToolbarPreferences()
  assert.deepEqual(restoredDrawingSettings.order, savedDrawingSettings.order, 'Loading restores missing tools and discards duplicate and retired entries')
  assert.equal(restoredDrawingSettings.rectangle.fillOpacity, 9, 'An invalid saved style falls back to the default')
  localStorage.setItem(drawingSettingsKey, JSON.stringify(savedDrawingSettings))
  await click(settingsTrigger())
  assert.ok(drawingGrip('Zone Alert'), 'Zone Alert can be reordered in the toolbar settings')
  assert.equal(drawingSettings().querySelector('.drawing-settings-tool').textContent, 'Rectangle', 'Reopening preserves the saved order')
  await click(drawingSettingsButton('Reset to default'))
  assert.equal(drawingStyle('rectangle-fill'), '')
  assert.equal(drawingStyle('trend-outline-display'), 'inline', 'Reset only affects the selected tool')
  await click(drawingSettingsButton('Cancel'))
  assert.equal(drawingStyle('rectangle-fill'), '#217a65', 'Cancel discards a style reset')
  await React.act(async () => rectangleDrawing().dispatchEvent(new dom.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })))
  assert.ok(container.querySelector('.drawing-note-background'), 'Price notes display a filled price tag in the assembled chart')
  await click(container.querySelector('[aria-label="Date and price range"]'))
  await pointer(drawingSvg(), 'pointerdown', 320, 310)
  await pointer(drawingSvg(), 'pointermove', 480, 320)
  assert.equal(container.querySelector('.drawing-draft .drawing-range-duration .drawing-range-label').textContent, '0d 2h 0m')
  await pointer(drawingSvg(), 'pointerup', 480, 320)
  assert.equal(container.querySelector('.drawing-range-pips .drawing-range-label').textContent, '1000.0 pips · +10.53%', 'The assembled range displays pips and percentage from its first anchor')
  // Opening data panels leaves chart state intact.
  const recentWindow={...logicalRange},recentDrawings=localStorage.getItem('fyodor.chart-drawings.v1')
  reset();await click(container.querySelector('[aria-label="Show events"]'));await flush()
  assert.ok(container.querySelector('.recent-events-panel'))
  assert.deepEqual(logicalRange,recentWindow);assert.equal(counters.setData??0,0)
  await click(container.querySelector('[aria-label="Hide events"]'));await flush()
  reset();await click(container.querySelector('[aria-label="Show Detail"]'));await flush()
  assertChartContainment()
  assert.deepEqual([...container.querySelectorAll('.ledger-categories thead th')].map(n=>n.textContent),['Category','EUR','USD'])
  assert.equal(container.querySelectorAll('.ledger-categories tbody > tr').length,4)
  assert.equal(container.querySelectorAll('.currency-detail-panel button').length,3)
  assert.deepEqual(logicalRange,recentWindow);assert.equal(counters.setData??0,0)
  await click(container.querySelector('[aria-label="Close Detail"]'));await flush()
  assertChartContainment()
  assert.equal(localStorage.getItem('fyodor.chart-drawings.v1'),recentDrawings)
  // Trade Entry uses the real shell and chart callbacks.
  const beforeLiveTradePriceScale = { range: { ...priceRange }, shift: priceShift }
  const tradeLiveBar = plotted.at(-1)
  const tradeEntryIndex = plotted.length - 5
  const tradeEntryTime = plotted[tradeEntryIndex].time
  const firstStepTime = plotted[tradeEntryIndex + 1].time
  const nextStepTime = plotted[tradeEntryIndex + 2].time
  const openTradeFixture = { symbol: 'EURUSD', side: 'buy', ticket: '846', identifier: '825', time: tradeEntryTime + 45,
    entry: 1.15, current: 1.16, sl: 1.13, tp: 0, volume: 0.01, digits: 5, price_step: 0.00001,
    tick_profit: 1, tick_loss: 1, profit: 1, comment: '', milestone_stop: 1.159,
    milestone_steps: [{ time: firstStepTime + 45, price: 1.15 }, { time: nextStepTime + 45, price: 1.159 }],
    strategy: {
      independentSl: true, slPaused: false, chartTimeframe: 'H1', settings: {
        stop: { unit: 'pips', amount: 0 }, closeBeforeRollover: false,
        trail: { milestones: { enabled: true, levels: [{ trigger: 2000, lock: 0 }, { trigger: 4000, lock: 90 }] } },
      },
    },
  }
  mt5Positions = [openTradeFixture]
  const workingLimit = { symbol: 'EURUSD', side: 'buy', ticket: '847', time: tradeEntryTime + 75, entry: .95,
    current: 1.16, sl: .9, tp: 1.2, volume: .01, digits: 5, comment: '' }
  const olderPlacementCandle = { ...bars[0], time: bars[0].time - 3600 }
  mt5Limits = [workingLimit, { ...workingLimit, ticket: '848', symbol: 'TEST1', side: 'sell', entry: 1.24,
    time: olderPlacementCandle.time + 45 },
    { ...workingLimit, ticket: '849', time: tradeLiveBar.time + 7200 }]
  await click(button('Paper Trade'))
  await React.act(async () => props(container.querySelector('[aria-label="Replay playhead"]')).onChange({ target: { valueAsNumber: tradeEntryIndex } }))
  assert.equal(plotted.at(-1).time, tradeEntryTime)
  const tradeMarker = ticket => container.querySelector(`.live-trade-entry[aria-label$="#${ticket}"]`)
  const liveMarker = () => tradeMarker('846')
  const clickLiveEntry = () => React.act(async () => {
    liveMarker().querySelector('.live-trade-arrow').dispatchEvent(new dom.MouseEvent('click', { bubbles: true }))
  })
  await click(button('Trade Entry'))
  await flush()
  assert.ok(container.querySelector('section[aria-label="Trade Entry"]'))
  assert.equal(plotted.at(-1).time, tradeLiveBar.time, 'Opening Trade Entry exits replay')
  const beforeEntryArrow = { ...priceRange }
  await clickLiveEntry()
  const entryStrategy = document.querySelector('[role="dialog"][aria-label="Strategy · EURUSD · Long #846"]')
  assert.ok(entryStrategy, 'The chart arrow opens Trade Entry’s row Strategy')
  assert.deepEqual(priceRange, beforeEntryArrow, 'The Trade Entry arrow preserves chart zoom')
  assert.equal(entryStrategy.querySelectorAll('.trade-entry-protection').length, 2)
  assert.equal([...tradeLines].find(line => line.options.title.startsWith('Maximum Loss (SL):'))?.options.lineWidth, 2)
  const milestoneLayer = container.querySelector('.trade-milestone-ladder')
  const milestoneBands = [...milestoneLayer.querySelectorAll('rect')]
  const entryX = Math.max(0, scale.timeToCoordinate(tradeEntryTime))
  assert.equal(milestoneBands.length, 2)
  for (const band of milestoneBands) {
    assert.equal(Number(band.getAttribute('x')), entryX)
    assert.equal(Number(band.getAttribute('width')) + entryX, 900)
  }
  assert.equal(Number(milestoneBands[0].getAttribute('y')), series.priceToCoordinate(openTradeFixture.entry))
  assert.deepEqual([...milestoneLayer.querySelectorAll('text:not(.trade-milestone-stop-label)')].map(label => label.textContent), ['+4000 pips'])
  assert.equal(milestoneLayer.querySelector('.trade-milestone-steps').getAttribute('d'),
    `M ${scale.timeToCoordinate(firstStepTime)} ${series.priceToCoordinate(1.15)} H ${scale.timeToCoordinate(nextStepTime)} V ${series.priceToCoordinate(1.159)} H 900`)
  const milestoneHandle = (row, kind) => container.querySelector(`[aria-label="Drag Milestone ${row} ${kind} price"]`)
  const milestoneInput = (row, kind) => entryStrategy.querySelector(`[aria-label="Milestone ${row} ${kind}"]`)
  const editMilestone = (row, kind, value) => React.act(async () => props(milestoneInput(row, kind)).onChange({ target: { value } }))
  const chooseMilestone = row => click(entryStrategy.querySelector(`[aria-label="Show milestone ${row} on chart"]`))
  assert.ok(Math.abs(Number(milestoneHandle(1, 'trigger').getAttribute('aria-valuenow')) - 1.35) < 1e-10)
  assert.equal(Number(milestoneHandle(1, 'stop').getAttribute('aria-valuenow')), 1.15)
  assert.match(container.querySelector('.trade-milestone-draft[data-field="trigger"]').textContent, /\+2000 pips/)
  await chooseMilestone(2)
  assert.equal(milestoneHandle(1, 'trigger'), null)
  await editMilestone(1, 'profit trigger', '1')
  assert.ok(container.querySelector('.trade-milestone-edge'), 'A subpixel trigger band has a visible boundary')
  await editMilestone(1, 'profit trigger', '2000')
  await React.act(async () => milestoneHandle(2, 'trigger').dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
  assert.equal(Number(milestoneInput(2, 'profit trigger').value), 4000.1)
  assert.equal(milestoneInput(2, 'stop amount').value, '90')
  await chooseMilestone(1)
  const stopGrip = milestoneHandle(1, 'stop')
  const tradeOverlay = stopGrip.ownerSVGElement
  const stopY = Number(stopGrip.getAttribute('y1'))
  const dragStop = async () => {
    await pointer(stopGrip, 'pointerdown', 200, stopY)
    await pointer(tradeOverlay, 'pointermove', 200, stopY + 1)
    await flush()
  }
  await dragStop()
  assert.match(container.querySelector('.trade-milestone-draft[data-field="lock"]').textContent, /\+100 pips/)
  assert.equal(milestoneInput(1, 'stop amount').value, '0')
  await React.act(async () => window.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape', cancelable: true })))
  assert.equal(Number(milestoneHandle(1, 'stop').getAttribute('aria-valuenow')), 1.15, 'Escape restores the draft guide')
  await dragStop()
  await pointer(tradeOverlay, 'pointerup', 200, stopY + 1)
  assert.equal(Number(milestoneInput(1, 'stop amount').value), 100)
  assert.equal(milestoneInput(1, 'profit trigger').value, '2000')
  assert.equal(milestoneLayer.querySelector('.trade-milestone-steps').getAttribute('d'),
    `M ${scale.timeToCoordinate(firstStepTime)} ${series.priceToCoordinate(1.15)} H ${scale.timeToCoordinate(nextStepTime)} V ${series.priceToCoordinate(1.159)} H 900`,
    'Draft edits leave the live armed-stop history visible')
  await click([...entryStrategy.querySelectorAll('button')].find(node => node.textContent === 'Cancel'))
  assert.equal(container.querySelector('.trade-milestone-ladder'), null)
  await React.act(async () => scale.setVisibleLogicalRange({ from: tradeEntryIndex - 1, to: tradeEntryIndex + 2 }))
  const showEntry = container.querySelector('[aria-label="Show entry for EURUSD #846"]')
  assert.equal(showEntry.nextElementSibling.textContent, 'Close position')
  await click(showEntry)
  await flush()
  assert.equal((logicalRange.from + logicalRange.to) / 2, tradeEntryIndex, 'Show entry centers its candle')
  assert.ok(logicalRange.to - logicalRange.from >= 12, 'Show entry restores the default candle density after a tight zoom')
  mt5Closed = [{ ticket: '825', symbol: 'EURUSD', side: 'buy', time: tradeEntryTime + 45,
    close_time: nextStepTime + 5, entry: 1.15, exit: 1.13, digits: 5, profit: -2, volume: .01, exit_deal: '932',
    exit_reason: 'MA crossover (H1)' }]
  mt5Closed.push({ ...mt5Closed[0], symbol: 'TEST1', ticket: '826', side: 'sell', exit_deal: '933', entry: 1.24 })
  await click(button('Close position'))
  await click([...document.querySelector('.trade-entry-panel').querySelectorAll('button')].find(node => node.textContent === 'Confirm close'))
  await flush()
  assert.equal(liveMarker(), null, 'A confirmed close removes the entry arrow')
  await click(button('Closed Trade'))
  const closedTable = () => container.querySelector('[aria-label="Closed trades"]')
  const closedArrow = exit => closedTable().querySelector(`input[aria-label$="exit #${exit}"]`)
  const showClosedEntry = exit => closedTable().querySelector(`button[aria-label$="exit #${exit}"]`)
  assert.match(closedTable().textContent, /MA crossover \(H1\)/)
  assert.equal(closedArrow('932').checked, false)
  assert.equal(tradeMarker('932'), null)
  await click(closedArrow('932'))
  assert.equal(tradeMarker('932').getAttribute('data-kind'), 'closed')
  assert.equal(tradeMarker('932').getAttribute('transform'),
    `translate(${scale.timeToCoordinate(tradeEntryTime)} ${series.priceToCoordinate(mt5Closed[0].entry)})`,
    'A closed trade arrow uses the recorded opening candle and price')
  const closedTradeLines = () => [...tradeLines].filter(line => ['Entry', 'Exit'].includes(line.options.title))
  assert.equal(closedTradeLines().length, 0)
  await React.act(async () => tradeMarker('932').querySelector('path').dispatchEvent(new dom.MouseEvent('click', { bubbles: true })))
  assert.equal(tradeMarker('932').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(closedTradeLines().map(line => [line.options.title, line.options.price]), [['Entry', 1.15], ['Exit', 1.13]])
  await click(container.querySelector('.market-chart-canvas'))
  assert.equal(tradeMarker('932').getAttribute('aria-pressed'), 'false')
  assert.equal(closedArrow('932').checked, true)
  assert.equal(closedTradeLines().length, 0)
  await click(closedArrow('932'))
  assert.equal(tradeMarker('932'), null)
  await React.act(async () => { priceScale.setVisibleRange({ from: 3, to: 4 }); drawChartFrame() })
  await click(showClosedEntry('932'))
  await flush()
  await React.act(async () => drawChartFrame())
  assert.equal(closedArrow('932').checked, true)
  assert.equal((logicalRange.from + logicalRange.to) / 2, tradeEntryIndex, 'Show entry centers the opening candle of a closed trade')
  assert.ok(priceRange.from < mt5Closed[0].entry, 'Show entry brings an off-screen closed trade price into view')
  assert.ok(tradeMarker('932'))
  assert.equal(closedTradeLines().length, 0, 'Jumping to the arrow does not select its price lines')
  await click(showClosedEntry('933'))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  await flush()
  assert.equal(container.querySelector('.market-title-row h1').textContent, 'TEST1')
  assert.equal(closedArrow('933').checked, true)
  assert.equal((logicalRange.from + logicalRange.to) / 2, plotted.findIndex(bar => bar.time === tradeEntryTime),
    'Show entry locates a closed trade on another symbol')
  assert.equal(tradeMarker('932'), null, 'The prior symbol’s closed arrows are not rendered')
  await click(button('Open Trade'))
  assert.equal(container.querySelector('input[aria-label^="Show arrow"]'), null)
  assert.equal(tradeMarker('933'), null, 'Closed arrows are hidden in Open Trade')
  await click([...container.querySelectorAll('.market-watch-row')].find(node => node.textContent.includes('EURUSD')))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  await flush()
  assert.ok(tradeMarker('847'), 'Working limits are drawn even when the account has no open positions')
  assert.equal(tradeMarker('848'), null, 'A limit on a different symbol is excluded')
  const workingShow = (symbol, ticket) => container.querySelector(`[aria-label="Show entry for ${symbol} #${ticket}"]`)
  const limitActions = workingShow('EURUSD', '847').closest('td')
  assert.equal(workingShow('EURUSD', '847').nextElementSibling.textContent, 'Cancel limit')
  await React.act(async () => { priceScale.setVisibleRange({ from: 2, to: 3 }); drawChartFrame() })
  assert.equal(tradeMarker('847'), null, 'The working limit is below the price viewport')
  await click(workingShow('EURUSD', '847'))
  await flush()
  await React.act(async () => drawChartFrame())
  assert.equal((logicalRange.from + logicalRange.to) / 2, tradeEntryIndex, 'A working limit jump centers the placement candle')
  assert.ok(priceRange.from < workingLimit.entry && priceRange.to > 3, 'Show entry expands the price range to include the limit')
  assert.equal(tradeMarker('847').getAttribute('transform'),
    `translate(${scale.timeToCoordinate(tradeEntryTime)} ${series.priceToCoordinate(workingLimit.entry)})`)
  await click(limitActions.querySelector('button:last-child'))
  await click([...document.querySelector('.trade-entry-panel').querySelectorAll('button')].find(node => node.textContent === 'Confirm cancellation'))
  await flush()
  assert.equal(tradeMarker('847'), null, 'A confirmed cancellation removes the limit arrow')
  await click(workingShow('EURUSD', '849'))
  await flush()
  assert.match(container.querySelector('.trade-entry > .trade-entry-toolbar.trade-entry-status').textContent, /placement candle is unavailable/)
  assert.equal(tradeMarker('849'), null, 'A missing placement candle does not borrow another candle')
  mt5LimitHistory = [olderPlacementCandle, ...bars]
  await click(workingShow('TEST1', '848'))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  await flush()
  assert.equal(container.querySelector('.market-title-row h1').textContent, 'TEST1')
  assert.match(pending.get('ohlc')[0].url, /symbol=TEST1.*start_pos=800/, 'Show entry requests older history for the limit')
  await reply('ohlc')
  await flush()
  const otherEntryIndex = plotted.findIndex(bar => bar.time === olderPlacementCandle.time)
  assert.ok(otherEntryIndex >= 0)
  assert.equal((logicalRange.from + logicalRange.to) / 2, otherEntryIndex, 'Show entry locates the order after switching symbols and loading older candles')
  await click([...container.querySelectorAll('.market-watch-row')].find(node => node.textContent.includes('EURUSD')))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  await flush()
  await click(container.querySelector('section[aria-label="Trade Entry"] [aria-label="Limit order"]'))
  await flush()
  assert.equal([...tradeLines].find(line => line.options.title.startsWith('BUY LIMIT DRAFT'))?.options.lineWidth, 3)
  const limitPanel = document.querySelector('.trade-entry-panel')
  const protectionLines = ['Maximum Loss (SL)', 'Maximum Profit (TP)'].map(title =>
    [...tradeLines].find(line => line.options.title.startsWith(title)))
  assert.deepEqual(protectionLines.map(line => line.options.lineWidth), [3, 3])
  for (const field of ['SL', 'TP']) {
    await click(limitPanel.querySelector(`[aria-label="Turn ${field} on"]`))
  }
  const stopPrices = protectionLines.map(line => line.options.price)
  assert.deepEqual(protectionLines.map(line => line.options.title.split(' · ').at(-1)), ['−$0.11', '+$0.11'])
  const draftLots = [...limitPanel.querySelectorAll('label')].find(label => label.textContent.trim() === 'Lots').querySelector('input')
  await React.act(async () => props(draftLots).onChange({ target: { value: '0.10' } }))
  assert.deepEqual(protectionLines.map(line => line.options.price), stopPrices)
  assert.deepEqual(protectionLines.map(line => line.options.title.split(' · ').at(-1)), ['−$1.10', '+$1.10'])
  await click(button('Alert'))
  assert.equal(entryStrategy.isConnected, false)
  assert.equal(liveMarker(), null)
  mt5Positions = []
  mt5Limits = []
  mt5LimitHistory = undefined
  await React.act(async () => {
    priceRange = beforeLiveTradePriceScale.range
    priceShift = beforeLiveTradePriceScale.shift
    container.querySelector('.market-chart-canvas').dispatchEvent(new dom.Event('wheel', { bubbles: true }))
    scale.setVisibleLogicalRange(recentWindow)
  })
  const switchSymbol = async symbol => {
    await click([...container.querySelectorAll('.market-watch-row')].find(node => node.textContent.includes(symbol)))
    while (pending.get('ohlc')?.length) await reply('ohlc')
    await flush()
  }
  // Shared dock height persists across dock switches.
  const handle = container.querySelector('[role="separator"]')
  await React.act(async () => handle.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
  const height = localStorage.getItem('fyodor.bottom-dock.height.v2')
  await click(button('Alert'))
  assert.equal(localStorage.getItem('fyodor.bottom-dock.height.v2'), height)
  await click(button('Alert'))
  // The real toolbar counts/deletes only its current pair. A confirmation
  // opened on another pair must close when the selected pair changes.
  const drawingsBeforeClear = JSON.parse(localStorage.getItem('fyodor.chart-drawings.v1'))
  const eurDrawings = drawingsBeforeClear.filter(drawing => drawing.symbol === 'EURUSD')
  const trash = () => container.querySelector('.drawing-toolbar-trash')
  await click(trash())
  assert.equal(trash().getAttribute('aria-label'), 'Delete EURUSD drawings')
  assert.ok(container.querySelector('.drawing-delete-popover').textContent.includes(`${eurDrawings.length} saved EURUSD`))
  await click([...container.querySelectorAll('.market-watch-row')].find(row => row.textContent.includes('TEST1')))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  await flush()
  assert.equal(container.querySelector('.drawing-delete-popover'), null, 'Changing pairs cancels the previous confirmation')
  assert.equal(trash().getAttribute('aria-label'), 'Delete TEST1 drawings')
  await click(trash())
  assert.ok(container.querySelector('.drawing-delete-popover').textContent.includes('2 saved TEST1 drawings across all timeframes'))
  await click([...container.querySelectorAll('.drawing-delete-popover button')].find(node => node.textContent === 'Cancel'))
  assert.deepEqual(JSON.parse(localStorage.getItem('fyodor.chart-drawings.v1')), drawingsBeforeClear, 'Cancel leaves every pair intact')
  await click(trash())
  await click(container.querySelector('.confirm-delete'))
  const retainedDrawings = drawingsBeforeClear.filter(drawing => drawing.symbol !== 'TEST1')
  assert.deepEqual(JSON.parse(localStorage.getItem('fyodor.chart-drawings.v1')), retainedDrawings,
    'Deleting TEST1 across H1/D1 preserves EURUSD and TEST2 records exactly')
  assert.equal(container.querySelectorAll('.drawing-object').length, 0)
  assert.equal(trash().disabled, true, 'The empty pair cannot delete drawings from other pairs')
  await click([...container.querySelectorAll('.market-watch-row')].find(row => row.textContent.includes('EURUSD')))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  await flush()
  assert.equal(container.querySelectorAll('.drawing-object').length, eurDrawings.length, 'Returning to EURUSD retains its drawings')
  assert.equal(trash().disabled, false)
  // Real drawing gesture -> broker-scoped alert store -> native line -> live quote
  // trigger, while ordinary drawing storage and the shared viewport stay intact.
  const ordinaryDrawings = localStorage.getItem('fyodor.chart-drawings.v1')
  const alertWindow = { ...logicalRange }
  await click(container.querySelector('[aria-label="Horizontal Price Alert"]'))
  assert.equal(button('Price Alerts').getAttribute('aria-pressed'), 'true')
  const soundSettings = () => container.querySelector('.price-alerts-dock .alert-sound-settings')
  assert.equal(soundSettings().open, false, 'Price alert sound controls start collapsed')
  await click(soundSettings().querySelector('summary'))
  assert.equal(soundSettings().open, true)
  const soundCheckbox = container.querySelector('.price-alert-controls input[type="checkbox"]')
  await click(soundCheckbox) // Audio scheduling is verified separately with a Web Audio fixture.
  await pointer(drawingSvg(), 'pointerdown', 320, drawingSvg().getBoundingClientRect().top + 1.3 * 100 + priceShift)
  await flush()
  const priceAlertKey = 'fyodor.price-alerts.v1'
  const alertLineAt = price => [...tradeLines].find(line => line.options.price === price && line.options.lineStyle === 2)
  const createdAlert = JSON.parse(localStorage.getItem(priceAlertKey)).alerts[0]
  assert.equal(createdAlert.symbol, 'EURUSD')
  assert.equal(createdAlert.brokerId, broker)
  assert.equal(createdAlert.price, 1.3)
  assert.equal(createdAlert.status, 'armed')
  assert.equal(alertLineAt(1.3)?.options.title, '', 'The alert draws a dashed line without a chart title')
  assert.equal(localStorage.getItem('fyodor.chart-drawings.v1'), ordinaryDrawings)
  assert.deepEqual(logicalRange, alertWindow)
  reset(); await tick('poll', 2500); await reply('watch')
  assertQuiet('Unchanged quotes with armed price alert', true)
  await React.act(async () => container.querySelector('.price-alert-title').dispatchEvent(new dom.MouseEvent('dblclick', { bubbles: true })))
  await change(container.querySelector('[aria-label="Alert name for EURUSD"]'), 'London level')
  await React.act(async () => container.querySelector('.price-alert-row form').dispatchEvent(new dom.Event('submit', { bubbles: true, cancelable: true })))
  assert.equal(JSON.parse(localStorage.getItem(priceAlertKey)).alerts[0].name, 'London level')
  assert.equal(alertLineAt(1.3)?.options.title, '', 'The saved name stays in the alert panel')
  const beforeAlertSelection = localStorage.getItem(priceAlertKey)
  await click(container.querySelector('.price-alert-summary')); await flush()
  assert.ok(container.querySelector('.price-alert-row.selected'))
  assert.equal(alertLineAt(1.3)?.options.color, '#0891b2', 'Selecting a row highlights its line through the production overlay composition')
  assert.equal(localStorage.getItem(priceAlertKey), beforeAlertSelection)
  assert.deepEqual(logicalRange, alertWindow, 'Selecting an alert preserves the shared date viewport')
  assert.equal(container.querySelector('.price-alert-group-title span').textContent, 'EURUSD')
  const alertHandle = () => container.querySelector('.price-alert-handle')
  const alertSvg = () => container.querySelector('.price-alert-handles')
  await pointer(alertHandle(), 'pointerdown', 320, 1.3 * 100 + priceShift)
  const beforeAlertPreview = localStorage.getItem(priceAlertKey)
  await pointer(alertSvg(), 'pointermove', 320, 1.4 * 100 + priceShift); await flush()
  assert.equal(localStorage.getItem(priceAlertKey), beforeAlertPreview, 'Alert previews do not write local storage')
  await pointer(alertSvg(), 'pointerup', 320, 1.4 * 100 + priceShift); await flush()
  assert.equal(JSON.parse(localStorage.getItem(priceAlertKey)).alerts[0].price, 1.4, 'Dragging through the assembled shell saves the target')
  assert.deepEqual(logicalRange, alertWindow, 'Dragging an alert does not pan the chart')
  assert.equal([...panListeners.values()].reduce((sum, listeners) => sum + listeners.size, 0), 0)
  assert.equal(captures.size, 0)
  reset(); await tick('poll', 2500); await reply('watch')
  assertQuiet('First unchanged snapshot after an alert edit')
  assert.ok((counters.workspace ?? 0) <= 1, 'React may settle an edit with one shell invocation; chart and quote work remain zero')
  reset(); await tick('poll', 2500); await reply('watch')
  assertQuiet('Settled unchanged quotes after dragging an alert', true)
  await click(button('Market Watch'))
  await switchSymbol('TEST1')
  assert.equal(alertLineAt(1.4), undefined, 'Other symbols hide the line')
  quotes[0] = { ...quotes[0], bid: 1.41 }
  await tick('poll', 2500); await reply('watch'); await flush()
  assert.equal(JSON.parse(localStorage.getItem(priceAlertKey)).alerts[0].status, 'triggered', 'Alerts monitor while viewing another chart and dock')
  await click(button('Price Alerts'))
  assert.ok(container.querySelector('.price-alert-row.triggered'))
  await click(container.querySelector('.price-alert-row.triggered .price-alert-summary'))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  await flush()
  assert.equal(container.querySelector('.market-title-row h1').textContent, 'EURUSD', 'Clicking an alert block opens its chart')
  assert.equal(alertLineAt(1.4)?.options.color, '#9333ea', 'The selected triggered line remains at its saved price in purple')
  assert.equal(container.querySelector('.price-alert-details'), null, 'Clicking alert rows never expands controls')
  await click(container.querySelector('.price-alert-row.triggered [aria-label^="Delete "]'))
  assert.deepEqual(JSON.parse(localStorage.getItem(priceAlertKey)).alerts, [])
  assert.equal(soundSettings().open, false, 'Switching back to Price Alerts starts with sound controls collapsed')
  const alertMode = name => [...container.querySelectorAll('.price-alert-create button')].find(button => button.textContent === name)
  await click(alertMode('Horizontal'))
  await pointer(drawingSvg(), 'pointerdown', 320, drawingSvg().getBoundingClientRect().top + 1.5 * 100 + priceShift)
  await flush()
  assert.equal(container.querySelectorAll('.price-alert-row').length, 1)
  await React.act(async () => alertHandle().dispatchEvent(new dom.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })))
  await flush()
  assert.deepEqual(JSON.parse(localStorage.getItem(priceAlertKey)).alerts, [], 'Right-click deletes through the production chart composition')
  assert.equal(container.querySelector('.price-alert-row'), null)
  assert.equal(alertHandle(), null)
  assert.equal(alertLineAt(1.5), undefined)
  assert.equal(localStorage.getItem('fyodor.chart-drawings.v1'), ordinaryDrawings, 'Right-clicking alerts preserves ordinary drawings')
  assert.deepEqual(logicalRange, alertWindow, 'Right-click deletion preserves the shared viewport')
  assert.equal(container.querySelector('[aria-label="Supply line"], [aria-label="Demand line"], [aria-label="Add price alert at selected level"]'), null)
  const beforeZone = { now, quotes }
  const zoneQuote = async bid => {
    now += 2500
    quotes = [{ ...quotes[0], bid, tick_time_ms: now + 10800_000 }, ...quotes.slice(1)]
    await tick('poll', 2500); await reply('watch'); await flush()
  }
  await zoneQuote(1.4)
  await click(button('Market Watch'))
  const zoneTool = container.querySelector('.floating-drawing-toolbar [aria-label="Zone Alert"]')
  await click(zoneTool)
  assert.equal(zoneTool.getAttribute('aria-pressed'), 'true')
  assert.equal(button('Price Alerts').getAttribute('aria-pressed'), 'true', 'The toolbar opens the Price Alerts dock')
  assert.equal(alertMode('Zone').getAttribute('aria-pressed'), 'true')
  const beforeZonePrimitives = new Set(primitives)
  const zoneY = drawingSvg().getBoundingClientRect().top + priceShift
  await pointer(drawingSvg(), 'pointerdown', 240, zoneY + 150)
  await pointer(drawingSvg(), 'pointermove', 520, zoneY + 160)
  assert.ok(container.querySelector('.drawing-draft rect.drawing-zone-alert'))
  assert.ok(container.querySelector('.drawing-draft rect.drawing-zone-extension'))
  await pointer(drawingSvg(), 'pointerup', 520, zoneY + 160)
  await flush()
  const savedZone = () => JSON.parse(localStorage.getItem(priceAlertKey)).alerts[0]
  const zonePosition = () => container.querySelector('.price-alert-zone-position')?.textContent
  const zoneDrawing = () => container.querySelector(`[data-price-alert-id="${savedZone().id}"]`)
  const zoneExtensionHeight = () => {
    const extension = [...primitives].find(primitive => !beforeZonePrimitives.has(primitive))
    let height
    extension.paneViews()[0].renderer().draw({ useMediaCoordinateSpace: draw => draw({ mediaSize: { width: 900, height: 420 },
      context: { save() {}, restore() {}, fillRect(_x, _y, _width, value) { height = value } } }) })
    return height
  }
  assert.equal(savedZone().zone.timeframe, 'H1')
  assert.deepEqual(savedZone().zone.points.map(point => point.price), [1.5, 1.6])
  assert.equal(savedZone().triggeredAt, null)
  assert.equal(zonePosition(), 'Outside')
  assert.equal(container.querySelector('.price-alert-actions select'), null)
  assert.equal(alertHandle(), null)
  assert.ok(zoneDrawing().querySelector('rect.drawing-zone-alert'))
  assert.equal(zoneDrawing().querySelector('.drawing-zone-extension'), null)
  assert.equal(zoneExtensionHeight(), 10)
  const zoneSummary = container.querySelector('.price-alert-summary')
  const clickBlankChart = async () => {
    const canvas = container.querySelector('.market-chart-canvas')
    await pointer(canvas, 'pointerdown', 100, 280)
    await pointer(canvas, 'pointerup', 100, 280)
  }
  assert.equal(zoneSummary.getAttribute('aria-pressed'), 'true', 'A newly drawn zone is selected in the panel')
  await clickBlankChart()
  assert.equal(zoneDrawing().classList.contains('selected'), false)
  assert.equal(zoneSummary.getAttribute('aria-pressed'), 'false', 'Deselecting on the chart clears the panel selection')
  await click(zoneSummary)
  assert.equal(zoneDrawing().classList.contains('selected'), true, 'Selecting a zone in the panel highlights the matching box')
  await clickBlankChart()
  await pointer(zoneDrawing().querySelector('.drawing-zone-alert'), 'pointerdown', 240, zoneY + 150)
  assert.equal(zoneSummary.getAttribute('aria-pressed'), 'true', 'Selecting the box highlights the matching panel row')
  await zoneQuote(1.55)
  assert.equal(zonePosition(), 'Inside')
  const zoneEntry = savedZone().soundDeliveryId
  assert.ok(zoneEntry)
  await zoneQuote(1.62)
  assert.equal(zonePosition(), 'Outside')
  assert.equal(savedZone().status, 'armed')
  const zoneExit = savedZone().soundDeliveryId
  assert.notEqual(zoneExit, zoneEntry)
  const corner = zoneDrawing().querySelector('[aria-label="Resize rectangle corner 2"] circle')
  const cornerX = Number(corner.getAttribute('cx')) + drawingSvg().getBoundingClientRect().left
  const cornerY = Number(corner.getAttribute('cy')) + drawingSvg().getBoundingClientRect().top
  await pointer(corner, 'pointerdown', cornerX, cornerY)
  await pointer(drawingSvg(), 'pointermove', cornerX, cornerY + 5)
  assert.equal(savedZone().zone.points[1].price, 1.6, 'The resize preview is transient')
  assert.equal(zoneExtensionHeight(), 15, 'The band follows the rectangle during a resize')
  await pointer(drawingSvg(), 'pointerup', cornerX, cornerY + 5); await flush()
  assert.equal(savedZone().zone.points[1].price, 1.65)
  assert.equal(zoneExtensionHeight(), 15)
  assert.equal(zonePosition(), 'Inside')
  assert.equal(savedZone().soundDeliveryId, zoneExit, 'Resizing across the current quote resets the baseline silently')
  await React.act(async () => zoneDrawing().dispatchEvent(new dom.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })))
  await flush()
  assert.equal(savedZone(), undefined, 'Deleting the drawn box also deletes its monitor')
  assert.equal(localStorage.getItem('fyodor.chart-drawings.v1'), ordinaryDrawings)
  quotes = beforeZone.quotes; now = beforeZone.now
  await tick('poll', 2500); await reply('watch')
  const beforeMaSmoke = { now, quotes }
  const cadchfTime = now + 10800_000
  const cadchfBar = Math.floor(cadchfTime / 60_000) * 60
  maAlertCandles = Array.from({ length: 175 }, (_, i) => ({ time: cadchfBar - (174 - i) * 60,
    open: 0.6, low: 0.59, high: 0.61, close: 0.6 }))
  quotes = [...quotes, { symbol: 'CADCHFc', description: 'Canadian Dollar vs Swiss Franc', bid: 0.59, ask: 0.5901, precision: 5,
    tick_time_ms: cadchfTime }]
  await tick('poll', 2500); await reply('watch')
  await click(alertMode('MA Touch'))
  const maForm = container.querySelector('[aria-label="MA Touch alert"]')
  const [maSymbol, maTimeframe, maType] = maForm.querySelectorAll('select')
  assert.equal(maSymbol.value, 'EURUSD', 'MA alert defaults to the chart symbol')
  assert.equal(maTimeframe.value, 'H1', 'MA alert defaults to the chart timeframe')
  assert.equal(maType.value, 'simple')
  await change(maSymbol, 'CADCHFc')
  await change(maTimeframe, 'M1')
  await change(maForm.querySelector('input'), '175')
  await React.act(async () => maForm.dispatchEvent(new dom.Event('submit', { bubbles: true, cancelable: true })))
  await flush()
  const savedMa = () => JSON.parse(localStorage.getItem(priceAlertKey)).alerts[0]
  assert.equal(savedMa().symbol, 'CADCHFc')
  assert.deepEqual(savedMa().ma, { mode: 'simple', length: 175, timeframe: 'M1' })
  assert.equal(savedMa().status, 'armed')
  assert.equal(container.querySelector('.price-alert-title').textContent, 'CADCHFc · SMA 175 · M1')
  assert.equal(container.querySelector('.price-alert-state').textContent, 'Active')
  await click(button('Market Watch'))
  now += 1000
  quotes = [...quotes.slice(0, -1), { ...quotes.at(-1), bid: 0.61, tick_time_ms: cadchfTime + 1000 }]
  await tick('poll', 2500); await reply('watch'); await flush()
  assert.equal(savedMa().status, 'triggered', 'The CADCHFc SMA alert fires while EURUSD and Market Watch are open')
  assert.ok(savedMa().soundDeliveryId)
  await click(button('Price Alerts'))
  await click(container.querySelector('.price-alert-summary'))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  await flush()
  assert.equal(container.querySelector('.market-title-row h1').textContent, 'CADCHFc')
  const timeframeButton = text => [...container.querySelectorAll('[aria-label="Chart timeframe"] button')].find(button => button.textContent === text)
  assert.equal(timeframeButton('M1').getAttribute('aria-pressed'), 'true')
  assert.equal(alertHandle(), null, 'MA alerts have no horizontal chart handle')
  await click(container.querySelector('.price-alert-actions [aria-label^="Delete "]'))
  await click(button('Market Watch'))
  await switchSymbol('EURUSD')
  await click(timeframeButton('H1'))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  quotes = beforeMaSmoke.quotes
  now = beforeMaSmoke.now
  await tick('poll', 2500); await reply('watch')
  const verifyMsv2Actions = async () => {
    const previousBars = bars
    const setupStart = bars.length - 86
    bars = bars.map((bar, i) => {
      if (i < setupStart) return bar
      const index = i - setupStart, price = 100 + (index - 7) * 0.5
      const rally = Math.max(0, 14 - Math.abs(46 - index) * 2)
      const [low, high, close] = index === 7 || index === 23 ? [0, 4, 2] : index === 68 ? [-5, 0.25, -2.5]
        : (index >= 30 && index <= 32) || index >= 60 ? [-9, -4, -7] : [5 + rally, 9 + rally, 7 + rally]
      return { ...bar, low: (price + low) / 100, high: (price + high) / 100, close: (price + close) / 100,
        open: (price + (high + low) / 2) / 100 }
    })
    while (pending.get('health')?.length) await reply('health')
    while (pending.get('watch')?.length) await reply('watch')
    await click(container.querySelector('.chart-empty-pane button'))
    await change(container.querySelector('[aria-label="Find a symbol to pin"]'), 'TEST78')
    await click([...container.querySelectorAll('.chart-symbol-options button')].find(node => node.querySelector('strong').textContent === 'TEST78'))
    const hour = [...container.querySelectorAll('[aria-label="Chart timeframe"] button')].find(node => node.textContent === 'H1')
    if (!hour.classList.contains('active')) await click(hour)
    while (pending.get('ohlc')?.length) await reply('ohlc')
    while (pending.get('watch')?.length) await reply('watch')
    await flush()
    assert.equal(container.querySelector('.market-title-row h1').textContent, 'TEST78')
    assert.equal(plotted[setupStart + 7]?.low, 1, 'The price feed contains the MSV2 setup before enabling the indicator')
    await React.act(async () => {
      container.querySelector('.market-chart-canvas').dispatchEvent(new dom.Event('wheel', { bubbles: true }))
      scale.setVisibleLogicalRange({ from: setupStart, to: bars.length + 2 })
    })
    await click(container.querySelector('[aria-label="Show MSV2"]'))
    const toolbar = container.querySelector('[aria-label="MSV2 line actions"]')
    toolbar.getBoundingClientRect = () => new dom.DOMRect(14, 62, 218, 118)
    toolbar.parentElement.getBoundingClientRect = () => new dom.DOMRect(0, 0, 900, 420)
    const toolbarHandle = toolbar.querySelector('[aria-label="Move MSV2 toolbar"]')
    toolbarHandle.setPointerCapture = () => {}
    await pointer(toolbarHandle, 'pointerdown', 20, 70)
    await pointer(window, 'pointermove', 120, 100)
    await pointer(window, 'pointerup', 120, 100)
    assert.equal(toolbar.style.transform, 'translate(114px, 92px)')
    assert.deepEqual(JSON.parse(localStorage.getItem('fyodor.msv2-toolbar-position.v1')), { x: 114, y: 92 })
    const saveMiddle = toolbar.querySelector('[aria-label="Save MSV2 middle as trend line"]')
    const alertMiddle = toolbar.querySelector('[aria-label="Create MSV2 middle trend price alert"]')
    assert.equal(saveMiddle.disabled, false)
    assert.equal(alertMiddle.disabled, false)
    await click(saveMiddle)
    const drawingKey = 'fyodor.chart-drawings.v1'
    const locked = JSON.parse(localStorage.getItem(drawingKey)).at(-1)
    assert.deepEqual([locked.symbol, locked.timeframe, locked.tool], ['TEST78', 'H1', 'trend-line'])
    assert.equal(locked.points[0].time, bars[setupStart + 7].time)
    assert.equal(locked.points[1].time, bars.at(-2).time)
    assert.equal(saveMiddle.disabled, true)
    await click(alertMiddle)
    const projected = JSON.parse(localStorage.getItem(priceAlertKey)).alerts.find(alert => alert.name === 'MSV2 Middle')
    assert.ok(projected)
    assert.deepEqual(projected.trend, locked.points)
    assert.equal(projected.name, 'MSV2 Middle')
    assert.equal(projected.trendRay, true)
    assert.equal(projected.trendScale.timeframe, 'H1')
    assert.equal(projected.status, 'armed')
    assert.ok(container.querySelector(`[data-price-alert-id="${projected.id}"] polyline.drawing-stroke`), 'An MSV2 alert extends beyond its saved anchors')
    await click(container.querySelector('[aria-label="Hide MSV2"]'))
    assert.ok(JSON.parse(localStorage.getItem(drawingKey)).some(drawing => drawing.id === locked.id))
    assert.ok(JSON.parse(localStorage.getItem(priceAlertKey)).alerts.some(alert => alert.id === projected.id))
    const alertTitle = [...container.querySelectorAll('.price-alert-title')].find(title => title.textContent === projected.name)
    await click(alertTitle?.closest('.price-alert-row')?.querySelector('[aria-label^="Delete "]'))
    await React.act(async () => container.querySelector(`[data-drawing-id="${locked.id}"]`).dispatchEvent(
      new dom.MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })))
    assert.ok(!JSON.parse(localStorage.getItem(drawingKey)).some(drawing => drawing.id === locked.id))
    bars = previousBars
  }
  const regularBars = bars
  const gapBefore = bars.length - 5
  bars = regularBars.map((bar, index) => index <= gapBefore ? { ...bar, time: bar.time - 2 * 3600 } : bar)
  await click(button('Market Watch'))
  await switchSymbol('TEST1')
  await switchSymbol('EURUSD')
  await React.act(async () => scale.setVisibleLogicalRange({ from: plotted.length - 10, to: plotted.length + 2 }))
  await flush()
  await click(button('Price Alerts'))
  await click(alertMode('Trend'))
  const trendY = drawingSvg().getBoundingClientRect().top + priceShift
  await pointer(drawingSvg(), 'pointerdown', 240, trendY + 155)
  await pointer(drawingSvg(), 'pointermove', 760, trendY + 165)
  assert.ok(container.querySelector('.drawing-draft .drawing-trend-alert line.drawing-stroke'))
  await pointer(drawingSvg(), 'pointerup', 760, trendY + 165)
  await flush()
  const trend = JSON.parse(localStorage.getItem(priceAlertKey)).alerts[0]
  assert.equal(trend.symbol, 'EURUSD')
  assert.deepEqual(trend.trend.map(point => +point.price.toFixed(2)), [1.55, 1.65])
  assert.equal(trend.trendScale.timeframe, 'H1')
  assert.deepEqual(trend.trendScale.intervals, [[bars[gapBefore].time, bars[gapBefore + 1].time]])
  assert.ok(container.querySelector(`[data-price-alert-id="${trend.id}"] .drawing-trend-alert line.drawing-stroke`), 'A candle gap still produces a single straight segment')
  assert.equal(container.querySelector('.price-alert-actions select').value, '')
  await change(container.querySelector('.price-alert-actions select'), 'supply')
  assert.equal(JSON.parse(localStorage.getItem(priceAlertKey)).alerts[0].label, 'supply')
  await click(container.querySelector('.price-alert-row [aria-label^="Pause "]'))
  const endpoint = container.querySelectorAll(`[data-price-alert-id="${trend.id}"] .drawing-handle-hit-area`)[1]
  const x = Number(endpoint.getAttribute('cx')) + drawingSvg().getBoundingClientRect().left
  const y = Number(endpoint.getAttribute('cy')) + drawingSvg().getBoundingClientRect().top
  const beforeTrendEdit = localStorage.getItem(priceAlertKey)
  await pointer(endpoint, 'pointerdown', x, y)
  await pointer(drawingSvg(), 'pointermove', x + 12, y + 5)
  assert.equal(localStorage.getItem(priceAlertKey), beforeTrendEdit, 'Moving an endpoint previews without saving')
  await pointer(drawingSvg(), 'pointerup', x + 12, y + 5)
  await flush()
  const movedTrend = JSON.parse(localStorage.getItem(priceAlertKey)).alerts[0]
  assert.equal(movedTrend.status, 'paused')
  assert.equal(movedTrend.label, 'supply')
  assert.deepEqual(movedTrend.trend[0], trend.trend[0])
  assert.ok(movedTrend.trend[1].time > trend.trend[1].time)
  assert.equal(+movedTrend.trend[1].price.toFixed(2), 1.7)
  assert.equal(captures.size, 0)
  await click([...container.querySelectorAll('[aria-label="Chart timeframe"] button')].find(node => node.textContent === 'D1'))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  await flush()
  assert.deepEqual(JSON.parse(localStorage.getItem(priceAlertKey)).alerts[0], movedTrend, 'Switching views keeps the trigger projection fixed')
  const trendShape = () => container.querySelector(`[data-price-alert-id="${trend.id}"] .drawing-hit-area`)
  const handles = () => [...container.querySelectorAll(`[data-price-alert-id="${trend.id}"] .drawing-handle-hit-area`)]
  await pointer(trendShape(), 'pointerdown', 240, trendY + 155)
  assert.equal(handles().length, 2, 'An H1 trend alert has editable handles on D1')
  await pointer(trendShape(), 'pointerdown', 400, trendY + 160)
  await pointer(drawingSvg(), 'pointermove', 400, trendY + 166)
  await pointer(drawingSvg(), 'pointerup', 400, trendY + 166)
  await flush()
  const movedOnD1 = JSON.parse(localStorage.getItem(priceAlertKey)).alerts[0]
  assert.deepEqual(movedOnD1.trend.map(point => +point.price.toFixed(2)), [1.61, 1.76])
  assert.deepEqual(movedOnD1.trendScale, movedTrend.trendScale, 'Moving the line on D1 retains the original H1 trigger scale')
  const leftHandle = handles()[0], trendBounds = drawingSvg().getBoundingClientRect()
  const leftX = Number(leftHandle.getAttribute('cx')) + trendBounds.left
  const leftY = Number(leftHandle.getAttribute('cy')) + trendBounds.top
  await pointer(leftHandle, 'pointerdown', leftX, leftY)
  await pointer(drawingSvg(), 'pointermove', leftX - 160, leftY + 10)
  await pointer(drawingSvg(), 'pointerup', leftX - 160, leftY + 10)
  assert.deepEqual(JSON.parse(localStorage.getItem(priceAlertKey)).alerts[0], movedOnD1, 'Waits for source history before saving an earlier endpoint')
  assert.ok(pending.get('ohlc')?.some(({ url }) => /symbol=EURUSD&timeframe=H1.*trend_alert=true/.test(url)))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  await flush()
  const editedOnD1 = JSON.parse(localStorage.getItem(priceAlertKey)).alerts[0]
  assert.equal(editedOnD1.trendScale.timeframe, 'H1')
  assert.deepEqual(editedOnD1.trendScale.intervals, movedOnD1.trendScale.intervals, 'Backfilling retains the gap on the H1 trigger scale')
  assert.ok(editedOnD1.trend[0].time < movedOnD1.trend[0].time)
  assert.ok(editedOnD1.trendScale.confirmedFrom <= editedOnD1.trend[0].time)
  assert.deepEqual(editedOnD1.trend[1], movedOnD1.trend[1])
  assert.equal(editedOnD1.status, 'paused')
  await click(container.querySelector('.price-alert-row .price-alert-summary'))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  await flush()
  assert.equal(container.querySelector('[aria-label="Chart timeframe"] button[aria-pressed="true"]').textContent, 'H1', 'Opening the alert returns to its drawing timeframe')
  await click(container.querySelector('.price-alert-row [aria-label^="Delete "]'))
  assert.equal(localStorage.getItem('fyodor.chart-drawings.v1'), ordinaryDrawings)
  bars = regularBars
  await click(button('Market Watch'))
  await switchSymbol('TEST1')
  quotes[0] = { ...quotes[0], bid: 1.1 }
  await tick('poll', 2500); await reply('watch')
  await switchSymbol('EURUSD')
  // Exercise new instrument scopes through the assembled shell, live quote
  // adapter, stored-calendar API and real production overlay composition.
  const instrumentScopes = { JPYX: 'JPY', EURX: 'EUR', USDX: 'USD', JPN225: 'JPY', XAUUSD: 'USD' }
  for (const currency of ['JPY', 'EUR']) {
    const meta = catalog.find(row => row.country_currency === currency && /CPI/.test(row.event_name))
    assert.ok(meta)
    events.push(event(meta.event_id, now - 2 * 3600000))
  }
  calendarRevision++
  quotes = [...quotes, ...Object.keys(instrumentScopes).map(symbol => ({ ...quotes[0], symbol, description: symbol }))]
  await tick('poll', 2500); await reply('watch'); await flush()
  await marketCategory('currency-indices')
  assert.deepEqual([...container.querySelectorAll('.market-watch-row strong')].map(node => node.textContent), ['JPYX', 'EURX', 'USDX'])
  await marketCategory('all')
  localStorage.removeItem('fyodor.inspector.shared.v1')
  if (!container.querySelector('.inspector-panel')) await click(button('Inspector'))
  await cycleEventIcons()
  await cycleEventIcons()
  for (const [symbol, currency] of Object.entries(instrumentScopes)) {
    const windowBefore = { ...logicalRange }
    await click([...container.querySelectorAll('.market-watch-row')].find(row => row.querySelector('strong').textContent === symbol))
    while (pending.get('ohlc')?.length) await reply('ohlc')
    await flush()
    assert.equal(container.querySelector('[aria-label="Hide RSI"]').getAttribute('aria-pressed'), 'true', 'Shared RSI stays enabled across symbols')
    assert.equal(panes.length, 2, 'Symbol changes reuse the RSI pane')
    if (symbol === 'JPYX') {
      assert.equal(container.querySelector('.inspector-chart-markers'), null, 'Global hide survives switching from a pair to an index')
      await cycleEventIcons()
      await cycleEventIcons()
      await cycleEventIcons()
    }
    assert.deepEqual(logicalRange, windowBefore, `${symbol}: the shared date viewport survives symbol changes`)
    assert.equal(container.querySelector('[data-inspector-filter-trigger]').disabled, false)
    const latestQuery = requests.filter(url => url.startsWith('/storage-api/calendar')).at(-1)
    assert.equal(new URL(latestQuery, 'http://localhost').searchParams.get('currencies'), currency)
    assert.ok(container.querySelector(`.inspector-chart-markers .inspector-currency-${currency}`), `${symbol}: mapped currency icons appear in the assembled chart`)
    assert.equal(container.querySelector('.inspector-chart-markers .inspector-currency-GBP'), null)
    reset(); await tick('poll', 2500); await reply('watch')
    assertQuiet(`${symbol}: unchanged Market Watch poll`, true)
    assert.equal(counters.dailyGrouping ?? 0, 0, `${symbol}: stable scope arrays avoid calendar regrouping`)
    if (symbol === 'JPYX') {
      await click([...container.querySelectorAll('[aria-label="Chart timeframe"] button')].find(node => node.textContent === 'D1'))
      while (pending.get('ohlc')?.length) await reply('ohlc')
      const cpiAt = Date.parse('2024-07-11T12:30:00Z')
      const historicalCpi = [
        ['191640', '840030005', -.1, 0], ['191652', '840030006', .1, .2],
        ['191664', '840030007', 3, 3.3], ['191676', '840030008', 3.3, 3.4],
      ].map(([value_id, eventId, actual, previous]) => ({ ...event(eventId, cpiAt, actual, previous), value_id,
        period_seconds: Date.UTC(2024, 5, 1) / 1000 }))
      events.push(...historicalCpi); calendarRevision++
      const savedFilters = localStorage.getItem('fyodor.inspector.shared.v1'), savedWindow = { ...logicalRange }
      const { macroHistory } = await server.ssrLoadModule('./src/market-data/indicators/macro/macro-data.ts')
      const reading = macroHistory(historicalCpi, now, 'actual', ['coreCpi']).coreCpi[0]
      await React.act(async () => globalThis.__terminalProbe.inspectMacro(reading)); await flush()
      assert.ok(container.querySelector('[data-value-id="191652"][data-ledger-focused="true"]'), 'JPYX D1 opens the clicked 11 July 2024 USD Core CPI actual')
      for (const row of historicalCpi) assert.ok(container.querySelector(`[data-value-id="${row.value_id}"]`), 'All four CPI measures accompany the selected block')
      assert.equal(localStorage.getItem('fyodor.inspector.shared.v1'), savedFilters)
      assert.deepEqual(logicalRange, savedWindow, 'Cross-currency inspection keeps the JPYX viewport')
      await React.act(async () => { for (const listener of [...clickListeners]) listener({ point: { x: 100, y: 100 }, paneIndex: 0 }) }); await flush()
      assert.equal(container.querySelector('.inspector-panel'), null)
      await click(button('Inspector')); await flush()
      await click([...container.querySelectorAll('[aria-label="Chart timeframe"] button')].find(node => node.textContent === 'H1'))
      while (pending.get('ohlc')?.length) await reply('ohlc')
    }
    if (symbol === 'USDX') {
      const release = events.find(row => row.event_id === '840030005' && row.actual !== null && row.release_at <= now)
      const companion = events.find(row => row.event_id === '840030006' && row.release_at === release.release_at)
      const savedFilters = localStorage.getItem('fyodor.inspector.shared.v1'), savedWindow = { ...logicalRange }
      await React.act(async () => globalThis.__terminalProbe.inspectMacro({ id: release.value_id,
        time: release.chart_time_seconds, releasedAt: release.release_at, value: release.actual }))
      await flush()
      assert.ok(container.querySelector('.inspector-panel'), 'An MFDI dot opens the Inspector bottom dock')
      assert.ok(container.querySelector(`[data-value-id="${release.value_id}"][data-ledger-focused="true"]`), 'The exact clicked source value is highlighted')
      assert.ok(container.querySelector(`[data-value-id="${companion.value_id}"]`), 'The entire CPI package accompanies the selected measure')
      assert.ok(![...container.querySelectorAll('.inspector-header button')].some(node => node.textContent === 'Return to Ledger'))
      await React.act(async () => globalThis.__terminalProbe.inspectMacro({ id: companion.value_id,
        time: companion.chart_time_seconds, releasedAt: companion.release_at, value: companion.actual }))
      await flush()
      assert.ok(container.querySelector(`[data-value-id="${companion.value_id}"][data-ledger-focused="true"]`), 'Another dot replaces the prior focused measure')
      assert.equal(localStorage.getItem('fyodor.inspector.shared.v1'), savedFilters)
      assert.deepEqual(logicalRange, savedWindow, 'Inspector navigation preserves the chart window')
      await React.act(async () => { for (const listener of [...clickListeners]) listener({ point: { x: 100, y: 100 }, paneIndex: 0 }) })
      await flush()
      assert.equal(container.querySelector('.inspector-panel'), null, 'A subsequent blank-chart click dismisses inspection')
      await click(button('Inspector')); await flush()
    }
  }
  await cycleEventIcons()
  await cycleEventIcons()
  assert.equal(container.querySelector('[aria-label="Hide left panel"]'), null, 'The left panel has no redundant close button')
  const drawingsBeforeRefocus = localStorage.getItem('fyodor.chart-drawings.v1')
  logicalRange = { from: plotted.length + 100, to: plotted.length + 130 }
  reset(); await click(container.querySelector('[aria-label="Refocus chart"]')); await flush()
  assert.deepEqual(logicalRange, { from: plotted.length - 23, to: plotted.length + 7 }, 'Header Refocus returns to actual candles and retains the 30-bar zoom')
  for (const key of ['chartCreated', 'setData', 'update', 'futureSetData', 'priceSpaceSeed', 'rsiCandle', 'rsiSetData', 'rsiUpdate'])
    assert.equal(counters[key] ?? 0, 0, `Refocus performs no ${key} work`)
  assert.equal(localStorage.getItem('fyodor.chart-drawings.v1'), drawingsBeforeRefocus, 'Refocus leaves saved drawing anchors unchanged')
  await click(container.querySelector('.market-watch-toggle'))
  assert.equal(container.querySelector('.left-dock').hidden, true)
  await click(container.querySelector('.market-watch-toggle'))
  assert.equal(container.querySelector('.left-dock').hidden, false)
  assert.equal(container.querySelector('[data-currency-summary]'), null, 'Retired Fundamentals stays absent after reopening')
  await click(button('Wildcards'))
  assert.equal(container.querySelectorAll('[data-news-story]').length,0,'Manual news starts empty when reopened')
  await click(button('Wildcards'))
  // The supported Ledger shares its cutoff with the right Detail without
  // making chart ticks, viewport work or calendar selections depend on that clock.
  quotes = [...quotes, { ...quotes[0], symbol: 'USDCAD', description: 'USD / CAD' }]
  await tick('poll', 2500); await reply('watch'); await flush()
  await switchSymbol('USDCAD')
  for(const [id,valueId] of [['840030007','usd.cpi-yoy'],['840030005','usd.cpi-mom']]) {
    events.push({...event(id,now-86400000,4,4),value_id:valueId})
  }
  calendarRevision++
  const ledgerViewportBefore = { ...logicalRange }, ledgerDrawingsBefore = localStorage.getItem('fyodor.chart-drawings.v1')
  reset(); await click(button('Ledger')); await flush()
  assert.ok(container.querySelector('[aria-label="Open CAD developments"]'))
  assertQuiet('Opening supported Ledger')
  await click(container.querySelector('[aria-label="Open CAD developments"]')); await flush()
  assert.equal(container.querySelector('#currency-detail-title').textContent, 'Detail')
  assert.ok(container.querySelector('[data-ledger-category="CAD-policy"]'))
  assert.equal(container.querySelector('.detail-ledger-tabs'), null)
  assert.doesNotMatch(container.querySelector('.ledger-detail').textContent, /\/100|Momentum|Scoring rules|Contribution:|scored categories/)

  assert.deepEqual(logicalRange, ledgerViewportBefore, 'Opening Ledger Detail preserves the chart viewport')
  reset()
  const ledgerResize=container.querySelector('[aria-label="Resize Ledger dock"]')
  const resizeCaptures=new Set()
  ledgerResize.setPointerCapture=id=>resizeCaptures.add(id)
  ledgerResize.hasPointerCapture=id=>resizeCaptures.has(id)
  ledgerResize.releasePointerCapture=id=>resizeCaptures.delete(id)
  await React.act(async()=>props(ledgerResize).onPointerDown({button:0,pointerId:91,clientY:500,currentTarget:ledgerResize,preventDefault(){}}))
  for(let i=0;i<40;i++) await React.act(async()=>props(ledgerResize).onPointerMove({pointerId:91,clientY:500-i*3,currentTarget:ledgerResize}))
  await React.act(async()=>props(ledgerResize).onPointerUp({pointerId:91,currentTarget:ledgerResize}))
  assert.equal(counters.ledgerTimeline??0,0,'Forty dock resize updates never repaint the date tape')
  assertQuiet('Ledger dock resize')
  reset()
  const ledgerInput = container.querySelector('[aria-label="Ledger as-of date"]')
  await React.act(async () => {
    Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype,'value').set.call(ledgerInput,'2026-09-09')
    ledgerInput.dispatchEvent(new dom.Event('input',{bubbles:true}))
    ledgerInput.dispatchEvent(new dom.Event('change',{bubbles:true}))
  })
  assertQuiet('Ledger historical cutoff', true)
  assert.match(container.querySelector('[data-ledger-category="CAD-policy"]').textContent, /—/)
  const filtersButton=container.querySelector('[aria-label="Ledger filters"]')
  assert.equal(filtersButton.nextElementSibling.getAttribute('aria-label'),'Pick Ledger date from a chart candle')
  const filtersBefore=localStorage.getItem('fyodor.inspector.shared.v1'),cutoffBeforeFilter=ledgerInput.value,requestsBeforeFilter=requests.length
  reset();await click(filtersButton)
  const filterPopover=()=>document.querySelector('.ledger-filters-popover')
  await click([...filterPopover().querySelectorAll('button')].find(n=>n.textContent==='All events'))
  assertQuiet('Ledger family preview',true)
  assert.equal(ledgerInput.value,cutoffBeforeFilter)
  assert.equal(requests.length,requestsBeforeFilter,'Visibility filtering never fetches history')
  await click([...filterPopover().querySelectorAll('button')].find(n=>n.textContent==='Cancel'))
  assert.equal(filterPopover(),null)
  assert.equal(localStorage.getItem('fyodor.inspector.shared.v1'),filtersBefore,'Ledger filters never rewrite Inspector preferences')
  const ledgerRequestCount = requests.length
  await React.act(async () => { for (let i=0;i<100;i++) container.querySelector('.ledger-viewport').dispatchEvent(new dom.Event('scroll')) })
  await flush()
  assert.equal(requests.length,ledgerRequestCount)
  assertQuiet('Ledger tape scrolling', true)
  await tick('pollLedger',30000)
  assertQuiet('Ledger local clock / unchanged poll', true)
  assert.equal(ledgerInput.value,'2026-09-09')
  assert.equal(localStorage.getItem('fyodor.chart-drawings.v1'),ledgerDrawingsBefore)
  const pickerButton=container.querySelector('[aria-label="Pick Ledger date from a chart candle"]')
  assert.equal(pickerButton.nextElementSibling.textContent,'Today','Cursor sits immediately left of Today')
  assert.equal(pickerButton.textContent.trim(),'⌖')
  reset();await click(pickerButton)
  assertQuiet('Arming Ledger candle picker',true)
  assert.equal(pickerButton.getAttribute('aria-pressed'),'true')
  assert.equal(container.querySelector('.ledger-candle-picker'),null,'No overlay intercepts native crosshair movement')
  assert.equal(chart.chartElement().dataset.ledgerPicking,'true')
  const pickAt=async(x=100,y=50)=>React.act(async()=>{
    for(const listener of [...clickListeners]) listener({point:{x,y},time:ledgerPickTime,paneIndex:y>=420?1:0})
  })
  ledgerPickTime=Number(bars.at(-1).time)+86400
  await pickAt()
  assert.equal(ledgerInput.value,'2026-09-09','Future whitespace cannot select a date')
  assert.equal(chart.chartElement().dataset.ledgerPicking,'true')
  ledgerPickTime=Number(bars.at(-10).time)
  await pickAt(950,50);await pickAt(100,500)
  assert.equal(ledgerInput.value,'2026-09-09','Axes and indicator-pane clicks are ignored')
  const pickedDay=new Date(ledgerPickTime*1000+4*3600000).toISOString().slice(0,10) // October: broker UTC+3, Jakarta UTC+7.
  await pickAt();await flush()
  assert.equal(ledgerInput.value,pickedDay)
  assert.equal(pickerButton.getAttribute('aria-pressed'),'false','Picking is one-use')
  assert.equal(chart.chartElement().dataset.ledgerPicking,undefined)
  assert.ok(container.querySelector(`[data-ledger-date="${pickedDay}"]`),'Selected candle date is brought into the tape viewport')
  assert.deepEqual(logicalRange,ledgerViewportBefore)
  assert.equal(localStorage.getItem('fyodor.chart-drawings.v1'),ledgerDrawingsBefore)
  await click(pickerButton)
  await React.act(async()=>window.dispatchEvent(new dom.KeyboardEvent('keydown',{key:'Escape',bubbles:true})))
  assert.equal(chart.chartElement().dataset.ledgerPicking,undefined,'Escape cancels picking')
  await click(pickerButton);await click(pickerButton.nextElementSibling)
  assert.equal(chart.chartElement().dataset.ledgerPicking,undefined,'Today cancels picking')
  assert.equal(ledgerInput.value,new Date(now+7*3600000).toISOString().slice(0,10))
  const beforeInspectDate=ledgerInput.value, beforeInspectFilters=localStorage.getItem('fyodor.inspector.shared.v1')
  const ledgerScroll=container.querySelector('.ledger-viewport')
  assert.equal(container.querySelector('.ledger-release-header'),null,'Ledger release summary is removed')
  ledgerScroll.scrollLeft+=100;ledgerScroll.scrollTop=21
  await React.act(async()=>ledgerScroll.dispatchEvent(new dom.Event('scroll')));await flush()
  const savedLedgerLeft=ledgerScroll.scrollLeft
  const cpiEvent=[...container.querySelectorAll('.ledger-event')].find(n=>n.querySelector('strong').textContent==='Headline CPI YoY')
  await click(cpiEvent);await flush()
  assert.ok(container.querySelector('[aria-label="Inspector"]'),'Ledger event opens Inspector')
  assert.ok(container.querySelector('[data-value-id="usd.cpi-yoy"][data-ledger-focused="true"]'),'Clicked measure is highlighted')
  assert.ok(container.querySelector('[data-value-id="usd.cpi-mom"]'),'Complete same-time source package remains visible')
  assert.equal(localStorage.getItem('fyodor.inspector.shared.v1'),beforeInspectFilters)
  await click([...container.querySelectorAll('.inspector-header button')].find(n=>n.textContent==='Return to Ledger'));await flush()
  assert.equal(container.querySelector('[aria-label="Ledger as-of date"]').value,beforeInspectDate)
  assert.equal(container.querySelector('.ledger-viewport').scrollLeft,savedLedgerLeft)
  assert.equal(container.querySelector('.ledger-viewport').scrollTop,21)
  const restoredPickerButton=container.querySelector('[aria-label="Pick Ledger date from a chart candle"]')
  await click(restoredPickerButton)
  await click(container.querySelector('[aria-label="Close Detail"]')); await click(button('Ledger'))
  assert.equal(chart.chartElement().dataset.ledgerPicking,undefined,'Closing Ledger removes its chart picker')
  assert.equal([...timers.values()].some(t => t.fn.name==='pollLedger'),false)
  const heatmapRange = { ...logicalRange }, heatmapDrawings = localStorage.getItem('fyodor.chart-drawings.v1')
  localStorage.setItem(`fyodor.heatmap.v1:${broker}`,JSON.stringify({rows:[...['EUR','GBP','AUD','NZD','USD','CAD','CHF','JPY'].map(currency=>`basket:${currency}`),'symbol:EURUSD','symbol:TEST1']}))
  reset(); await click(button('Heatmap')); await flush()
  assert.ok(container.querySelector('[aria-label="Heatmap"]'))
  assert.ok(container.querySelector('[aria-label="Resize Heatmap dock"]'))
  assert.ok(container.querySelector('[data-heatmap-cell^="symbol:EURUSD:"]'))
  assertQuiet('Opening heatmap history')
  const beforeCopyRangeRequests = requests.length
  reset(); await click(button('Copy range')); await flush()
  const copyEnd = container.querySelector('[aria-label="Copy through date"]').value
  await change(container.querySelector('[aria-label="Copy from date"]'), new Date(Date.parse(copyEnd) - 2 * 86400_000).toISOString().slice(0, 10)); await flush()
  assertQuiet('Selecting copy dates', true)
  assert.equal(counters.heatmapBuild ?? 0, 0, 'Copy date selection performs no price or basket calculations')
  assert.equal(requests.length, beforeCopyRangeRequests, 'Copy date selection uses loaded history')
  assert.deepEqual(logicalRange, heatmapRange)
  await click(button('Clear range')); await flush()
  const beforeWildcardHistory = requests.filter(url => url === '/storage-api/heatmap/history').length
  reset(); await click(button('Manage Wildcards')); await flush()
  assertQuiet('Opening Wildcards editor', true)
  await click([...container.querySelectorAll('[role="dialog"] button')].find(node => node.textContent === 'Close')); await flush()
  const wildcardViewport = container.querySelector('.heatmap-viewport')
  wildcardViewport.scrollTop = 100000
  await React.act(async () => wildcardViewport.dispatchEvent(new dom.Event('scroll'))); await flush()
  // happy-dom does not clamp native scrolling; use the final virtual rows.
  const heatmapGrid = container.querySelector('.heatmap-tape').style.gridTemplateRows
  wildcardViewport.scrollTop = 42 + Number(/repeat\((\d+),/.exec(heatmapGrid)[1]) * 30 - 100
  await React.act(async () => wildcardViewport.dispatchEvent(new dom.Event('scroll'))); await flush()
  reset(); await click(button('+ Add wildcard')); await flush()
  await change(container.querySelector('[aria-label="Wildcard title"]'), 'Assembled catalyst')
  await change(container.querySelector('[aria-label="Wildcard details"]'), 'First paragraph.\n\nSecond paragraph.')
  await click([...container.querySelectorAll('[role="dialog"] button')].find(node => node.textContent === 'Save')); await flush()
  assert.equal(wildcardFixture.items[0].title, 'Assembled catalyst')
  assertQuiet('Saving Wildcards notes', true)
  assert.equal(counters.heatmapBuild ?? 0, 0, 'Saving manual notes does no price or basket calculations')
  assert.equal(requests.filter(url => url === '/storage-api/heatmap/history').length, beforeWildcardHistory)
  assert.deepEqual(logicalRange, heatmapRange)
  assert.equal(localStorage.getItem('fyodor.chart-drawings.v1'), heatmapDrawings)
  wildcardViewport.scrollTop = 0
  await React.act(async () => wildcardViewport.dispatchEvent(new dom.Event('scroll'))); await flush()
  const heatmapViewport = container.querySelector('.heatmap-viewport'), heatmapDate = container.querySelector('[aria-label="Heatmap date"]').value
  const beforeHeatmapScroll = requests.length
  reset()
  heatmapViewport.scrollLeft = 200
  await React.act(async () => { for (let i = 0; i < 100; i++) heatmapViewport.dispatchEvent(new dom.Event('scroll')) })
  assert.equal(frames.size, 1, 'Heatmap scroll bursts queue one frame in the assembled terminal')
  await flush()
  assertQuiet('Browsing heatmap history', true)
  assert.equal(counters.heatmapBuild ?? 0, 0, 'Browsing never recalculates return history')
  assert.equal(requests.length, beforeHeatmapScroll)
  assert.equal(container.querySelector('[aria-label="Heatmap date"]').value, heatmapDate)
  const heatmapCaptures = new Set()
  heatmapViewport.setPointerCapture = id => heatmapCaptures.add(id)
  heatmapViewport.hasPointerCapture = id => heatmapCaptures.has(id)
  heatmapViewport.releasePointerCapture = id => heatmapCaptures.delete(id)
  const heatmapGesture = (type, x, y) => React.act(async () => props(heatmapViewport)[type]({
    button: 0, isPrimary: true, pointerId: 92, clientX: x, clientY: y, target: heatmapViewport, currentTarget: heatmapViewport, preventDefault() {} }))
  reset()
  await heatmapGesture('onPointerDown', 500, 100)
  await React.act(async () => { for (let i = 0; i < 100; i++) props(heatmapViewport).onPointerMove({
    pointerId: 92, clientX: 500 - i, clientY: 100 - i, currentTarget: heatmapViewport, preventDefault() {} }) })
  assert.equal(frames.size, 1, 'Both drag axes share one frame in the assembled terminal')
  await flush()
  assert.equal(heatmapViewport.scrollLeft, 299)
  assert.equal(heatmapViewport.scrollTop, 99)
  await heatmapGesture('onPointerUp', 401, 1)
  assert.equal(heatmapCaptures.size, 0)
  assertQuiet('Dragging heatmap dates and rows', true)
  assert.equal(counters.heatmapBuild ?? 0, 0)
  assert.equal(requests.length, beforeHeatmapScroll)
  assert.equal(container.querySelector('[aria-label="Heatmap date"]').value, heatmapDate)
  reset(); await click(button('Weekly')); await flush()
  assertQuiet('Weekly heatmap view', true)
  assert.equal(requests.length, beforeHeatmapScroll, 'Weekly uses the same history response')
  reset(); await tick('pollHeatmap', 20000); await flush()
  assertQuiet('Heatmap poll', true)
  assert.equal(counters.heatmapBuild ?? 0, 0, 'Unchanged history retains its calculation identity')
  assert.deepEqual(logicalRange, heatmapRange)
  assert.equal(localStorage.getItem('fyodor.chart-drawings.v1'), heatmapDrawings)
  const savedHeatmapView = { left: heatmapViewport.scrollLeft, top: heatmapViewport.scrollTop }
  await click(button('Heatmap')); await flush()
  assert.equal([...timers.values()].some(t => t.fn.name === 'pollHeatmap'), false, 'Closing the last Heatmap view stops its data poll')
  assert.equal(container.querySelector('.heatmap-viewport'), null, 'Closed heatmap removes its visual viewport')
  assert.equal(container.querySelector('.bottom-dock').hidden, true)
  await click(button('Ledger')); await flush()
  assert.ok(container.querySelector('.ledger-viewport'))
  assert.equal(container.querySelector('.heatmap-viewport'), null)
  const beforeReopenHeatmap = requests.filter(url => url === '/storage-api/heatmap/history').length
  await click(button('Heatmap')); await flush()
  assert.equal(requests.filter(url => url === '/storage-api/heatmap/history').length, beforeReopenHeatmap, 'Switching from another dock reuses the warmed history')
  assert.equal(container.querySelector('.heatmap-viewport').scrollLeft, savedHeatmapView.left)
  assert.equal(container.querySelector('.heatmap-viewport').scrollTop, savedHeatmapView.top)
  await click(button('Heatmap')); await flush()
  const rankingWindow = {...logicalRange}, rankingRequests = requests.filter(url=>url.startsWith('/storage-api/heatmap/history')).length
  reset(); await click(container.querySelector('[aria-label="Show Heatmap Ranking"]')); await flush()
  assert.ok(container.querySelector('#heatmap-ranking-panel .heatmap-ranking'))
  assert.equal(container.querySelector('#heatmap-ranking-panel .heatmap-toolbar'),null,'Standalone ranking omits the duplicated bottom-dock controls')
  assert.equal(container.querySelector('.heatmap-viewport'),null,'Standalone ranking never mounts a hidden timeline')
  assert.equal(requests.filter(url=>url.startsWith('/storage-api/heatmap/history')).length,rankingRequests,'The ranking reuses the warmed heatmap request')
  assert.deepEqual(logicalRange,rankingWindow)
  assertQuiet('Standalone Heatmap ranking')
  await React.act(async()=>container.querySelector('#heatmap-ranking-panel .heatmap-ranking').dispatchEvent(new dom.KeyboardEvent('keydown',{key:'Escape',bubbles:true})))
  assert.equal(container.querySelector('#heatmap-ranking-panel'),null,'Escape closes portal-rendered ranking content')
  await click(container.querySelector('[aria-label="Show Heatmap Ranking"]')); await flush()
  await click(container.querySelector('[aria-label="Show Detail"]')); await flush()
  assert.equal(container.querySelector('#heatmap-ranking-panel'),null,'Detail and ranking use the shared right panel')
  await click(container.querySelector('[aria-label="Hide Detail"]')); await flush()

  const dailyRange = () => container.querySelector('#daily-range-panel')
  const cashCells = () => [...dailyRange().querySelectorAll('td')]
  const rangeRequest = () => new URL(requests.filter(url => url.startsWith('/api/v1/daily-range?')).at(-1), 'http://localhost').searchParams
  await click(container.querySelector('[aria-label="Show Heatmap Ranking"]'))
  await click(container.querySelector('[aria-label="Show Daily Range"]')); await flush()
  assert.equal(container.querySelector('#heatmap-ranking-panel'), null)
  assert.equal(container.querySelector('[aria-label="Hide Daily Range"]').getAttribute('aria-expanded'), 'true')
  assert.deepEqual(cashCells().map(cell => cell.dataset.state), ['up', 'down', undefined, 'live', undefined])
  assert.deepEqual(cashCells().map(cell => cell.textContent), ['$256.00', '$600.00', '—', '$750.00', '—'])
  assert.equal(rangeRequest().get('symbol'), container.querySelector('.market-title-row h1').textContent)
  await change(dailyRange().querySelector('input'), '0.25')
  assert.equal(cashCells()[0].textContent, '$64.00')
  const currentWeek = Number(rangeRequest().get('week_start'))
  await click(dailyRange().querySelector('[aria-label="Previous week"]'))
  assert.equal(Number(rangeRequest().get('week_start')), currentWeek - 7 * 86400)
  assert.equal(cashCells()[3].dataset.state, 'up', 'A past Thursday uses its candle direction')
  await click(dailyRange().querySelector('[aria-label="Next week"]'))
  assert.equal(cashCells()[3].dataset.state, 'live')
  await React.act(async () => dailyRange().querySelector('button').dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.equal(dailyRange(), null)
  assert.equal(document.activeElement.getAttribute('aria-label'), 'Show Daily Range')

  const rankingButton = container.querySelector('[aria-label="Show Heatmap Ranking"]')
  assert.equal(rankingButton.nextElementSibling.getAttribute('aria-label'), 'Show News Flow', 'News button is immediately right of Heatmap Ranking')
  reset(); await click(container.querySelector('[aria-label="Show News Flow"]')); await flush()
  assert.ok(container.querySelector('#news-flow-panel'))
  assert.match(container.querySelector('#news-flow-panel').textContent, /Reuters headline/)
  assert.equal(container.querySelector('#currency-detail-panel'), null)
  assertQuiet('Opening News Flow')
  const newsClassification = container.querySelector('#news-flow-panel [aria-label="Headline classification"]')
  assert.ok(newsClassification.closest('.news-tools'))
  const tiers = [...newsClassification.querySelectorAll('input[type="checkbox"]')]
  assert.deepEqual(tiers.map(input => input.getAttribute('aria-label')),
    ['Show Priority 1 headlines', 'Show Priority 2 headlines', 'Show Excluded headlines'])
  assert.equal(newsClassification.closest('.news-tools').querySelector('button').getAttribute('aria-label'), 'Search news')
  assert.equal(container.querySelector('[aria-label="Search news"]').nextElementSibling.contains(container.querySelector('[aria-label="Headline alarms"]')), true)
  assert.equal(container.querySelector('[aria-label="Headline alarms"]').parentElement.nextElementSibling.contains(container.querySelector('[aria-label="Select news providers"]')), true)
  assert.equal(container.querySelector('[aria-label="Select news providers"]').parentElement.nextElementSibling.contains(container.querySelector('[aria-label="News publication date"]')), true)
  await click(container.querySelector('[aria-label="Configure News Flow"]')); await flush()
  assert.equal(document.querySelector('#news-configuration').getAttribute('aria-modal'), 'true')
  assert.equal(container.hasAttribute('inert'), true)
  await React.act(async () => document.querySelector('#news-configuration').dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.equal(document.querySelector('#news-configuration'), null)
  assert.equal(container.hasAttribute('inert'), false)
  assert.ok(container.querySelector('#news-flow-panel'), 'Escape dismisses the modal without closing News Flow')
  await click(container.querySelector('[aria-label="Show Heatmap Ranking"]')); await flush()
  assert.equal(container.querySelector('#news-flow-panel'), null, 'Ranking replaces News Flow in the right panel')
  await click(container.querySelector('[aria-label="Show News Flow"]')); await flush()
  assert.equal(container.querySelector('#heatmap-ranking-panel'), null, 'News Flow replaces ranking')
  await React.act(async () => container.querySelector('#news-flow-panel').dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.equal(container.querySelector('#news-flow-panel'), null)

  await click(container.querySelector('[aria-label="Show Heatmap Ranking"]')); await flush()
  assert.equal(container.querySelector('#heatmap-ranking-panel [aria-label="Open news for selected heatmap date"]'),null,'The light ranking omits the news action')
  await click(button('Heatmap')); await flush()
  await click([...container.querySelectorAll('[aria-label="Heatmap"] button')].find(node => node.textContent === 'Daily')); await flush()
  const researchDate = container.querySelector('[aria-label="Heatmap"] [aria-label="Heatmap date"]').value
  await click(container.querySelector('[aria-label="Close Heatmap Ranking"]')); await flush()
  const expectedSession = await server.ssrLoadModule('./src/news-flow/date-range.ts').then(module => module.heatmapNewsSelection(researchDate, { brokerId: broker, brokerOffsetSeconds: 10800 }))
  const priceRequestsBeforeNews = requests.filter(url => url === '/storage-api/heatmap/history').length
  await click(container.querySelector('[aria-label="Heatmap"] .heatmap-utilities summary'))
  reset(); await click(container.querySelector('[aria-label="Heatmap"] .heatmap-utilities [aria-label="Open news for selected heatmap date"]')); await flush()
  assert.ok(container.querySelector('#news-flow-panel'), 'Heatmap action opens the combined feed')
  assert.equal(container.querySelector('#heatmap-ranking-panel'), null, 'The action replaces ranking in the shared right panel')
  assert.equal(container.querySelector('[aria-label="News publication date"]').value, researchDate)
  const selectedNewsQuery = new URL(requests.findLast(url => url.startsWith('/storage-api/news-flow/items')), 'http://localhost').searchParams
  assert.equal(Number(selectedNewsQuery.get('start')), expectedSession.start)
  assert.equal(Number(selectedNewsQuery.get('end')), expectedSession.end)
  assert.equal(requests.filter(url => url === '/storage-api/heatmap/history').length, priceRequestsBeforeNews)
  assertQuiet('Opening historical news from Heatmap')
  await click(container.querySelector('[aria-label="Close News Flow"]')); await flush()
  await click(button('Heatmap')); await flush()

  assert.deepEqual(logicalRange, heatmapRange)
  await click(container.querySelector('[aria-label="Show Heatmap Ranking"]')); await flush()
  if (container.querySelector('[aria-label="Show Market Watch"]')) await click(container.querySelector('[aria-label="Show Market Watch"]'))
  await change(container.querySelector('[aria-label="Symbol category filter"]'),'favourites')
  await click(button('Price Alerts'))
  await click(container.querySelector('[aria-label="Collapse Market Watch"]'))
  const beforeCurrencyNavigation=requests.filter(url=>url==='/storage-api/heatmap/history').length
  const chartBeforeCurrencyNavigation=container.querySelector('.chart-workspace').getAttribute('aria-label')
  reset();await click(container.querySelector('#heatmap-ranking-panel [aria-label="Search Market Watch for USD"]'));await flush()
  assert.equal(container.querySelector('.left-dock').hidden,false,'Synthetic blocks reopen Market Watch')
  assert.equal(button('Market Watch').getAttribute('aria-pressed'),'true','Synthetic navigation selects the Market Watch tab')
  assert.equal(container.querySelector('[aria-label="Search symbols"]').value,'USD')
  assert.equal(container.querySelector('[aria-label="Symbol category filter"]').value,'all')
  assert.equal(container.querySelector('.chart-workspace').getAttribute('aria-label'),chartBeforeCurrencyNavigation,'Synthetic navigation does not choose an arbitrary pair')
  assert.equal(requests.filter(url=>url==='/storage-api/heatmap/history').length,beforeCurrencyNavigation)
  for(const key of ['chartRender','setData','update','rsiCandle','workerPosts'])
    assert.equal(counters[key]??0,0,`Currency search does not perform chart work: ${key}`)
  const chartDestination=chartBeforeCurrencyNavigation==='EURUSD chart workspace'?'TEST1':'EURUSD'
  await click(container.querySelector(`#heatmap-ranking-panel [aria-label="Open chart for ${chartDestination}"]`))
  while(pending.get('ohlc')?.length)await reply('ohlc')
  await flush()
  assert.ok(container.querySelector(`[aria-label="${chartDestination} chart workspace"]`),'Instrument blocks open the exact instrument chart')
  assert.ok(container.querySelector('#heatmap-ranking-panel'),'Chart navigation keeps the light ranking open')
  quotes = [...quotes, { ...quotes[0], symbol: 'GBPX', description: 'Synthetic GBP index', synthetic: true }]
  await tick('poll', 2500); await reply('watch'); await flush()
  await change(container.querySelector('[aria-label="Search symbols"]'), 'GBPX')
  await switchSymbol('GBPX')
  assert.equal(container.querySelector('.market-title-row h1').textContent, 'GBPX')
  assert.equal(container.querySelectorAll('.active-market p').length, 1, 'Synthetic symbols use the same compact header')
  await click(container.querySelector('[aria-label="Show Volume Profile"]'))
  await click(profileModeButton('Automatic'))
  await React.act(async () => scale.setVisibleLogicalRange({ from: plotted.length - 6, to: plotted.length }))
  await tick('load', 175); await flush()
  assert.ok(profileRequests().some(url => url.includes('symbol=GBPX')), 'Custom indices request volume profiles')
  assert.match(profileControls().textContent, /POC/)
  await click(container.querySelector('[aria-label="Hide Volume Profile"]'))
  const regularVolumeMode = JSON.parse(localStorage.getItem('fyodor.indicators.volume.v1')).mode
  await click(container.querySelector('[aria-label="Volume settings"]'))
  assert.match(container.querySelector('[role="dialog"]').textContent, /Bid moves of the synthetic basket/)
  assert.equal(container.querySelector('[role="dialog"] select'), null, 'Synthetic settings show the applicable mode')
  await click([...container.querySelectorAll('[role="dialog"] [role="tab"]')].find(node => node.textContent === 'Style'))
  assert.equal(container.querySelectorAll('[role="dialog"] input[type="color"]').length, 8)
  for (const [label, color] of [['Total Ticks', '#123456'], ['Delta Line', '#654321'],
    ['Red candle divergence', '#112233'], ['Green candle divergence', '#445566']]) {
    await React.act(async () => props(volumeCheckbox(label)).onChange({ target: { value: color } }))
  }
  await changeCheckbox('Show Delta dots', true)
  await changeCheckbox('Show Total Ticks dots', false)
  await click([...container.querySelectorAll('[role="dialog"] button')].find(node => node.textContent === 'OK'))
  const savedVolume = JSON.parse(localStorage.getItem('fyodor.indicators.volume.v1'))
  assert.equal(savedVolume.mode, regularVolumeMode)
  assert.deepEqual([savedVolume.totalTicksColor, savedVolume.tickDeltaColor, savedVolume.redCandleDivergenceColor,
    savedVolume.greenCandleDivergenceColor], ['#123456', '#654321', '#112233', '#445566'])
  assert.equal(savedVolume.tickDeltaDotsVisible, true)
  assert.equal(savedVolume.totalTicksDotsVisible, false)
  await click(container.querySelector('[aria-label="Show Volume"]')); await flush()
  assert.match(candleVolume().textContent, /Upticks62Downticks38/)
  assert.ok(requests.some(url => url.startsWith('/api/v1/candle-tick-history?symbol=GBPX')))
  const primaryCanvas = container.querySelector('.market-chart-canvas')
  const primaryTimeframe = container.querySelector('.timeframe-selector .active').textContent
  const layoutButton = container.querySelector('[aria-label="Chart layout"]')
  await click(layoutButton); await click(button('Double'))
  assert.equal(container.querySelector('.chart-grid').dataset.layout, '2')
  assert.equal(container.querySelectorAll('.chart-empty-pane').length, 1)
  await click(container.querySelector('.chart-empty-pane button'))
  await click([...container.querySelectorAll('.chart-symbol-options button')].find(node => node.querySelector('strong').textContent === 'EURUSD'))
  assert.equal(container.querySelectorAll('.chart-frame').length, 2)
  assert.equal(container.querySelector('.market-title-row h1').textContent, 'EURUSD')
  assert.equal(container.querySelector('.market-chart-canvas'), primaryCanvas, 'Adding a second chart keeps the first chart instance')
  assert.ok(requests.some(url => url.startsWith('/api/v1/chart/candles?symbol=EURUSD') && url.includes('pane=2') && url.includes('focused=true')),
    'An active pinned pane uses the focused bridge priority')
  await click(container.querySelector('[aria-label="Show Volume Profile"]'))
  const vpToolbars = [...container.querySelectorAll('.chart-frame .market-chart-vp-toolbar')]
  assert.equal(vpToolbars.length, 2, 'Each visible pane has a VP toolbar')
  const rowSliders = vpToolbars.map(toolbar => toolbar.querySelector('[aria-label="Row resolution"]'))
  for (const slider of rowSliders) {
    assert.ok(slider)
    assert.match(slider.closest('.volume-profile-readout').textContent, /ROW RES\s*48\s*\|\s*BOX SIZE/)
  }
  await React.act(async () => props(rowSliders[0]).onChange({ currentTarget: { valueAsNumber: 2 } }))
  assert.deepEqual(rowSliders.map(slider => slider.getAttribute('aria-valuetext')), ['192 target rows', '192 target rows'])
  assert.equal(savedProfileSettings().rowResolution, 192)
  await React.act(async () => props(rowSliders[0]).onChange({ currentTarget: { valueAsNumber: 0 } }))
  const firstPanePocSound = vpToolbars[0].querySelector('[aria-label="Sound on Volume Profile POC change"]')
  await click(firstPanePocSound)
  assert.deepEqual(savedGroups().groups[0].charts.tabs.map(tab => tab.soundOnVpPocChange), [true, undefined])
  await click(firstPanePocSound)
  await click(container.querySelector('[aria-label="Hide Volume Profile"]'))
  const suffixInput = () => container.querySelector('[aria-label="Symbol label suffix"]')
  const chartLabels = () => [...container.querySelectorAll('.chart-watermark strong')].map(node => node.textContent)
  await pointer(button('Settings'), 'pointerdown', 0, 0)
  await click(button('Settings'))
  assert.equal(container.querySelector('.chart-frame[data-focused="true"]'), null, 'Opening Settings leaves the chart outlines clear')
  assert.match(suffixInput().closest('label').textContent, /Pane 2 · EURUSD/)
  await change(suffixInput(), 'OIL ')
  assert.equal(suffixInput().value, 'OIL ', 'Typing a space does not remove it from the input')
  const groupOneSuffix = 'OIL IMPORTER'
  const otherPaneLabel = chartLabels()[0]
  await change(suffixInput(), groupOneSuffix)
  assert.deepEqual(chartLabels(), [otherPaneLabel, `EURUSD | ${groupOneSuffix}`], 'The suffix only changes the selected chart label')
  await change(suffixInput(), '')
  assert.deepEqual(chartLabels(), [otherPaneLabel, 'EURUSD'], 'Clearing the suffix restores the symbol label')
  await change(suffixInput(), groupOneSuffix)
  await closeChartSettings()
  await pointer(container.querySelectorAll('.chart-frame')[1], 'pointerdown', 0, 0)
  const alternateTimeframe = primaryTimeframe === 'M15' ? 'H1' : 'M15'
  await click([...container.querySelectorAll('.timeframe-selector button')].find(node => node.textContent === alternateTimeframe))
  while (pending.get('pinned')?.length) await reply('pinned')
  assert.equal(chartLabels()[1], `EURUSD | ${groupOneSuffix}`, 'Changing timeframe preserves the suffix')
  const groupButtons = () => [...container.querySelectorAll('.chart-tab-focus')]
  const groupCharts = () => [...container.querySelectorAll('.chart-layout-pane button:first-child')]
  assert.equal(groupButtons().length, 1, 'The top strip shows groups rather than their individual charts')
  await click(layoutButton)
  assert.deepEqual(groupCharts().map(node => node.querySelector('small').textContent), [primaryTimeframe, alternateTimeframe])
  await click(layoutButton)
  const focusedFrame = () => container.querySelector('.chart-frame[data-focused="true"]')
  const pinnedFrame = focusedFrame()
  assert.ok(pinnedFrame)
  assert.equal(syncTimeButton.disabled, false)
  await pointer(container.querySelector('.market-title-row h1'), 'pointerdown', 0, 0)
  assert.equal(focusedFrame(), null, 'Clicking outside clears all pane outlines')
  assert.equal(container.querySelector('.chart-tab[data-focused="true"]'), null, 'Clicking outside clears the tab focus outline as well')
  assert.equal(syncTimeButton.disabled, true, 'Sync needs a focused source chart')
  assert.equal(container.querySelector('.timeframe-selector .active').textContent, alternateTimeframe, 'The selected chart still owns the header controls')
  await pointer(pinnedFrame, 'pointerdown', 0, 0)
  assert.equal(focusedFrame(), pinnedFrame, 'Clicking the selected pane restores its outline')
  const setVisibleRange = scale.setVisibleLogicalRange
  const syncedRanges = []
  scale.setVisibleLogicalRange = next => { syncedRanges.push(next); setVisibleRange(next) }
  try {
    await pointer(syncTimeButton.querySelector('path'), 'pointerdown', 0, 0)
    await click(syncTimeButton)
    assert.deepEqual(savedGroups().groups[0].charts.tabs.map(tab => tab.timeframe), [alternateTimeframe, alternateTimeframe], 'Matching copies the source timeframe into the other visible chart')
    while (pending.get('ohlc')?.length) await reply('ohlc')
    assert.ok(syncedRanges.length, 'Matching applies the copied dates after the peer loads its timeframe')
    assert.equal(focusedFrame(), pinnedFrame, 'The sync control keeps the source pane selected')
  } finally { scale.setVisibleLogicalRange = setVisibleRange }
  await pointer(scrollTickButton.querySelector('path'), 'pointerdown', 0, 0)
  await click(scrollTickButton)
  assert.equal(scrollTickButton.getAttribute('aria-label'), 'Scroll chart to end of tick · Horizontal only')
  assert.equal(focusedFrame(), pinnedFrame, 'The scroll toggle keeps the source pane selected')
  assert.deepEqual(savedGroups().groups[0].charts.tabs.map(tab => tab.chartFollowMode), ['off', 'horizontal'], 'Only the selected chart changes follow mode')
  await click(container.querySelector('[aria-label="Horizontal Price Alert"]'))
  const pinnedDrawingSvg = container.querySelector('.chart-frame[data-focused="true"] .chart-drawing-overlay')
  await pointer(pinnedDrawingSvg, 'pointerdown', 320, pinnedDrawingSvg.getBoundingClientRect().top + 1.31 * 100 + priceShift)
  await flush()
  const pinnedAlertLine = alertLineAt(1.31)
  assert.ok(pinnedAlertLine, 'Focused pinned chart draws the native dashed alert line')
  assert.ok(container.querySelector('.price-alert-handle'))
  await pointer(container.querySelector('.chart-frame'), 'pointerdown', 0, 0); await flush()
  assert.equal(container.querySelectorAll('.timeframe-selector').length, 1)
  assert.equal(container.querySelector('.timeframe-selector .active').textContent, alternateTimeframe)
  assert.equal(scrollTickButton.getAttribute('aria-label'), 'Scroll chart to end of tick · Off', 'The button follows the selected pane')
  assert.equal(container.querySelector('.market-title-row h1').textContent, 'GBPX')
  await click([...container.querySelectorAll('.timeframe-selector button')].find(node => node.textContent === primaryTimeframe))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  await click(layoutButton); await click(button('Quad'))
  assert.equal(container.querySelectorAll('.chart-empty-pane').length, 2)
  assert.ok(container.querySelector('.chart-drawing-overlay[data-readonly="true"] [data-drawing-id="drawing"]'), 'Passive quad pane keeps saved drawings')
  assert.ok(tradeLines.has(pinnedAlertLine), 'The dashed line survives focus changes on the same chart')
  assert.equal(container.querySelector('.price-alert-handle'), null, 'Passive price alerts have no editing handles')
  await pointer(pinnedFrame, 'pointerdown', 0, 0); await click(layoutButton); await click(button('Single'))
  assert.equal(container.querySelectorAll('.chart-frame').length, 1)
  assert.equal(container.querySelector('.market-title-row h1').textContent, 'EURUSD')
  assert.equal(container.querySelector('.timeframe-selector .active').textContent, alternateTimeframe)
  await click(layoutButton)
  assert.equal(groupCharts().length, 2, 'A hidden chart remains available from the layout menu')
  await click(groupCharts().find(node => node.textContent.startsWith('GBPX')))
  assert.equal(container.querySelector('.market-title-row h1').textContent, 'GBPX')
  await click(layoutButton)
  await click(groupCharts().find(node => node.textContent.startsWith('EURUSD')))

  const firstGroupCharts = savedGroups().groups[0].charts
  await click(container.querySelector('[aria-label="Add chart group"]'))
  assert.equal(groupButtons().length, 2)
  assert.equal(container.querySelector('.chart-grid').dataset.layout, '4')
  assert.equal(container.querySelectorAll('.chart-empty-pane').length, 4)
  assert.equal(container.querySelector('.chart-frame, .chart-symbol-popover'), null, 'Adding a group opens four empty panes')
  assert.equal(container.querySelector('.market-title-row h1').textContent, 'No chart selected')
  assert.deepEqual(savedGroups().groups[0].charts, firstGroupCharts)

  const editGroupName = async (index = 1) => {
    const tab = groupButtons()[index]
    for (const detail of [1, 2]) {
      await React.act(async () => tab.dispatchEvent(new dom.MouseEvent('click', { bubbles: true, detail })))
    }
    await React.act(async () => tab.dispatchEvent(new dom.MouseEvent('dblclick', { bubbles: true, detail: 2 })))
    assert.equal(container.querySelector('.chart-group-popover'), null, 'Double-clicking leaves only the rename field open')
  }
  const groupName = () => container.querySelector('[aria-label="Group name"]')
  const pressGroupKey = key => React.act(async () => groupName().dispatchEvent(new dom.KeyboardEvent('keydown', { key, bubbles: true })))
  await editGroupName()
  await change(groupName(), '  Yen crosses  ')
  await pressGroupKey('Enter')
  assert.equal(groupButtons()[1].textContent.trim(), 'Yen crosses')
  await editGroupName()
  await change(groupName(), 'Discard this')
  await pressGroupKey('Escape')
  assert.equal(groupButtons()[1].textContent.trim(), 'Yen crosses')

  await click(container.querySelector('.chart-empty-pane button'))
  await click([...container.querySelectorAll('.chart-symbol-options button')].find(node => node.querySelector('strong').textContent === 'TEST1'))
  while (pending.get('ohlc')?.length) await reply('ohlc')
  assert.equal(container.querySelector('.market-title-row h1').textContent, 'TEST1')
  assert.equal(container.querySelectorAll('.chart-empty-pane').length, 3)
  assert.deepEqual(savedGroups().groups[0].charts, firstGroupCharts, 'Adding to the second group leaves the first group intact')
  await click(button('Settings'))
  assert.equal(suffixInput().value, '', 'A new chart in another group starts blank')
  await change(suffixInput(), 'SECOND GROUP')
  await closeChartSettings()
  assert.equal(container.querySelector('.chart-group-delete'), null, 'The group delete button only appears while renaming')
  await click(layoutButton); await click(button('Five'))
  assert.equal(container.querySelector('.chart-grid').dataset.layout, '5')
  assert.equal(container.querySelectorAll('.chart-empty-pane').length, 4)
  await click(layoutButton); await click(button('Six'))
  assert.equal(container.querySelector('.chart-grid').dataset.layout, '6')
  for (const symbol of ['TEST2', 'TEST3', 'TEST4', 'TEST5', 'TEST6']) {
    await click(container.querySelector('.chart-empty-pane button'))
    await click([...container.querySelectorAll('.chart-symbol-options button')].find(node => node.querySelector('strong').textContent === symbol))
    while (pending.get('pinned')?.length) await reply('pinned')
  }
  assert.equal(container.querySelectorAll('.chart-frame').length, 6)
  for (const [id, symbol] of [[5, 'TEST5'], [6, 'TEST6']]) {
    assert.ok(requests.some(url => url.startsWith(`/api/v1/chart/candles?symbol=${symbol}&`) && url.includes(`pane=${id}&`) && url.includes('focused=true')),
      `Pane ${id} reads candles through the focused bridge route`)
  }
  assert.equal(container.querySelector('.market-title-row h1').textContent, 'TEST6')
  await pointer(container.querySelector('.chart-frame'), 'pointerdown', 0, 0)
  while (pending.get('ohlc')?.length) await reply('ohlc')
  await click(groupButtons()[1])
  assert.ok(container.querySelector('.chart-group-popover'), 'Clicking the selected group opens its chart list')
  await click(groupButtons()[0])
  while (pending.get('pinned')?.length) await reply('pinned')
  assert.equal(container.querySelector('.chart-grid').dataset.layout, '1')
  assert.equal(container.querySelector('.market-title-row h1').textContent, 'EURUSD')
  assert.equal(container.querySelector('.timeframe-selector .active').textContent, alternateTimeframe)
  assert.equal(container.querySelector('.chart-group-popover'), null, 'Switching groups closes the old list without opening another')
  await click(groupButtons()[0])
  assert.equal(container.querySelectorAll('.chart-group-popover .chart-layout-pane').length, 2, 'Clicking the selected group shows all charts, including a hidden pane')
  await click(groupButtons()[0])
  assert.equal(container.querySelector('.chart-group-popover'), null, 'Clicking the open group collapses its chart list')

  const dragGroup = async (index, clientX) => {
    const tabs = groupButtons()
    tabs.forEach((tab, i) => { tab.parentElement.getBoundingClientRect = () => ({ left: i * 100, width: 80 }) })
    const data = new dom.DataTransfer()
    const drag = type => {
      const event = new dom.DragEvent(type, { bubbles: true, cancelable: true })
      Object.defineProperties(event, { dataTransfer: { value: data }, clientX: { value: clientX } })
      return event
    }
    await React.act(async () => {
      tabs[index].dispatchEvent(drag('dragstart'))
      const strip = container.querySelector('.chart-tab-strip')
      strip.dispatchEvent(drag('dragover'))
      strip.dispatchEvent(drag('drop'))
      tabs[index].dispatchEvent(drag('dragend'))
    })
  }
  await dragGroup(0, 190)
  assert.deepEqual(groupButtons().map(node => node.textContent.trim()), ['Yen crosses', 'Group 1'], 'Dragging right moves the first group to the end')
  await dragGroup(1, 10)
  assert.deepEqual(groupButtons().map(node => node.textContent.trim()), ['Group 1', 'Yen crosses'], 'Dragging left moves the last group to the front')
  await dragGroup(0, 190)
  assert.equal(savedGroups().activeGroupId, 1, 'Reordering leaves the active group selected')
  assert.deepEqual(savedGroups().groups.find(group => group.id === 1).charts, firstGroupCharts)
  const { changeChartGroups, readChartGroups } = await server.ssrLoadModule('./src/market-data/candlestick-chart/chart-tabs.ts')
  const chartGroupsKey = 'fyodor.chart-groups.v1'
  const savedFollowModes = localStorage.getItem(chartGroupsKey)
  const previousFollowModes = savedGroups()
  const [legacyFollowTab, modernFollowTab] = previousFollowModes.groups.find(group => group.id === 1).charts.tabs
  delete legacyFollowTab.chartFollowMode
  legacyFollowTab.scrollOnNewCandle = true
  modernFollowTab.scrollOnNewCandle = true
  try {
    localStorage.setItem(chartGroupsKey, JSON.stringify(previousFollowModes))
    const tabs = readChartGroups().groups.find(group => group.id === 1).charts.tabs
    assert.deepEqual(tabs.map(tab => tab.chartFollowMode), ['both', 'horizontal'], 'Legacy On becomes Both and an explicit mode wins')
    assert.ok(tabs.every(tab => !Object.hasOwn(tab, 'scrollOnNewCandle')))
  } finally { localStorage.setItem(chartGroupsKey, savedFollowModes) }
  const differentSymbol = changeChartGroups(savedGroups(), { type: 'select', symbol: 'AUDCAD' })
  const replacedChart = differentSymbol.groups.find(group => group.id === 1).charts.tabs.find(tab => tab.symbol === 'AUDCAD')
  assert.equal(replacedChart.labelSuffix, undefined, 'Switching the underlying symbol starts with a blank suffix')
  const groupWithSix = changeChartGroups(savedGroups(), { type: 'select-group', id: 2 })
  assert.equal(groupWithSix.groups.find(group => group.id === 2).charts.tabs.length, 6)
  assert.equal(changeChartGroups(groupWithSix, { type: 'add', symbol: 'AUDUSD' }), groupWithSix, 'A group holds at most six charts')
  assert.equal(changeChartGroups(groupWithSix, { type: 'add-group' }).groups.length, 3, 'A full group can still open another group')
  const deleteInactive = changeChartGroups(savedGroups(), { type: 'delete-group', id: 2 })
  assert.equal(deleteInactive.activeGroupId, 1, 'Deleting an inactive group preserves the active group')
  assert.deepEqual(deleteInactive.groups[0].charts, firstGroupCharts)
  await click(button('Activity'))
  await click(button('Settings'))
  await expandDockSettings()
  await click(dockEye('Hide', 'Activity'))
  assert.ok(!dockButtons().includes('Activity'))
  await click(button('Close Activity dock'))
  assert.equal(container.querySelector('.bottom-dock').hidden, true, 'An open dock can still be closed after hiding its button')
  await click(dockEye('Hide', 'Settings'))
  await React.act(async () => root.render(null))
  assert.equal(indicatorSeries.size, 0); assert.equal(panes.length, 1)
  assert.equal(rangeListeners.size, 0); assert.equal(clickListeners.size, 0)
  assert.equal(counters.workerCreated ?? 0, 0)
  try {
    await React.act(async () => root.render(React.createElement(React.StrictMode, null,
      React.createElement(ActivityLogProvider, null, React.createElement(FyodorTerminalShell)))))
    assert.equal(container.querySelector('.chart-event-toggle').getAttribute('aria-label'), 'Event icons: Off', 'The saved mode is restored after remount')
    assert.equal(container.querySelector('[aria-label="Hide RSI"]').getAttribute('aria-pressed'), 'true', 'Shared RSI visibility is restored after StrictMode remount')
    assert.deepEqual(groupButtons().map(node => node.textContent.trim()), ['Yen crosses', 'Group 1'], 'Group names and order survive remount')
    assert.deepEqual(labelPosition(), ['840px', '310px'], 'Offsets beyond the old limits survive remount')
    assert.deepEqual(dockButtons(), customDockButtons.slice(0, -2), 'Dock button order and visibility survive remount')
    await click(chartSettingsGear())
    await expandDockSettings()
    await click(dockEye('Show', 'Activity'))
    await click(dockEye('Show', 'Settings'))
    assert.deepEqual(dockButtons(), customDockButtons, 'Restored dock buttons return to their assigned positions')
    assert.equal(logoSetting().checked, false, 'The hidden logo preference survives refresh')
    assert.ok(readmeCredit().querySelector('a'), 'Attribution remains accessible with the logo hidden')
    assert.equal(priceLineSwatch('Close line').value, '#9851c3')
    await selectPriceLineMode('spread')
    assert.deepEqual(priceLineSwatches().map(label => label.querySelector('input').value), ['#08735e', '#ac3a51'])
    await selectPriceLineMode('close')
    await closeChartSettings()
    assert.deepEqual(chartLabels(), [`EURUSD | ${groupOneSuffix}`], 'The active group restores the selected chart suffix after refresh')
    assert.equal(container.querySelector('.chart-scroll-tick-button').getAttribute('aria-label'),
      'Scroll chart to end of tick · Horizontal only', 'The follow mode survives refresh for its pane')
    await click(groupButtons()[0])
    assert.equal(container.querySelector('.market-title-row h1').textContent, 'TEST1')
    assert.deepEqual(chartLabels(), ['TEST1 | SECOND GROUP', 'TEST2', 'TEST3', 'TEST4', 'TEST5', 'TEST6'], 'Six saved charts and their labels restore after refresh')
    assert.equal(container.querySelector('.chart-grid').dataset.layout, '6')
    assert.equal(container.querySelector('.chart-group-popover'), null, 'A click on an inactive group only selects it')
    await click(groupButtons()[0])
    for (const close of [...container.querySelectorAll('.chart-group-popover .chart-layout-pane button:last-child')]) await click(close)
    assert.equal(container.querySelectorAll('.chart-empty-pane').length, 6, 'Closing the last chart leaves the group available')
    assert.match(container.querySelector('.chart-group-popover').textContent, /No charts in this group/)
    assert.deepEqual(savedGroups().groups.find(group => group.id === 1).charts, firstGroupCharts)

    const deleteDialog = () => container.querySelector('.chart-group-delete-dialog[open]')
    const openGroupDelete = async () => {
      const remove = container.querySelector('.chart-group-delete')
      await pointer(remove, 'pointerdown', 0, 0)
      await click(remove)
      assert.ok(deleteDialog())
    }
    await editGroupName(0)
    await change(groupName(), 'Unapplied name')
    await openGroupDelete()
    assert.match(deleteDialog().textContent, /Delete “Yen crosses”/)
    const beforeCancel = savedGroups()
    await click([...deleteDialog().querySelectorAll('button')].find(node => node.textContent === 'Cancel'))
    assert.equal(deleteDialog(), null)
    assert.equal(groupName().value, 'Unapplied name', 'Cancelling the dialog keeps the rename field open')
    assert.deepEqual(savedGroups(), beforeCancel, 'Cancelling does not delete or rename the group')
    await openGroupDelete()
    await click(deleteDialog().querySelector('.chart-group-confirm-delete'))
    assert.deepEqual(groupButtons().map(tab => tab.textContent), ['Group 1'])
    assert.equal(savedGroups().activeGroupId, 1, 'Deleting the active group selects its neighbor')
    assert.deepEqual(savedGroups().groups[0].charts, firstGroupCharts)
    await editGroupName(0)
    await openGroupDelete()
    assert.match(deleteDialog().textContent, /This removes 2 charts/)
    await click(deleteDialog().querySelector('.chart-group-confirm-delete'))
    const replacement = savedGroups()
    assert.equal(replacement.groups.length, 1)
    assert.deepEqual(replacement.groups[0].charts.tabs, [], 'Deleting the final group creates a fresh empty group')
    assert.equal(replacement.activeGroupId, replacement.groups[0].id)
    await verifyMsv2Actions()

    const beforeTechnicalEdit = readMaPreferences()
    await click(button('Technical'))
    await click(container.querySelector('.technical-dock-header button'))
    await React.act(async () => props(container.querySelector('[aria-label="Moving average period"]')).onChange({
      currentTarget: { value: '70' },
    }))
    await click(container.querySelector('.technical-dock button[type="submit"]'))
    assert.ok(container.querySelector('[aria-label="Remove EMA 70 column"]'))
    assert.equal(container.querySelector('.technical-dock [aria-label="EMA 50"]'), null)
    assert.deepEqual(readMaPreferences(), beforeTechnicalEdit, 'Technical columns and chart settings are independent')
    await click(container.querySelector('[aria-label="Remove EMA 70 column"]'))
    assert.equal(container.querySelector('.technical-dock [aria-label="EMA 70"]'), null)
    await click(button('Settings'))
    await click(button('Reset chart settings'))
    assert.equal(priceLineSwatch('Close line').value, '#6478ef')
    assert.equal(JSON.parse(localStorage.getItem('fyodor.chart-appearance.v1')).vpPreloadTimeout, 60, 'Chart reset leaves the Volume Profile timeout alone')
    await click(container.querySelector('[aria-label="Use dark theme"]'))
    assert.equal(priceLineSwatch('Close line').value, '#ffffff')
    await selectPriceLineMode('spread')
    assert.deepEqual(priceLineSwatches().map(label => label.querySelector('input').value), ['#ffffff', '#d97706'])
  } finally { await React.act(async () => root.render(null)) }
  pending.clear()
  localStorage.clear()
  classicConnected = true
  broker = 'Pepperstone-Demo'
  connected = true
  quotes = [{ ...classicQuote, description: 'Pepperstone Euro Dollar', bid: 1.1, ask: 1.101 }]
  classicQuotes = [classicQuote, { ...classicQuote, symbol: '$US100c', description: 'US Tech 100 Index', bid: 25000, ask: 25001 }]
  const line = { brokerId: broker, terminalId: 'terminal-fixture', symbol: 'EURUSD', price: 1.45, direction: 'above',
    precision: 5, status: 'armed', createdAt: now, triggeredAt: null, triggeredBid: null }
  localStorage.setItem(priceAlertKey, JSON.stringify({ playSound: false, alerts: [
    { ...line, id: 'pepper-euro', name: 'Pepper Euro' },
    { ...line, id: 'classic-euro', name: 'Classic Euro', brokerId: classicServer, terminalId: 'classic-fixture' },
    { ...line, id: 'classic-cash', name: 'Classic cash', brokerId: classicServer, terminalId: undefined,
      symbol: '$US100c', price: 30000, status: 'paused' },
    ...Array.from({ length: 120 }, (_, index) => ({ ...line, id: `other-${index}`, symbol: 'AUDUSD', price: 1 + index / 100 })),
  ] }))
  localStorage.setItem('fyodor.chart-tabs.v1', JSON.stringify({
    tabs: [{ id: 1, symbol: 'EURUSD', timeframe: 'H1' }], panes: [1], focused: 1, layout: 2,
  }))
  await React.act(async () => root.render(React.createElement(ActivityLogProvider, null, React.createElement(FyodorTerminalShell))))
  await reply('health')
  while (pending.get('watch')?.length) await reply('watch')
  assert.equal(container.querySelectorAll('.market-watch-row').length, 3)
  assert.ok(container.querySelector('[aria-label="2 connected MT5 terminals"]'))
  assert.equal(savedGroups().groups[0].charts.tabs[0].terminalId, null, 'Ambiguous legacy charts require an explicit source')
  const brokerRows = () => [...container.querySelectorAll('.market-watch-source-groups section:not([hidden]) .market-watch-row')]
  const filter = label => [...container.querySelectorAll('.market-watch-source-filters button')].find(node => node.textContent === label)
  await click(filter('Pepperstone-Demo'))
  assert.equal(brokerRows().length, 1)
  assert.equal(savedGroups().groups[0].charts.tabs[0].terminalId, null, 'Broker filter leaves the focused chart alone')
  await click(brokerRows()[0])
  assert.equal(pending.get('ohlc').at(-1).terminal, 'terminal-fixture')
  while (pending.get('ohlc')?.length) await reply('ohlc')
  await click(container.querySelector('.chart-empty-pane button'))
  const eurusdChoices = [...container.querySelectorAll('.chart-symbol-options button')].filter(node => node.querySelector('strong').textContent === 'EURUSD')
  assert.equal(eurusdChoices.length, 2)
  await click(eurusdChoices.find(node => node.textContent.includes(classicServer)))
  assert.equal(pending.get('pinned').at(-1).terminal, 'classic-fixture')
  while (pending.get('pinned')?.length) await reply('pinned')
  assert.deepEqual(savedGroups().groups[0].charts.tabs.map(tab => [tab.symbol, tab.terminalId]),
    [['EURUSD', 'terminal-fixture'], ['EURUSD', 'classic-fixture']])
  await click(button('Trade Entry'))
  const tradeSource = () => container.querySelector('.trade-entry-source')?.textContent
  const sendMarketOrder = () => [...document.querySelectorAll('.trade-entry-panel button')].find(node => node.textContent === 'Send market order')
  assert.match(tradeSource(), /EGlobalTrade-Classic.*#321/)
  assert.equal(container.querySelector('.trade-entry-long')?.disabled, false,
    `Focused account can prepare a trade: ${container.querySelector('.trade-entry')?.textContent}`)
  await click(container.querySelector('.trade-entry-long'))
  assert.ok(sendMarketOrder())
  await pointer(container.querySelectorAll('.chart-frame')[0], 'pointerdown', 0, 0)
  assert.match(tradeSource(), /Pepperstone-Demo.*#123/)
  assert.equal(sendMarketOrder(), undefined, 'Changing panes closes an unsent review')
  await pointer(container.querySelectorAll('.chart-frame')[1], 'pointerdown', 0, 0)
  await click(container.querySelector('.trade-entry-long'))
  await click(sendMarketOrder())
  assert.deepEqual(multiTerminalTrades.map(({ terminal, server, login, symbol }) => [terminal, server, login, symbol]),
    [['classic-fixture', classicServer, '321', 'EURUSD']])
  assert.ok(button('Check MT5 result'))
  await pointer(container.querySelectorAll('.chart-frame')[0], 'pointerdown', 0, 0)
  assert.equal(button('Check MT5 result'), undefined, 'The pending receipt stays on its original terminal')
  await pointer(container.querySelectorAll('.chart-frame')[1], 'pointerdown', 0, 0)
  await click(button('Check MT5 result'))
  assert.equal(button('Check MT5 result'), undefined, 'Reconciliation completes on the original account')
  await pointer(container.querySelectorAll('.chart-frame')[0], 'pointerdown', 0, 0)
  await click(button('Price Alerts'))
  const alertBox = name => [...container.querySelectorAll('.price-alert-summary')].find(row => row.getAttribute('aria-label').includes(name))
  assert.equal(container.querySelectorAll('.price-alert-summary').length, 123)
  assert.match(alertBox('Classic Euro').textContent, /Active/, 'The other terminal monitors its own quotes')
  await click(alertBox('Classic Euro'))
  assert.equal(savedGroups().groups[0].charts.focused, 2, 'An existing matching terminal pane receives focus')
  assert.equal(alertBox('Classic Euro').getAttribute('aria-pressed'), 'true')
  await click(alertBox('Classic cash'))
  assert.equal(new URL(pending.get('pinned').at(-1).url, 'http://localhost').searchParams.get('symbol'), '$US100c')
  assert.equal(pending.get('pinned').at(-1).terminal, 'classic-fixture', 'A legacy alert opens the single matching broker')
  assert.equal(readChartGroups().groups[0].charts.tabs[1].symbol, '$US100c', 'The cash-index symbol survives saved-chart validation')
  while (pending.get('pinned')?.length) await reply('pinned')
  await click(alertBox('Classic Euro'))
  while (pending.get('pinned')?.length) await reply('pinned')
  await click(alertBox('Pepper Euro'))
  reset()
  await React.act(async () => {
    container.querySelector('.market-chart-canvas').dispatchEvent(new dom.Event('wheel', { bubbles: true }))
    scale.setVisibleLogicalRange({ from: logicalRange.from - 4, to: logicalRange.to - 4 })
  })
  await flush()
  assert.equal(counters.priceAlertRows ?? 0, 0, 'Panning does not render the 123 alert rows')
  classicQuote.bid = 1.47
  classicQuote.ask = 1.471
  reset()
  for (let index = 0; index < 2; index++) {
    await tick('poll', 2500)
    while (pending.get('watch')?.length) await reply('watch')
  }
  assert.match(alertBox('Classic Euro').textContent, /Stopped.*Triggered/, 'The nonfocused broker can fire a price alert')
  assert.match(alertBox('Pepper Euro').textContent, /Active/, 'A quote from the other broker cannot trigger a same-symbol alert')
  assert.equal(counters['chartRender:terminal-fixture'] ?? 0, 0, 'A background alert does not render the unrelated chart')
  assert.equal(counters.priceAlertRows, 1, 'Only the changed alert row renders')
  await click(button('Market Watch'))
  await click(container.querySelector('[aria-label="Volume settings"]'))
  await React.act(async () => {
    const mode = container.querySelector('.rsi-settings-dialog select')
    mode.value = 'tick-delta'
    mode.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  await click([...container.querySelectorAll('.rsi-settings-dialog button')].find(button => button.textContent === 'OK'))
  const showVolume = container.querySelector('[aria-label="Show Volume"]')
  if (showVolume) await click(showVolume)
  assert.ok(container.querySelector('[aria-label="Candle volume"]'))
  await click(container.querySelector('[aria-label="Show Volume Profile"]'))
  await click(button('Activity'))
  const brokerCanvases = [...container.querySelectorAll('.market-chart-canvas')]
  quotes = [...quotes, { ...quotes[0], symbol: 'TEST20', description: 'Unrelated quote' }]
  reset()
  await tick('poll', 2500)
  while (pending.get('watch')?.length) await reply('watch')
  assert.equal(counters.chartRender ?? 0, 0, 'An unrelated quote leaves both live charts idle with Tick Delta and Volume Profile open')
  const unrelatedRow = () => [...container.querySelectorAll('.market-watch-row')].find(row => row.textContent.includes('TEST20'))
  assert.ok(unrelatedRow(), 'The same quote update reaches Market Watch')

  classicClock = null
  reset()
  await tick('pollHealth', 2000)
  await reply('health')
  assert.equal(counters['chartRender:terminal-fixture'] ?? 0, 0, 'A change to the other terminal clock leaves the focused chart idle')
  assert.ok(counters['chartRender:classic-fixture'] > 0, 'The affected chart receives its clock change')
  assert.equal(counters.quoteRows ?? 0, 0, 'An unrelated clock change does not render quote rows')
  assert.deepEqual([...container.querySelectorAll('.market-chart-canvas')], brokerCanvases)
  await click(container.querySelector('[aria-label="Hide Volume Profile"]'))
  await click(button('Trade Entry'))
  await pointer(container.querySelectorAll('.chart-frame')[1], 'pointerdown', 0, 0)
  classicConnected = false
  await tick('pollHealth', 2000)
  await reply('health')
  assert.equal(container.querySelector('.trade-entry-long'), null, 'The offline pane cannot trade through the other terminal')
  await click(button('Price Alerts'))
  assert.equal(alertBox('Classic Euro').getAttribute('aria-disabled'), 'true')
  assert.deepEqual(savedGroups().groups[0].charts.tabs.map(tab => tab.terminalId), ['terminal-fixture', 'classic-fixture'])
  console.log('✓ Assembled Lite: chart and dock regressions, two-terminal Market Watch, identical symbol panes, and focused-account trade routing')
} finally {
  await React.act(async () => root.unmount())
  assert.equal(timers.size, 0); assert.equal(intervals.size, 0); assert.equal(frames.size, 0)
  assert.equal(rangeListeners.size, 0); assert.equal(sizeListeners.size, 0); assert.equal(hoverListeners.size, 0); assert.equal(clickListeners.size, 0)
  assert.equal(tradeLines.size, 0)
  Date.now = originalNow
  await server.close(); await dom.happyDOM.close()
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]
  }
}
