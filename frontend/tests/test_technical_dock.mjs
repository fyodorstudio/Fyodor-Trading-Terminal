import assert from 'node:assert/strict'
import React from 'react'
import { Window } from 'happy-dom'
import { createServer } from 'vite'

const dom = new Window({ url: 'http://localhost:5173' })
Object.assign(globalThis, { window: dom, document: dom.document, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.navigator })
const { createRoot } = await import('react-dom/client')
const host = document.createElement('div')
document.body.appendChild(host)
const root = createRoot(host)
const server = await createServer({ server: { middlewareMode: true, hmr: false } })

const start = 1_790_000_000
const candle = (close, index, step = 60, range = 0.001) => ({
  time: start + index * step, open: close, high: close + range, low: close - range, close,
})
const fixture = (flat, live, step) => [...Array(24).fill(flat), live].map((close, index) => candle(close, index, step))
const repeated = (count, price) => Array(count).fill(price)
const line = (id, mode, length) => ({ id, mode, length, color: '#4079e2', lineWidth: 1 })
const stepByTimeframe = { M1: 60, H1: 3600 }
const requests = []
let tick = false
let scannerFixture
let nextPoll
const missing = new Map()
const { setTimeout: schedule, clearTimeout: unschedule } = dom
dom.setTimeout = (run, delay, ...args) => {
  if (delay !== 4000) return schedule(run, delay, ...args)
  nextPoll = run
  return -1
}
dom.clearTimeout = timer => { if (timer === -1) nextPoll = undefined; else unschedule(timer) }
globalThis.fetch = async (source, { signal }) => {
  assert.equal(new URL(source, document.URL).pathname, '/api/v1/technical/candles')
  const params = new URL(source, document.URL).searchParams
  const { symbol, timeframe, count } = Object.fromEntries(params)
  requests.push({ symbol, timeframe, count: Number(count), signal })
  const status = missing.get(symbol)
  if (status === 404) return new Response(JSON.stringify({ detail: { code: 'ohlc-history-unavailable' } }), { status })
  if (status === 200) return new Response(JSON.stringify({ symbol, timeframe, bars: [], source_generation: 1, has_older: false }))
  const step = stepByTimeframe[timeframe]
  const bars = scannerFixture?.(symbol, timeframe) ?? (symbol === 'USDJPY.a' ? fixture(150, 149.2, step) :
    fixture(1.1, timeframe === 'H1' ? 1.095 : tick ? 1.106 : 1.105, step))
  return new Response(JSON.stringify({ symbol, timeframe, bars: bars.slice(-Number(count)),
    source_generation: 1, observed_at: scannerFixture ? Date.now() : 1000 * (bars.at(-1).time + step / 2) }))
}

const button = label => [...document.body.querySelectorAll('button')].find(node =>
  (node.getAttribute('aria-label') ?? node.textContent) === label)
const click = label => React.act(async () => {
  const node = button(label)
  assert.ok(node && !node.disabled, `Expected enabled button ${label}`)
  node.click()
})
const select = (label, value) => React.act(async () => {
  const node = document.body.querySelector(`select[aria-label="${label}"]`)
  node.value = value
  node.dispatchEvent(new dom.Event('change', { bubbles: true }))
})
const input = label => host.querySelector(`input[aria-label="${label}"]`)
const type = (label, value) => React.act(async () => {
  const element = input(label)
  const reactProps = element[Object.getOwnPropertyNames(element).find(key => key.startsWith('__reactProps$'))]
  reactProps.onChange({ currentTarget: { value } })
})
const headers = () => [...host.querySelectorAll('thead th button.technical-sort-button')].map(control => control.getAttribute('aria-label'))
const scannerColumns = ['SMA 200', 'EMA 75', 'Crossover', 'Context', 'Trend']
const tableRows = () => [...host.querySelectorAll('tbody th[scope="row"]')].map(header => [
  header.querySelector('.technical-symbol-cell').firstChild.textContent,
  ...[...header.parentElement.cells].slice(1).filter((_, index) => !scannerColumns.includes(headers()[index + 1]))
    .map(cell => cell.textContent),
])
const maColumns = () => headers().slice(2).filter(name => !scannerColumns.includes(name))
const rowSymbols = () => tableRows().map(([symbol]) => symbol)
const activeSortLabel = () => host.querySelector('.technical-sort-mode')?.textContent.trim()
const changeCheckbox = label => React.act(async () => {
  const control = [...document.body.querySelectorAll('label')].find(node => node.textContent.trim() === label)?.querySelector('input[type="checkbox"]')
  assert.ok(control && !control.disabled, `Expected enabled checkbox ${label}`)
  control.click()
})
const originalNow = Date.now

