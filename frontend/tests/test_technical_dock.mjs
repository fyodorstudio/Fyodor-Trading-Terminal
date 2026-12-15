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
  const step = stepByTimeframe[timeframe]
  const bars = scannerFixture?.(symbol, timeframe) ?? (symbol === 'USDJPY.a' ? fixture(150, 149.5, step) :
    fixture(1.1, timeframe === 'H1' ? 1.095 : tick ? 1.106 : 1.105, step))
  requests.push({ symbol, timeframe, count: Number(count), signal })
  return new Response(JSON.stringify({ symbol, timeframe, bars: bars.slice(-Number(count)),
    source_generation: 1, observed_at: scannerFixture ? Date.now() : 1000 * (bars.at(-1).time + step / 2) }))
}

const button = label => [...host.querySelectorAll('button')].find(node =>
  (node.getAttribute('aria-label') ?? node.textContent) === label)
const click = label => React.act(async () => {
  const node = button(label)
  assert.ok(node && !node.disabled, `Expected enabled button ${label}`)
  node.click()
})
const select = (label, value) => React.act(async () => {
  const node = host.querySelector(`select[aria-label="${label}"]`)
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
const scannerColumns = ['SMA 200', 'EMA 75', 'Crossover', 'Context']
const tableRows = () => [...host.querySelectorAll('tbody tr')].map(row =>
  [...row.cells].filter((_, index) => !scannerColumns.includes(headers()[index])).map(cell => cell.textContent.replace(/×$/, '')))
const maColumns = () => headers().slice(2).filter(name => !scannerColumns.includes(name))
const rowSymbols = () => tableRows().map(([symbol]) => symbol)
const changeCheckbox = label => React.act(async () => {
  const control = [...host.querySelectorAll('label')].find(node => node.textContent.trim() === label)?.querySelector('input[type="checkbox"]')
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

  const settings = [line(0, 'exponential', 3), line(1, 'simple', 2)]
  const quote = (symbol, precision, description) => ({ symbol, precision, description, bid: 1, ask: 1, dailyChange: null })
  let quotes = [quote('AUDUSD', 5, 'Australian Dollar'), quote('USDJPY.a', 3, 'US Dollar / Japanese Yen')]
  const navigation = []
  saveMaPreferences({ enabled: false, lines: settings })
  function Dock({ symbol, visible }) {
    const [ma, setMa] = React.useState(readMaPreferences)
    React.useEffect(() => { saveMaPreferences(ma) }, [ma])
    return React.createElement(TechnicalDock, {
      symbol, timeframe: 'M1', lines: ma.lines, quotes, visible, onSelectChart: (...selection) => navigation.push(selection),
      onChangeLines: update => setMa(current => ({ ...current, lines: update(current.lines) })),
    })
  }
  const render = ({ key, connected = true, symbol = 'AUDUSD', visible = true, brokerId = null,
    preference = defaultTimeDisplayPreference } = {}) => React.act(async () => root.render(
    React.createElement(BridgeConnectionContext.Provider, {
      value: { connected, generation: 1, brokerId, brokerOffsetSeconds: 0 },
    }, React.createElement(DisplayClockProvider, { brokerId, brokerOffsetSeconds: 0, preference },
      React.createElement(Dock, { key, symbol, visible }))),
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
  assert.deepEqual(tableRows(), [['AUDUSD', 'M1', 'ABOVE (25)', 'ABOVE (25)']])
  assert.deepEqual(headers(), ['Symbol', 'TF', 'SMA 200', 'EMA 75', 'EMA 3', 'SMA 2', 'Crossover', 'Context'])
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
    ['USDJPY.a', 'M1', 'BELOW (25)', 'BELOW (40)', 'BELOW (25)'],
    ['USDJPY.a', 'H1', 'BELOW (25)', 'BELOW (40)', 'BELOW (25)'],
  ])
  assert.deepEqual(headers().slice(-2), ['Crossover', 'Context'], 'Extra MA columns stay to the left of the event and context')
  await click('TF')
  await click('TF')
  assert.deepEqual(tableRows().map(([, frame]) => frame), ['H1', 'H1', 'M1', 'M1'])
  await click('Symbol')
  await click('Symbol')
  assert.deepEqual(rowSymbols(), ['USDJPY.a', 'USDJPY.a', 'AUDUSD', 'AUDUSD'])
  await click('EMA 3')
  assert.deepEqual(tableRows().map(row => row[2]), ['BELOW (25)', 'BELOW (25)', 'BELOW (25)', 'ABOVE (25)'])
  await click('EMA 3')
  assert.equal(tableRows()[0][2], 'ABOVE (25)', 'MA sort reverses the signed price-to-MA distance')
  await render({ key: 'reopened', symbol: 'USDJPY.a' })
  assert.equal(tableRows().length, 4, 'The watchlist is independent of the selected chart after reopening')
  assert.deepEqual(maColumns(), ['EMA 3', 'EMA 9', 'SMA 2'], 'Column order survives reopening')
  await click('Edit')
  assert.equal(button('Remove symbol AUDUSD').closest('th').textContent, 'AUDUSD×')
  assert.equal(host.querySelectorAll('tbody [aria-label="Remove symbol AUDUSD"]').length, 1)
  await click('Remove symbol AUDUSD')
  assert.equal(navigation.length, 2, 'Remove controls do not open the chart')
  await type('Search symbols to add', 'audusd')
  await React.act(async () => input('Search symbols to add').dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  assert.equal(tableRows().filter(row => row[0] === 'AUDUSD').length, 2, 'Enter adds the matched symbol across the selected timeframes')
  await click('Remove symbol AUDUSD')
  await click('Remove timeframe M1')
  assert.deepEqual(tableRows(), [['USDJPY.a', 'H1', 'BELOW (25)', 'BELOW (40)', 'BELOW (25)']])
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
  assert.equal(snapshot(3).context, '', 'A touch with no usable lookback has no context label')
  assert.deepEqual(snapshot(4).cross, { time: touching[3].time, direction: 'up' })
  assert.deepEqual(snapshot(5).cross, { time: touching[4].time, direction: 'down' })
  const between = [20, 18, 16, 14, 12, 8, 4, 5.95].map((price, index) => candle(price, index))
  const gapContext = closedCount => calculateTechnicalSnapshot(between, closedCount,
    [line(0, 'exponential', 2), line(1, 'simple', 3)], { ema: 0, sma: 1 })
  const expanding = gapContext(7)
  assert.ok(expanding.readings[0].distance > 0 && expanding.readings[1].distance < 0)
  assert.equal(expanding.comparison.context, 'Gap Expanding', 'Price between the MAs does not override the closed gap')
  assert.equal(gapContext(8).comparison.context, 'Gap Contracting', 'The live contraction is labeled after its candle closes')
  const chopContext = bars => calculateTechnicalSnapshot(bars, bars.length - 1, lengths, { ema: 1, sma: 0 }).comparison.context
  assert.equal(chopContext(breakout), 'Gap Contracting')
  assert.equal(chopContext(choppy), 'Consolidating', 'Chop around the comparison averages wins over the same contracting gap')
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
  const falling = Array.from({ length: 210 }, (_, index) => candle(1.3 - index * 0.001, index))
  const surge = candle(4.03, falling.length)
  const retrace = candle(1.08, falling.length + 1)
  let closed = false
  let reversed = false
  Date.now = () => ((reversed ? retrace.time : surge.time) + (closed ? 65 : 30)) * 1000
  scannerFixture = symbol => {
    const bars = reversed ? [...falling, surge, retrace] : [...falling, surge]
    return bars.map(bar => symbol === 'USDJPY.a'
      ? { time: bar.time, close: bar.close * 100, open: bar.open * 100, high: bar.high * 100, low: bar.low * 100 }
      : bar)
  }
  window.localStorage.setItem('fyodor.technical-watchlist.v1', JSON.stringify({ symbols: ['AUDUSD'], timeframes: ['M1'] }))
  await render({ key: 'scanner' })
  assert.match(host.querySelector('.technical-crossover').textContent, /No cross in historyGap \+/)
  await click('Recent crosses')
  assert.match(host.textContent, /No confirmed crosses in the last 24 hours/)
  await click('Recent crosses')
  await click('Edit')
  await changeCheckbox('FX majors & crosses')
  assert.match(host.textContent, /2 FX pairs visible in MT5 Market Watch/)
  await click('Done')
  await click('Alarm setting')
  await changeCheckbox('Play sound')
  assert.equal(audioPlays, 0, 'A forming cross and loaded history are silent')
  await select('Crossover alert sound', 'soft-chime')
  assert.equal(JSON.parse(window.localStorage.getItem('fyodor.technical-alarm.v1')).soundId, 'soft-chime')
  await select('Crossover alert sound', 'pulse')
  await render({ key: 'scanner', visible: false })
  closed = true
  await React.act(async () => nextPoll())
  assert.equal(audioPlays, 2, 'Two pairs confirming in one scan share one Pulse chime of two tones')
  await React.act(async () => nextPoll())
  assert.equal(audioPlays, 2, 'Polling the same closed candle does not replay the chime')
  await render({ key: 'scanner', symbol: 'USDJPY.a' })
  assert.match(host.querySelector('.technical-cross-event').textContent, /↑ Crossed up · just now · confirmed 12:44\s+AM/)
  assert.equal(host.querySelector('.technical-cross-event time').getAttribute('datetime'), '2026-09-21T17:44:20.000Z')
  assert.deepEqual([...host.querySelectorAll('.technical-gap')].map(gap => gap.textContent), ['Gap +1.7 pips', 'Gap +1.7 pips'])
  assert.equal(host.querySelector('[aria-label="Open USDJPY.a M1 chart"]').getAttribute('aria-current'), 'true')
  await click('Recent crosses')
  assert.equal(host.querySelectorAll('.technical-cross-event[data-direction="up"]').length, 2)
  await render({ key: 'scanner', connected: false })
  await render({ key: 'scanner' })
  assert.equal(audioPlays, 2, 'Reconnecting quietly reloads existing crosses')
  await render({ key: 'scanner-reload', visible: false })
  assert.equal(audioPlays, 2, 'Reloading with sound armed keeps historic crosses silent')
  await render({ key: 'scanner-reload' })
  await click('Alarm setting')
  await changeCheckbox('All watched')
  await changeCheckbox('M1')
  reversed = true
  await React.act(async () => nextPoll())
  assert.equal(host.querySelectorAll('.technical-cross-event[data-direction="down"]').length, 2)
  assert.equal(audioPlays, 2, 'The timeframe filter mutes the chime while the table still shows the cross')
  Date.now = () => (retrace.time + 65) * 1000 + 24 * 60 * 60_000
  await render({ key: 'older-cross', preference: { mode: 'utc', utcOffsetMinutes: 0, hour12: false } })
  assert.equal(host.querySelector('.technical-cross-event').textContent, '↓ Crossed down · 1d ago · confirmed Sep 21, 2026, 17:45')

  quotes = [...quotes, quote('EURUSD', 5, 'Euro'), quote('USDCHF', 5, 'Swiss Franc')]
  const afterFall = prices => [...falling, ...prices.map((price, index) => candle(price, falling.length + index))]
  const bySymbol = {
    AUDUSD: afterFall([4.03, 5, 6, 7, 8]),
    'USDJPY.a': afterFall([1.09, 5, 1.1, 1.1, 1.1, 1.1]).map(bar =>
      ({ ...bar, open: bar.open * 100, high: bar.high * 100, low: bar.low * 100, close: bar.close * 100 })),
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
  await click('Crossover')
  assert.equal(sorted('Crossover'), 'descending')
  assert.deepEqual(rowSymbols(), ['EURUSD', 'USDJPY.a', 'AUDUSD', 'USDCHF'])
  await click('Crossover')
  assert.equal(sorted('Crossover'), 'ascending')
  assert.deepEqual(rowSymbols(), ['AUDUSD', 'USDJPY.a', 'EURUSD', 'USDCHF'], 'Rows without a cross stay at the bottom')
  await click('Recent crosses')
  assert.deepEqual(rowSymbols(), ['AUDUSD', 'USDJPY.a', 'EURUSD'], 'Recent crosses respects the selected sort')
  await click('Recent crosses')
  for (const [labels, symbols] of [
    [['Gap Expanding', 'Gap Contracting', 'Consolidating', '—'], ['AUDUSD', 'USDJPY.a', 'EURUSD', 'USDCHF']],
    [['Gap Contracting', 'Consolidating', 'Gap Expanding', '—'], ['USDJPY.a', 'EURUSD', 'AUDUSD', 'USDCHF']],
    [['Consolidating', 'Gap Expanding', 'Gap Contracting', '—'], ['EURUSD', 'AUDUSD', 'USDJPY.a', 'USDCHF']],
  ]) {
    await click('Context')
    assert.equal(sorted('Context'), 'other')
    assert.deepEqual(rowSymbols(), symbols)
    assert.deepEqual([...host.querySelectorAll('tbody tr td:last-child')].map(cell => cell.textContent), labels)
  }
  console.log('✓ Technical dock watchlist, pinned columns, header sorting, crossover timestamps and background sound')
} finally {
  Date.now = originalNow
  await React.act(async () => root.unmount())
  await server.close()
  await dom.happyDOM.close()
}
