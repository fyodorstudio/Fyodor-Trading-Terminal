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
let nextPoll
dom.setTimeout = (run, delay) => {
  assert.equal(delay, 4000)
  nextPoll = run
  return 1
}
dom.clearTimeout = () => { nextPoll = undefined }
globalThis.fetch = async (source, { signal }) => {
  assert.equal(new URL(source, document.URL).pathname, '/api/v1/technical/candles')
  const params = new URL(source, document.URL).searchParams
  const { symbol, timeframe, count } = Object.fromEntries(params)
  const step = stepByTimeframe[timeframe]
  const bars = symbol === 'USDJPY.a' ? fixture(150, 149.5, step) :
    fixture(1.1, timeframe === 'H1' ? 1.095 : tick ? 1.106 : 1.105, step)
  requests.push({ symbol, timeframe, count: Number(count), signal })
  return new Response(JSON.stringify({ symbol, timeframe, bars: bars.slice(-Number(count)),
    source_generation: 1, observed_at: 1000 * (bars.at(-1).time + step / 2) }))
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
const tableRows = () => [...host.querySelectorAll('tbody tr')].map(row =>
  [...row.cells].map(cell => cell.textContent.replace(/×$/, '')))
const maColumns = () => [...host.querySelectorAll('thead th')].slice(2).map(cell => cell.firstChild.textContent)

try {
  const { TechnicalDock } = await server.ssrLoadModule('./src/market-data/technical/TechnicalDock.tsx')
  const { BridgeConnectionContext } = await server.ssrLoadModule('./src/system-connectivity/bridge-status/bridge-status-context.ts')
  const { calculateTechnicalReadings } = await server.ssrLoadModule('./src/market-data/technical/technical-readings.ts')
  const { TerminalStatusBar } = await server.ssrLoadModule('./src/terminal-shell/TerminalStatusBar.tsx')
  const { readMaPreferences, saveMaPreferences } = await server.ssrLoadModule('./src/market-data/indicators/ma/ma-preferences.ts')

  const settings = [line(0, 'exponential', 3), line(1, 'simple', 2)]
  const quote = (symbol, precision, description) => ({ symbol, precision, description, bid: 1, ask: 1, dailyChange: null })
  const quotes = [quote('AUDUSD', 5, 'Australian Dollar'), quote('USDJPY.a', 3, 'US Dollar / Japanese Yen')]
  saveMaPreferences({ enabled: false, lines: settings })
  function Dock({ symbol }) {
    const [ma, setMa] = React.useState(readMaPreferences)
    React.useEffect(() => { saveMaPreferences(ma) }, [ma])
    return React.createElement(TechnicalDock, {
      symbol, timeframe: 'M1', lines: ma.lines, quotes,
      onChangeLines: update => setMa(current => ({ ...current, lines: update(current.lines) })),
    })
  }
  const render = ({ key, connected = true, symbol = 'AUDUSD' } = {}) => React.act(async () => root.render(
    React.createElement(BridgeConnectionContext.Provider, {
      value: { connected, generation: 1, brokerId: null, brokerOffsetSeconds: 0 },
    }, React.createElement(Dock, { key, symbol })),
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
  assert.match(host.querySelector('thead').textContent, /EMA 3SMA 2/)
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
  await render({ key: 'reopened', symbol: 'USDJPY.a' })
  assert.equal(tableRows().length, 4, 'The watchlist is independent of the selected chart after reopening')
  assert.deepEqual(maColumns(), ['EMA 3', 'EMA 9', 'SMA 2'], 'Column order survives reopening')
  await click('Edit')
  assert.equal(button('Remove symbol AUDUSD').closest('th').textContent, 'AUDUSD×')
  assert.equal(host.querySelectorAll('tbody [aria-label="Remove symbol AUDUSD"]').length, 1)
  await click('Remove symbol AUDUSD')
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
  console.log('✓ Technical dock search, row removal, MA addition and column order, watchlist persistence, pip distances and consolidation')
} finally {
  await React.act(async () => root.unmount())
  await server.close()
  await dom.happyDOM.close()
}