try {
  const { TechnicalDock } = await server.ssrLoadModule('./src/market-data/technical/TechnicalDock.tsx')
  const { BridgeConnectionContext } = await server.ssrLoadModule('./src/system-connectivity/bridge-status/bridge-status-context.ts')
  const { DisplayClockProvider } = await server.ssrLoadModule('./src/appearance/time-display/DisplayClock.tsx')
  const { defaultTimeDisplayPreference } = await server.ssrLoadModule('./src/appearance/time-display/time-display-preference.ts')
  const { calculateTechnicalSnapshot, technicalColumns } = await server.ssrLoadModule('./src/market-data/technical/technical-readings.ts')
  const calculateTechnicalReadings = (bars, closedCount, lines) => calculateTechnicalSnapshot(bars, closedCount, lines).readings
  const { TerminalStatusBar } = await server.ssrLoadModule('./src/terminal-shell/TerminalStatusBar.tsx')
  const { readMaPreferences, saveMaPreferences } = await server.ssrLoadModule('./src/market-data/indicators/ma/ma-preferences.ts')

  const settings = [{ ...line(0, 'exponential', 800), timeframe: 'M1' }]
  const quote = (symbol, precision, description) => ({ symbol, precision, description, bid: 1, ask: 1, dailyChange: null })
  let quotes = [quote('AUDUSD', 5, 'Australian Dollar'), quote('USDJPY.a', 3, 'US Dollar / Japanese Yen')]
  const navigation = []
  saveMaPreferences({ enabled: false, lines: settings })
  const render = ({ key, connected = true, symbol = 'AUDUSD', visible = true, brokerId = null,
    preference = defaultTimeDisplayPreference } = {}) => React.act(async () => root.render(
    React.createElement(BridgeConnectionContext.Provider, {
      value: { connected, generation: 1, brokerId, brokerOffsetSeconds: 0 },
    }, React.createElement(DisplayClockProvider, { brokerId, brokerOffsetSeconds: 0, preference },
      React.createElement(TechnicalDock, {
        key, symbol, timeframe: 'M1', quotes, visible, onSelectChart: (...selection) => navigation.push(selection),
      }))),
  ))

  const docks = []
  const selectedTerminals = []
  await React.act(async () => root.render(React.createElement(TerminalStatusBar, {
    sourceState: 'live', timeDisplay: { mode: 'utc' }, onToggleBottomDock: dock => docks.push(dock),
    sourceLabel: 'Pepperstone', sourceSymbolCount: 1700, terminalId: 'pepperstone',
    terminals: [{ id: 'pepperstone', label: 'Pepperstone-Demo', connected: true, account_login: 10 },
      { id: 'classic', label: 'EGlobalTrade-Classic', connected: true, account_login: 20 }],
    onSelectTerminal: id => selectedTerminals.push(id),
  })))
  await click('Select MT5 terminal · Pepperstone')
  const terminalOptions = host.querySelector('[aria-label="MT5 terminals"]')
  assert.equal(terminalOptions.querySelector('[aria-pressed="true"]').firstChild.textContent, 'Pepperstone')
  await React.act(async () => terminalOptions.querySelectorAll('button')[1].click())
  assert.deepEqual(selectedTerminals, ['classic'])
  assert.equal(host.querySelector('[aria-label="MT5 terminals"]'), null)
  assert.equal(button('Technical').nextElementSibling, button('Profile'))
  await click('Technical')
  assert.deepEqual(docks, ['technical'])

  await render()
  assert.deepEqual(headers(), ['Symbol', 'TF', ...scannerColumns], 'Saved chart MAs do not appear in Technical')
  await click('Edit')
  await type('Moving average period', '3')
  await click('Add EMA')
  await select('Moving average type', 'simple')
  await type('Moving average period', '2')
  await click('Add SMA')
  await select('Moving average type', 'exponential')
  await click('Done')
  assert.deepEqual(readMaPreferences(), { enabled: false, lines: settings }, 'Dock columns do not edit chart preferences')
  assert.deepEqual(tableRows(), [['AUDUSD', 'M1', 'ABOVE (25)', 'ABOVE (25)']])
  assert.deepEqual(headers(), ['Symbol', 'TF', 'SMA 200', 'EMA 75', 'EMA 3', 'SMA 2', 'Crossover', 'Context', 'Trend'])
  const calculationGuide = button('How it’s calculated')
  assert.equal(button('Alarm setting').nextElementSibling, calculationGuide)
  assert.equal(calculationGuide.getAttribute('aria-expanded'), 'false')
  const dockBody = host.querySelector('.technical-dock-body')
  dockBody.scrollTop = 100
  await click('How it’s calculated')
  assert.equal(dockBody.scrollTop, 0, 'The guide is visible even after scrolling down the table')
  const guide = document.getElementById(calculationGuide.getAttribute('aria-controls'))
  assert.match(guide.textContent, /Close > EMA 75 > SMA 200/)
  assert.match(guide.textContent, /last 20 completed candles/)
  assert.match(guide.textContent, /A positive change is Expanding and a negative change is Contracting/)
  await click('How it’s calculated')
  assert.equal(calculationGuide.getAttribute('aria-expanded'), 'false')
  assert.equal(document.getElementById(guide.id), null)
  await click('Open AUDUSD M1 chart')
  await React.act(async () => host.querySelector('tbody tr td').click())
  assert.deepEqual(navigation, [['AUDUSD', 'M1'], ['AUDUSD', 'M1']], 'The chart link and row each navigate once')
  const [initial] = requests
  assert.equal(initial.count, 800)
  tick = true
  await React.act(async () => nextPoll())
  assert.equal(requests.at(-1).count, 3)
  assert.deepEqual(tableRows(), [['AUDUSD', 'M1', 'ABOVE (30)', 'ABOVE (30)']])
  tick = false

  await click('Edit')
  await type('Search symbols to add', 'aud')
  assert.equal(button('Add symbol AUDUSD'), undefined, 'Existing watchlist symbols are excluded from results')
  await type('Search symbols to add', 'yen')
  await click('Add symbol USDJPY.a')
  assert.equal(input('Search symbols to add').value, '')
  assert.equal(button('Add EMA').disabled, true)
  await type('Moving average period', '9')
  await click('Add EMA')
  assert.deepEqual(maColumns(), ['EMA 3', 'SMA 2', 'EMA 9'])
  await click('Move EMA 9 left')
  assert.deepEqual(maColumns(), ['EMA 3', 'EMA 9', 'SMA 2'])
  assert.deepEqual(tableRows()[0].slice(2), ['ABOVE (25)', 'ABOVE (40)', 'ABOVE (25)'])
  await click('Move EMA 9 right')
  assert.deepEqual(maColumns(), ['EMA 3', 'SMA 2', 'EMA 9'])
  await click('Move SMA 2 right')
  assert.deepEqual(maColumns(), ['EMA 3', 'EMA 9', 'SMA 2'])
  await select('Timeframe to add', 'H1')
  await click('Add timeframe')
  await click('Done')
  assert.deepEqual(tableRows(), [
    ['AUDUSD', 'M1', 'ABOVE (25)', 'ABOVE (40)', 'ABOVE (25)'],
    ['AUDUSD', 'H1', 'BELOW (25)', 'BELOW (40)', 'BELOW (25)'],
    ['USDJPY.a', 'M1', 'BELOW (40)', 'BELOW (64)', 'BELOW (40)'],
    ['USDJPY.a', 'H1', 'BELOW (40)', 'BELOW (64)', 'BELOW (40)'],
  ])
  assert.deepEqual(headers().slice(-3), ['Crossover', 'Context', 'Trend'], 'Extra MA columns stay to the left of the scanner summaries')
  await click('TF')
  assert.equal(activeSortLabel(), '(Shortest first)')
  await click('TF')
  assert.equal(activeSortLabel(), '(Longest first)')
  assert.deepEqual(tableRows().map(([, frame]) => frame), ['H1', 'H1', 'M1', 'M1'])
  await click('Symbol')
  assert.equal(activeSortLabel(), '(A–Z)')
  await click('Symbol')
  assert.equal(activeSortLabel(), '(Z–A)')
  assert.deepEqual(rowSymbols(), ['USDJPY.a', 'USDJPY.a', 'AUDUSD', 'AUDUSD'])
  await click('EMA 3')
  assert.equal(activeSortLabel(), '(Farthest first)')
  assert.deepEqual(rowSymbols().slice(0, 2), ['USDJPY.a', 'USDJPY.a'])
  assert.equal(tableRows()[0][2], 'BELOW (40)', 'A large negative distance sorts by magnitude')
  await click('EMA 3')
  assert.equal(activeSortLabel(), '(Closest first)')
  assert.deepEqual(rowSymbols().slice(0, 2), ['AUDUSD', 'AUDUSD'])
  await click('Exclude USDJPY.a')
  assert.deepEqual(rowSymbols(), ['AUDUSD', 'AUDUSD'], 'Excluding a symbol hides every timeframe')
  assert.equal(host.querySelectorAll('.technical-excluded li').length, 1)
  await render({ key: 'reopened', symbol: 'USDJPY.a' })
  assert.deepEqual(rowSymbols(), ['AUDUSD', 'AUDUSD'], 'Manual exclusions survive reopening')
  await click('Include USDJPY.a')
  assert.equal(tableRows().length, 4, 'Including a symbol restores every timeframe')
  assert.deepEqual(maColumns(), ['EMA 3', 'EMA 9', 'SMA 2'], 'Column order survives reopening')
  await click('Edit')
  assert.equal(button('Remove symbol AUDUSD').closest('th').querySelector('.technical-chart-link').textContent, 'AUDUSD')
  assert.equal(host.querySelectorAll('tbody [aria-label="Remove symbol AUDUSD"]').length, 1)
  await click('Remove symbol AUDUSD')
  assert.equal(navigation.length, 2, 'Remove controls do not open the chart')
  await type('Search symbols to add', 'audusd')
  await React.act(async () => input('Search symbols to add').dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  assert.equal(tableRows().filter(row => row[0] === 'AUDUSD').length, 2, 'Enter adds the matched symbol across the selected timeframes')
  await click('Remove symbol AUDUSD')
  await click('Remove timeframe M1')
  assert.deepEqual(tableRows(), [['USDJPY.a', 'H1', 'BELOW (40)', 'BELOW (64)', 'BELOW (40)']])
  await click('Remove EMA 9 column')
  assert.deepEqual(maColumns(), ['EMA 3', 'SMA 2'])
  assert.deepEqual(readMaPreferences(), { enabled: false, lines: settings })
  await click('Remove timeframe H1')
  assert.ok(button('Remove symbol USDJPY.a').closest('tbody'), 'A saved symbol can be removed with no timeframes selected')
  await render({ key: 'empty-list' })
  assert.match(host.textContent, /Add a symbol and timeframe/)
  assert.equal(requests.at(-1).signal.aborted, true, 'Removing the last row stops its poll')

  const lengths = [line(0, 'simple', 20), line(1, 'exponential', 75), line(2, 'exponential', 200)]
  const flat = repeated(240, 1.1).map((price, index) => candle(price, index))
  assert.deepEqual(calculateTechnicalReadings(flat, flat.length - 1, lengths).map(item => item.status),
    ['AT MA', 'AT MA', 'AT MA'])
  const alternating = Array.from({ length: 12 }, (_, index) => index % 2 ? 1.0999 : 1.1001)
  const choppy = [...repeated(220, 1.1), ...alternating, 1.10005].map((price, index) => candle(price, index))
  assert.deepEqual(calculateTechnicalReadings(choppy, choppy.length - 1, lengths).map(item => item.status),
    ['CONSOLIDATING', 'CONSOLIDATING', 'CONSOLIDATING'])
  const breakout = [...choppy.slice(0, -1), candle(1.108, choppy.length - 1)]
  assert.equal(calculateTechnicalReadings(breakout, breakout.length - 1, lengths)[0].status, 'ABOVE')
  const wicks = Array.from({ length: 40 }, (_, index) => candle(1.1 + index / 1e5, index))
  assert.equal(calculateTechnicalReadings(wicks, wicks.length - 1, lengths)[0].status, 'ABOVE')
  const forming = [...repeated(40, 1.1), ...repeated(4, 1.1001), ...repeated(4, 1.0999),
    ...repeated(4, 1.1001), 1.0999].map((price, index) => candle(price, index))
  assert.equal(calculateTechnicalReadings(forming, forming.length - 1, lengths)[0].status, 'BELOW')
  assert.equal(calculateTechnicalReadings(forming, forming.length, lengths)[0].status, 'CONSOLIDATING')
  assert.equal(calculateTechnicalReadings(wicks, wicks.length - 1, lengths)[2], null)

  const comparisonLines = [line(0, 'exponential', 1), line(1, 'simple', 2)]
  const touching = [3, 2, 2, 4, 1].map((price, index) => candle(price, index))
  const snapshot = count => calculateTechnicalSnapshot(touching, count, comparisonLines, { ema: 0, sma: 1 }).comparison
  assert.equal(snapshot(3).cross, null, 'A touch does not count as a cross')
  assert.equal(snapshot(3).gap, -1.5, 'The gap uses the two live MA values')
  assert.equal(snapshot(3).context, null, 'A touch with no usable lookback has no context label')
  assert.deepEqual(snapshot(4).cross, { time: touching[3].time, direction: 'up' })
  assert.deepEqual(snapshot(5).cross, { time: touching[4].time, direction: 'down' })
  const comparisonColumns = technicalColumns([])
  const compare = (bars, count = bars.length) => calculateTechnicalSnapshot(bars, count, comparisonColumns.lines, comparisonColumns.pair)
  const candles = prices => prices.map((price, index) => candle(price, index))
  const rise = Array.from({ length: 240 }, (_, index) => 1.1 + index ** 2 / 1e6)
  const rising = candles(rise)
  const descending = candles(rise.map(price => 3 - price))
  assert.equal(compare(rising, 218).comparison.trend, null, 'Trend needs 20 completed closes with both MA values')
  assert.equal(compare(rising, 219).comparison.trend, 'Up')
  assert.equal(compare(rising).comparison.trend, 'Up')
  assert.equal(compare(descending).comparison.trend, 'Down')
  assert.equal(compare(descending).comparison.context, 'Expanding', 'Context uses gap magnitude in either trend direction')
  assert.equal(compare(flat).comparison.trend, 'Consolidation')
  assert.equal(compare(flat).comparison.context, null)
  const steady = candles(rise.map((_, index) => 1.1 + index * 1e-7))
  assert.equal(compare(steady).comparison.context, null, 'Floating-point residue in a steady gap does not get a label')
  const contracting = candles([...rise, ...repeated(70, rise.at(-1))].map(price => 3 - price))
  assert.equal(compare(contracting).comparison.context, 'Contracting')
  assert.equal(compare(contracting).comparison.trend, 'Down', 'A contracting gap can still have directional alignment')
  const slowRise = candles(rise.map(price => 1 + price / 10))
  assert.notEqual(compare(slowRise).comparison.gap, compare(slowRise.slice(0, -3)).comparison.gap)
  assert.equal(compare(slowRise).comparison.context, 'Expanding', 'A small widening still gets a Context group')
  assert.ok(compare(slowRise).comparison.contextStrength < 0.1)
  assert.equal(compare(slowRise).comparison.trend, 'Up', 'Trend does not depend on gap strength')

  const between = candles([...rise, 1.134])
  const formingReversal = compare(between, rising.length)
  assert.ok(formingReversal.readings[0].distance > 0 && formingReversal.readings[1].distance < 0)
  assert.equal(formingReversal.comparison.trend, 'Up')
  assert.equal(formingReversal.comparison.context, 'Expanding')
  assert.equal(compare(between).comparison.trend, 'Consolidation', 'A completed close between the averages invalidates trend')

  const fall = Array.from({ length: 231 }, (_, index) => 1.3 - index * 0.001)
  const countertrend = compare(candles([...fall, 1.2, 1.2, 1.2]))
  assert.ok(countertrend.readings.every(reading => reading.distance > 0))
  assert.ok(countertrend.comparison.gap < 0)
  assert.equal(countertrend.comparison.trend, 'Consolidation', 'A bounce above both averages needs the matching MA order')
  const breakoutBars = candles([...fall, 6, 7, 8])
  assert.equal(compare(breakoutBars, fall.length + 1).comparison.trend, 'Consolidation')
  assert.equal(compare(breakoutBars, fall.length + 2).comparison.trend, 'Consolidation')
  assert.equal(compare(breakoutBars).comparison.trend, 'Up', 'One crossover can confirm after three aligned closes')

  const whipsaw = candles([...fall, 4.03, 1.08, 5, 7, 8, 9, ...repeated(20, 9)])
  assert.equal(compare(whipsaw, fall.length + 4).comparison.context, null, 'Matching endpoint order is insufficient if the averages crossed inside the interval')
  assert.equal(compare(whipsaw, fall.length + 6).comparison.context, 'Expanding')
  assert.equal(compare(whipsaw, fall.length + 6).comparison.trend, 'Consolidation', 'Widening and aligned closes do not clear a whipsaw')
  assert.equal(compare(whipsaw, fall.length + 21).comparison.recentCrosses, 2)
  assert.equal(compare(whipsaw, fall.length + 21).comparison.trend, 'Consolidation')
  assert.equal(compare(whipsaw, fall.length + 22).comparison.recentCrosses, 1)
  assert.equal(compare(whipsaw, fall.length + 22).comparison.trend, 'Up', 'A cross ceases to count when its confirming candle leaves the window')

  const wickTouch = rising.with(rising.length - 2, { ...rising.at(-2), low: 1.1 })
  const liveTouch = [...wickTouch, candle(rise.at(-1), rising.length, 60, 0.1)]
  assert.deepEqual(compare(liveTouch, rising.length).readings.map(reading => reading.barsSinceTouch), [1, 1])
  assert.deepEqual(compare(liveTouch).readings.map(reading => reading.barsSinceTouch), [0, 0])
  const reordered = technicalColumns([line(0, 'exponential', 75), line(1, 'simple', 20), line(2, 'simple', 200)])
  assert.deepEqual(reordered.lines.map(column => column.id), [2, 0, 1], 'The scanner places the comparison MAs first regardless of chart order')
  assert.deepEqual(reordered.pair, { ema: 1, sma: 0 }, 'Column order does not change the EMA minus SMA comparison')

  let audioPlays = 0
  const gain = { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }
  globalThis.AudioContext = class {
    state = 'running'
    currentTime = 0
    createGain() { return { gain, connect() {}, disconnect() {} } }
    createOscillator() { return { frequency: gain, connect() {}, start() { audioPlays++ }, stop() {} } }
    async close() {}
  }
  const desktopNotices = []
  class DesktopNotification {
    static permission = 'denied'
    static prompts = 0
    static async requestPermission() { this.prompts++; return this.permission = 'granted' }
    constructor(title, options) { desktopNotices.push({ title, ...options }) }
    close() { this.onclose?.() }
  }
  Object.defineProperty(dom, 'Notification', { configurable: true, value: DesktopNotification })
  Object.defineProperty(dom, 'isSecureContext', { configurable: true, value: true })
  const crossoverNotices = () => desktopNotices.filter(notice => notice.tag !== 'fyodor-technical-test')
  const alarmSetting = () => document.body.querySelector('.technical-alarm-popover')
  const falling = Array.from({ length: 210 }, (_, index) => candle(1.3 - index * 0.001, index))
  const surge = candle(4.03, falling.length)
  const retrace = candle(1.08, falling.length + 1)
  const rebound = candle(5, falling.length + 2)
  let closed = false
  let newBars = [surge]
  Date.now = () => (newBars.at(-1).time + (closed ? 65 : 30)) * 1000
  scannerFixture = symbol => {
    const bars = [...falling, ...newBars]
    return bars.map(bar => symbol === 'USDJPY.a'
      ? { time: bar.time, close: bar.close * 100, open: bar.open * 100, high: bar.high * 100, low: bar.low * 100 }
      : bar)
  }
  window.localStorage.setItem('fyodor.technical-watchlist.v1', JSON.stringify({ symbols: ['AUDUSD'], timeframes: ['M1'] }))
  await render({ key: 'scanner' })
  assert.match(host.querySelector('.technical-crossover').textContent, /No cross in historyGap \+/)
  assert.equal(button('Recent crosses'), undefined)
  await click('Edit')
  await select('Market Watch category to add', 'majors')
  await click('Add preset')
  assert.match(host.textContent, /2 symbols from Market Watch presets/)
  await click('Done')
  await click('Alarm setting')
  assert.equal(alarmSetting().getAttribute('role'), 'dialog')
  assert.equal(host.querySelector('[aria-label="Crossover alert sound settings"]'), null, 'The alarm popover does not take up table space')
  await React.act(async () => dom.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape', cancelable: true })))
  assert.equal(alarmSetting(), null)
  assert.equal(document.activeElement, button('Alarm setting'))
  await click('Alarm setting')
  await React.act(async () => host.dispatchEvent(new dom.PointerEvent('pointerdown', { bubbles: true })))
  assert.equal(alarmSetting(), null, 'Pointer presses outside the popover dismiss it')
  await click('Alarm setting')
  assert.equal(DesktopNotification.prompts, 0, 'Opening settings does not prompt for notification permission')
  await changeCheckbox('Desktop notifications')
  assert.match(alarmSetting().textContent, /Notifications are blocked/)
  assert.equal(DesktopNotification.prompts, 0)
  DesktopNotification.permission = 'default'
  await changeCheckbox('Desktop notifications')
  assert.equal(DesktopNotification.prompts, 1)
  assert.equal(JSON.parse(window.localStorage.getItem('fyodor.technical-alarm.v1')).notifyOnCross, true)
  await click('Test notification')
  assert.equal(desktopNotices[0].tag, 'fyodor-technical-test')
  await changeCheckbox('Play sound')
  assert.equal(audioPlays, 0, 'A forming cross and loaded history are silent')
  assert.equal(crossoverNotices().length, 0, 'Forming and historical crosses do not generate desktop notifications')
  await select('Crossover alert sound', 'soft-chime')
  assert.equal(JSON.parse(window.localStorage.getItem('fyodor.technical-alarm.v1')).soundId, 'soft-chime')
  await select('Crossover alert sound', 'pulse')
  await render({ key: 'scanner', visible: false })
  assert.equal(alarmSetting(), null, 'Switching docks closes the alarm popover')
  closed = true
  await React.act(async () => nextPoll())
  assert.equal(audioPlays, 2, 'Two pairs confirming in one scan share one Pulse chime of two tones')
  assert.equal(crossoverNotices().length, 1, 'Two pairs confirming in one scan share one desktop notification')
  assert.match(crossoverNotices()[0].title, /2 confirmed crossovers/)
  assert.match(crossoverNotices()[0].body, /AUDUSD M1 ↑.*\nUSDJPY.a M1 ↑/)
  assert.equal(crossoverNotices()[0].silent, true)
  await React.act(async () => nextPoll())
  assert.equal(audioPlays, 2, 'Polling the same closed candle does not replay the chime')
  assert.equal(crossoverNotices().length, 1, 'Polling the same cross does not notify again')
  await render({ key: 'scanner', symbol: 'USDJPY.a' })
  assert.match(host.querySelector('.technical-cross-event').textContent, /↑ Crossed up · just now · confirmed 12:44\s+AM/)
  assert.equal(host.querySelector('.technical-cross-event time').getAttribute('datetime'), '2026-09-21T17:44:20.000Z')
  assert.deepEqual([...host.querySelectorAll('.technical-gap')].map(gap => gap.textContent), ['Gap +1.7 pips', 'Gap +1.7 pips'])
  assert.equal(host.querySelector('[aria-label="Open USDJPY.a M1 chart"]').getAttribute('aria-current'), 'true')
  assert.equal(host.querySelectorAll('.technical-cross-event[data-direction="up"]').length, 2)
  await render({ key: 'scanner', connected: false })
  await render({ key: 'scanner' })
  assert.equal(audioPlays, 2, 'Reconnecting quietly reloads existing crosses')
  await render({ key: 'scanner-reload', visible: false })
  assert.equal(audioPlays, 2, 'Reloading with sound armed keeps historic crosses silent')
  assert.equal(crossoverNotices().length, 1, 'Startup and reconnect do not replay desktop notifications')
  await render({ key: 'scanner-reload' })
  await click('Alarm setting')
  await changeCheckbox('All watched')
  await changeCheckbox('M1')
  assert.match(alarmSetting().textContent, /Select at least one alert timeframe/)
  newBars = [surge, retrace]
  await React.act(async () => nextPoll())
  assert.equal(host.querySelectorAll('.technical-cross-event[data-direction="down"]').length, 2)
  assert.equal(audioPlays, 2, 'The timeframe filter mutes the chime while the table still shows the cross')
  assert.equal(crossoverNotices().length, 1, 'Desktop notifications respect the same timeframe filter')
  await changeCheckbox('All watched')
  await changeCheckbox('Play sound')
  await render({ key: 'scanner-reload', visible: false })
  newBars = [surge, retrace, rebound]
  await React.act(async () => nextPoll())
  assert.equal(crossoverNotices().length, 2, 'Desktop notifications keep scanning in the background with sound off')
  assert.equal(audioPlays, 2)
  Date.now = () => (rebound.time + 65) * 1000 + 24 * 60 * 60_000
  await render({ key: 'older-cross', preference: { mode: 'utc', utcOffsetMinutes: 0, hour12: false } })
  assert.equal(host.querySelector('.technical-cross-event').textContent, '↑ Crossed up · 1d ago · confirmed Sep 21, 2026, 17:46')

  quotes = [...quotes, quote('EURUSD', 5, 'Euro'), quote('USDCHF', 5, 'Swiss Franc')]
  const afterFall = prices => [...falling, ...prices.map((price, index) => candle(price, falling.length + index))]
  const bySymbol = {
    AUDUSD: afterFall([4.03, 5, 6, 7, 8]),
    'USDJPY.a': afterFall([1.09, 5, 1.1, 1.1, 1.1, 1.1]).map(bar =>
      ({ ...bar, open: 600 - bar.open * 100, high: 600 - bar.low * 100, low: 600 - bar.high * 100, close: 600 - bar.close * 100 })),
    EURUSD: choppy,
    USDCHF: fixture(1.1, 1.1, 60),
  }
  scannerFixture = symbol => bySymbol[symbol]
  Date.now = () => (start + 240 * 60) * 1000
  window.localStorage.setItem('fyodor.technical-watchlist.v1', JSON.stringify({
    symbols: ['USDCHF', 'AUDUSD', 'USDJPY.a', 'EURUSD'], timeframes: ['M1'],
  }))
  saveMaPreferences({ enabled: false, lines: [line(0, 'exponential', 75), line(1, 'simple', 200)] })
  await render({ key: 'sorting' })
  const sorted = label => button(label).closest('th').getAttribute('aria-sort')
  assert.deepEqual(headers(), ['Symbol', 'TF', ...scannerColumns])
  assert.deepEqual(rowSymbols(), ['USDCHF', 'AUDUSD', 'USDJPY.a', 'EURUSD'])
  assert.equal(activeSortLabel(), undefined)
  await click('Crossover')
  assert.equal(sorted('Crossover'), 'descending')
  assert.equal(activeSortLabel(), '(Newest)')
  assert.deepEqual(rowSymbols(), ['EURUSD', 'USDJPY.a', 'AUDUSD', 'USDCHF'])
  await click('Crossover')
  assert.equal(sorted('Crossover'), 'ascending')
  assert.equal(activeSortLabel(), '(Oldest)')
  assert.deepEqual(rowSymbols(), ['AUDUSD', 'USDJPY.a', 'EURUSD', 'USDCHF'], 'Rows without a cross stay at the bottom')
  Object.assign(bySymbol, { AUDUSD: rising, 'USDJPY.a': contracting, EURUSD: choppy })
  Date.now = () => (start + 400 * 60) * 1000
  await render({ key: 'group-sorting' })
  const contextBySymbol = { AUDUSD: 'Expanding', 'USDJPY.a': 'Contracting', EURUSD: '—', USDCHF: '—' }
  const trendBySymbol = { AUDUSD: 'Up', 'USDJPY.a': 'Down', EURUSD: 'Consolidation', USDCHF: '—' }
  const rowValues = label => [...host.querySelectorAll('tbody tr')].map(row => row.cells[headers().indexOf(label)].textContent)
  assert.match(host.querySelector('tbody tr:nth-child(2) td[title*="MA touch"]').title, /No MA touch in the available closed candles/)
  assert.match(host.querySelector('td[data-trend="Consolidation"]').title, /crossed \d+ times in the last 20 completed candles/)
  for (const [first, symbols] of [
    ['Expanding', ['AUDUSD', 'USDJPY.a', 'USDCHF', 'EURUSD']],
    ['Contracting', ['USDJPY.a', 'AUDUSD', 'USDCHF', 'EURUSD']],
    ['Expanding', ['AUDUSD', 'USDJPY.a', 'USDCHF', 'EURUSD']],
  ]) {
    await click('Context')
    assert.equal(sorted('Context'), 'other')
    assert.equal(activeSortLabel(), `(${first} first)`)
    assert.equal(host.querySelectorAll('.technical-sort-mode').length, 1)
    assert.deepEqual(rowSymbols(), symbols)
    assert.deepEqual(rowValues('Context'), symbols.map(symbol => contextBySymbol[symbol]))
  }
  for (const [first, symbols] of [
    ['Up', ['AUDUSD', 'USDJPY.a', 'EURUSD', 'USDCHF']],
    ['Down', ['USDJPY.a', 'EURUSD', 'AUDUSD', 'USDCHF']],
    ['Consolidation', ['EURUSD', 'AUDUSD', 'USDJPY.a', 'USDCHF']],
  ]) {
    await click('Trend')
    assert.equal(sorted('Trend'), 'other')
    assert.equal(activeSortLabel(), `(${first} first)`)
    assert.equal(sorted('Context'), null)
    assert.deepEqual(rowSymbols(), symbols)
    assert.deepEqual(rowValues('Trend'), symbols.map(symbol => trendBySymbol[symbol]))
  }
  await changeCheckbox('Trends only')
  assert.deepEqual(rowSymbols(), ['AUDUSD', 'USDJPY.a'])
  await click('Context')
  await click('Context')
  assert.deepEqual(rowSymbols(), ['USDJPY.a', 'AUDUSD'], 'Context sorts the confirmed trends while the filter is active')
  await click('Edit')
  assert.ok(button('Remove symbol EURUSD'), 'Editing still exposes the full watchlist')
  await click('Remove symbol AUDUSD')
  await click('Remove symbol USDJPY.a')
  await click('Done')
  assert.match(host.textContent, /No confirmed trends to show/)
  await changeCheckbox('Trends only')
  assert.deepEqual(rowSymbols(), ['USDCHF', 'EURUSD'])

  Object.assign(bySymbol, { AUDUSD: slowRise, EURUSD: rising })
  window.localStorage.setItem('fyodor.technical-watchlist.v1', JSON.stringify({ symbols: ['AUDUSD', 'EURUSD'], timeframes: ['M1'] }))
  await render({ key: 'context-strength' })
  await click('Context')
  assert.deepEqual(rowValues('Context'), ['Expanding', 'Expanding'])
  assert.deepEqual(rowSymbols(), ['EURUSD', 'AUDUSD'], 'The stronger widening ranks first within its group')
  assert.match(host.querySelector('td[title^="Gap widened"]').title, /× ATR\(14\)/)

  const inFolder = (symbol, mt5Folder) => ({ ...quote(symbol, 5, symbol), mt5Folder })
  const nativeForex = 'Cent symbols\\Forex'
  const nativeStocks = 'Cent symbols\\Stocks'
  quotes = [inFolder('EURUSD', nativeForex), inFolder('EURUSD.a', nativeForex), inFolder('USDMXNc', nativeForex),
    inFolder('AAPL.US', nativeStocks)]
  window.localStorage.setItem('fyodor.technical-watchlist.v1', JSON.stringify({
    symbols: ['EURUSD'], timeframes: ['M1'], includeForex: true,
  }))
  const nativeSettings = { brokerId: 'EGlobalTrade-Classic', connected: false }
  await render({ ...nativeSettings, key: 'native-preset-migration' })
  assert.deepEqual(rowSymbols(), ['EURUSD', 'EURUSD.a', 'USDMXNc'], 'The migrated native folder includes every Market Watch symbol once')
  const watchlistPreference = () => JSON.parse(window.localStorage.getItem('fyodor.technical-watchlist.v1'))
  assert.deepEqual(watchlistPreference(), { symbols: ['EURUSD'], excluded: [], timeframes: ['M1'],
    presets: [`folder:${nativeForex}`], maLines: [] })
  await click('Edit')
  assert.ok(button('Remove Cent symbols › Forex preset'))
  const presetOptions = () => [...host.querySelector('select[aria-label="Market Watch category to add"]').options].slice(1)
    .map(option => [option.value, option.textContent])
  assert.deepEqual(presetOptions(), [[`folder:${nativeStocks}`, 'Cent symbols › Stocks (1)']])
  await select('Market Watch category to add', `folder:${nativeStocks}`)
  await click('Add preset')
  assert.deepEqual(rowSymbols(), ['EURUSD', 'EURUSD.a', 'USDMXNc', 'AAPL.US'])
  await render({ ...nativeSettings, key: 'native-preset-reopened' })
  assert.deepEqual(rowSymbols(), ['EURUSD', 'EURUSD.a', 'USDMXNc', 'AAPL.US'])
  await click('Exclude EURUSD')
  await click('Exclude AAPL.US')
  await click('Edit')
  await click('Remove Cent symbols › Forex preset')
  assert.deepEqual(rowSymbols(), [])
  await select('Market Watch category to add', `folder:${nativeForex}`)
  await click('Add preset')
  assert.deepEqual(rowSymbols(), ['EURUSD', 'EURUSD.a', 'USDMXNc'], 'Re-adding a preset includes all its members')
  assert.ok(button('Include AAPL.US'), 'Adding a preset preserves exclusions outside the category')
  await click('Remove Cent symbols › Forex preset')
  assert.deepEqual(rowSymbols(), ['EURUSD'], 'Removing a preset preserves an individually added symbol')

  quotes = [inFolder('EURUSD', nativeForex), inFolder('EURUSD.a', nativeForex), inFolder('AUDJPY', nativeForex),
    { ...quote('USDX', 5, 'US Dollar Index'), synthetic: true }]
  window.localStorage.setItem('fyodor.technical-watchlist.v1', JSON.stringify({ symbols: [], timeframes: [] }))
  await render({ brokerId: 'Pepperstone-Demo', connected: false, key: 'normalized-presets' })
  await click('Edit')
  assert.deepEqual(presetOptions(), [
    ['majors', 'Forex · Majors (2)'], ['crosses', 'Forex · Crosses (1)'], ['currency-indices', 'Currency indices (1)'],
  ])
  await select('Market Watch category to add', 'crosses')
  await click('Add preset')
  assert.deepEqual(tableRows().map(row => row.slice(0, 2)), [['AUDJPY', 'H1']], 'Presets start on H1 when no timeframe is saved')

  quotes = [quote('AUDUSD', 5, 'Australian Dollar'), quote('EURNOKc', 5, 'Euro / Norwegian Krone'), quote('USDNOKc', 5, 'Dollar / Norwegian Krone')]
  window.localStorage.setItem('fyodor.technical-watchlist.v1', JSON.stringify({ symbols: quotes.map(quote => quote.symbol), timeframes: ['M1'] }))
  scannerFixture = undefined
  let retryClock = start * 1_000
  Date.now = () => retryClock
  missing.set('EURNOKc', 200)
  missing.set('USDNOKc', 404)
  const requestCount = requests.length
  await render({ key: 'missing-technical-history' })
  assert.deepEqual(requests.slice(requestCount).map(({ symbol }) => symbol), ['AUDUSD', 'EURNOKc', 'USDNOKc'])
  assert.equal(host.textContent.match(/Candle history unavailable/g).length, 2)
  retryClock += 4_000
  await React.act(async () => nextPoll())
  assert.deepEqual(requests.slice(requestCount + 3).map(({ symbol }) => symbol), ['AUDUSD'], 'Missing rows back off while healthy symbols keep polling')
  missing.clear()
  retryClock += 56_000
  await React.act(async () => nextPoll())
  assert.deepEqual(requests.slice(requestCount + 4).map(({ symbol }) => symbol), ['AUDUSD', 'EURNOKc', 'USDNOKc'])
  assert.doesNotMatch(host.textContent, /Candle history unavailable/)
  const beforeExclude = requests.length
  await click('Exclude EURNOKc')
  assert.deepEqual(requests.slice(beforeExclude).map(({ symbol }) => symbol), ['AUDUSD', 'USDNOKc'], 'Exclusions remove symbols from polling as well as the table')
  console.log('✓ Technical calculations, guide, trends filter, Context sorting, Market Watch presets and crossover alerts')
} finally {
  Date.now = originalNow
  await React.act(async () => root.unmount())
  await server.close()
  await dom.happyDOM.close()
}
