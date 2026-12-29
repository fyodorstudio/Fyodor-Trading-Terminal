import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { createServer } from 'vite'
import { Window } from 'happy-dom'

const dom = new Window({ url: 'http://localhost:5173' })
const globals = { window: dom, document: dom.document, HTMLElement: dom.HTMLElement, Node: dom.Node,
  navigator: dom.navigator, IS_REACT_ACT_ENVIRONMENT: true }
const previous = new Map([...Object.keys(globals), 'AudioContext', 'fetch'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
const server = await createServer({ root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), server: { middlewareMode: true, hmr: false } })
const { createRoot } = await import('react-dom/client')
const host = document.createElement('div'); document.body.appendChild(host)
const root = createRoot(host)
let soundStarts = 0, soundStops = [], closes = 0, blocked = false
const scheduledTones = [], gains = []
globalThis.AudioContext = class {
  _state = 'suspended'; currentTime = 10; destination = {}
  get state() { return blocked ? 'suspended' : this._state }
  async resume() { if (blocked) throw new Error('Audio blocked'); this._state = 'running' }
  async close() { closes++; this._state = 'closed' }
  createOscillator() {
    const node = { frequency: { setValueAtTime(value) { node.pitch = value } }, connect() {}, disconnect() {},
      start(at) { soundStarts++; scheduledTones.push({ waveform: node.type, pitch: node.pitch, at }) }, stop(at) { soundStops.push(at) } }
    return node
  }
  createGain() { const node={ gain: { value:0,setValueAtTime(value) { this.value=value }, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} };gains.push(node);return node }
}
const quote = (symbol, bid) => ({ symbol, bid, ask: bid + .0001, precision: 5, description: symbol, dailyChange: 0 })
const lines = new Set()
const seriesApi = { createPriceLine(options) { const line = { options, applyOptions(next) { Object.assign(options, next) } }; lines.add(line); return line }, removePriceLine(line) { lines.delete(line) } }
let api, renderCount = 0
const selectedSymbols = []
try {
  const { usePriceAlerts } = await server.ssrLoadModule('./tests/fixtures/use-price-alerts.mjs')
  const { PriceAlertLines } = await server.ssrLoadModule('./src/price-alerts/PriceAlertLines.tsx')
  const { PriceAlertsDock } = await server.ssrLoadModule('./src/price-alerts/PriceAlertsDock.tsx')
  const { evaluatePriceAlerts, readPriceAlerts, priceAlertStorageKey } = await server.ssrLoadModule('./src/price-alerts/price-alert-store.ts')
  const { maAlertTarget } = await server.ssrLoadModule('./src/price-alerts/ma-alert.ts')
  const { createMaCalculator } = await server.ssrLoadModule('./src/market-data/indicators/ma/ma-calculation.ts')
  const { priceAlertSounds } = await server.ssrLoadModule('./src/price-alerts/price-alert-tones.ts')
  const { trendAlertPoints, trendAlertPrice } = await server.ssrLoadModule('./src/price-alerts/trend-alert.ts')
  const { createZoneAlert } = await server.ssrLoadModule('./src/price-alerts/zone-alert.ts')
  const { createTrendAlertScale, extendTrendAlertScale } = await server.ssrLoadModule('./src/price-alerts/trend-alert-scale.ts')
  const { drawingTimeToLogical } = await server.ssrLoadModule('./src/market-data/chart-drawings/drawing-coordinates.ts')
  const base = 1_700_000_000_000, chartOrigin = 1_700_007_200
  const point = (seconds, price) => ({ time: chartOrigin + seconds, price })
  const trend = trendAlertPoints([point(10, 2), point(0, 1)])
  assert.deepEqual(trend, [point(0, 1), point(10, 2)], 'Reverse drags normalize to the same segment')
  assert.equal(trendAlertPrice(trend, chartOrigin + 5), 1.5)
  assert.equal(trendAlertPoints([point(0, 1), point(0, 2)]), undefined, 'A vertical segment has no unique alert price')
  const active = { id: 'trend', brokerId: 'Broker A', symbol: 'EURUSD', price: 1, trend, direction: null,
    label: 'supply', precision: 5, status: 'armed', createdAt: base - 2000, triggeredAt: null, triggeredBid: null }
  const zone = createZoneAlert([point(10, 2), point(0, 1)], 'H1', 5)
  assert.deepEqual(zone.points, [point(0, 1), point(10, 2)], 'A reverse drag creates the same zone')
  assert.equal(createZoneAlert([point(0, 1), point(10, 1.000001)], 'H1', 5), undefined, 'A zone needs two distinct prices at quote precision')
  assert.equal(createZoneAlert([point(0, 1), point(0, 2)], 'H1', 5), undefined, 'A zone needs a visible width')
  const { price: _price, trend: _trend, label: _label, ...alertFields } = active
  let zoneAlerts = [{ ...alertFields, id: 'zone', zone }]
  const zoneSamples = new Map()
  const observeZone = (seconds, bid, broker = 'Broker A', latency = 0) => {
    const tickAt = base + seconds * 1000
    const quotes = bid == null ? [] : [{ ...quote('EURUSD', bid), tickAt, tickChartTime: chartOrigin + seconds }]
    const result = evaluatePriceAlerts(zoneAlerts, broker, quotes, tickAt + latency, null,
      undefined, undefined, undefined, undefined, zoneSamples)
    zoneAlerts = result.alerts
    assert.equal(zoneAlerts[0].status, 'armed')
    return result.triggered.map(alert => alert.triggeredBid)
  }
  assert.deepEqual(observeZone(20, 0.9), [], 'The initial outside sample is silent')
  assert.deepEqual(observeZone(21, 2.1), [], 'A jump across the zone with no observed entry stays outside')
  assert.deepEqual(observeZone(22, 2), [2], 'The upper edge is inside even past the rectangle’s right edge')
  assert.deepEqual(observeZone(23, 1), [], 'The lower edge is also inside')
  assert.deepEqual(observeZone(22, 0.9), [], 'An out-of-order quote does not fire or rewind the baseline')
  assert.deepEqual(observeZone(24, 0.9), [0.9], 'Leaving the zone fires without rearming')
  assert.deepEqual(observeZone(25, 1.5), [1.5], 'Re-entering fires again')
  assert.deepEqual(observeZone(26, 1.5), [], 'Repeated inside quotes are silent')
  assert.deepEqual(observeZone(27, 0.9, 'Broker B'), [], 'Broker changes cannot trigger another broker’s alert')
  assert.deepEqual(observeZone(28, 0.9), [], 'The first quote after a broker change is silent')
  assert.deepEqual(observeZone(29, 1.5, 'Broker A', 16_000), [], 'Stale quotes cannot trigger')
  assert.deepEqual(observeZone(46, 1.5), [], 'The first quote after stale data establishes a new baseline')
  assert.deepEqual(observeZone(62, 2.1), [], 'A long gap establishes a new baseline even when missing samples are not reported')
  function evaluateTrend(rows, overrides = {}) {
    const samples = new Map()
    let alerts = [{ ...active, ...overrides }]
    const fired = []
    for (const [seconds, bid, latency = 0] of rows) {
      const tickAt = base + seconds * 1000
      const quotes = bid == null ? [] : [{ ...quote('EURUSD', bid), tickAt, tickChartTime: chartOrigin + seconds }]
      const result = evaluatePriceAlerts(alerts, 'Broker A', quotes, tickAt + latency, null, samples)
      alerts = result.alerts
      fired.push(...result.triggered)
    }
    return fired
  }
  assert.equal(evaluateTrend([[5, 1.5]]).length, 1, 'An exact first fresh touch fires')
  assert.equal(evaluateTrend([[3, 1.5], [7, 1.5], [8, 1.3]]).length, 1, 'A rising line crosses even when Bid stays constant; alerts fire once')
  assert.equal(evaluateTrend([[3, 1.1], [7, 1.8]]).length, 1, 'Every alert label can cross from below')
  assert.equal(evaluateTrend([[3, 1.8], [7, 1.1]], { trend: [point(0, 2), point(10, 1)] }).length, 1, 'Descending line')
  assert.equal(evaluateTrend([[8, 1.9], [12, 1.7]]).length, 1, 'A crossing between samples can occur just before the segment ends')
  assert.equal(evaluateTrend([[8, 2.2], [12, 1.9]]).length, 0, 'A crossing after the segment ends does not fire')
  assert.equal(evaluateTrend([[8, 2.2], [12, 1.9]], { trendRay: true }).length, 1, 'An MSV2 alert keeps monitoring beyond its anchor')
  assert.equal(evaluateTrend([[-2, .5], [2, 1.05]]).length, 0, 'A crossing before the segment starts does not fire')
  assert.equal(evaluateTrend([[3, 1.9], [4, null], [7, 1.1]]).length, 0, 'Missing quotes reset the crossing baseline')
  assert.equal(evaluateTrend([[5, 1.5, 16_000]]).length, 0, 'Stale touches do not fire')
  assert.equal(evaluateTrend([[3, 1.9], [7, 1.1]], { trendArmedAt: base + 6_000 }).length, 0, 'Rearming excludes crossings before the arm time')
  assert.equal(evaluateTrend([[3, 1.1], [2, 1.8]]).length, 0, 'Out-of-order quotes do not fire')
  const spacedBars = [0, 3600, 14400, 18000].map(seconds => point(seconds, 1))
  const spacedTrend = [point(0, 1), point(21600, 5)]
  const spacedScale = createTrendAlertScale('H1', spacedBars, chartOrigin)
  for (const seconds of [0, 3600, 7200, 14400, 18000, 19800, 21600]) {
    const time = chartOrigin + seconds
    assert.ok(Math.abs(trendAlertPrice(spacedTrend, time, spacedScale) - (1 + drawingTimeToLogical(time, spacedBars, 3600))) < 1e-9,
      'The threshold matches a single straight line in chart coordinates, even inside gaps and in future space')
  }
  assert.equal(evaluateTrend([[14400, 3]], { trend: spacedTrend, trendScale: spacedScale }).length, 1, 'Bid at the straight chart line plays the alert')
  assert.equal(evaluateTrend([[14400, trendAlertPrice(spacedTrend, chartOrigin + 14400)]], { trend: spacedTrend, trendScale: spacedScale }).length, 0,
    'The old elapsed-time level cannot trigger at the wrong chart price')
  assert.equal(evaluateTrend([[14395, 3.001], [14400, 2.999]], { trend: spacedTrend, trendScale: spacedScale }).length, 1,
    'Crossings across adjacent candle coordinates still fire between samples')
  assert.equal(evaluateTrend([[3595, 1.9988], [3605, 2.00065]], { trend: spacedTrend, trendScale: spacedScale }).length, 1,
    'A crossing can reverse at a spacing change even when both samples are on the same side')
  const beforeGap = createTrendAlertScale('H1', spacedBars.slice(0, 2), chartOrigin)
  assert.equal(extendTrendAlertScale(beforeGap, spacedBars.slice(2)), beforeGap, 'An unverified hole is never assumed to be market closure')
  assert.deepEqual(extendTrendAlertScale(beforeGap, spacedBars.slice(1)), spacedScale, 'Overlapping candles confirm newly formed session gaps')
  const rayAnchors = [point(0, 1), point(3600, 2)]
  assert.equal(evaluateTrend([[14400, 3]], { trend: rayAnchors, trendScale: beforeGap, trendRay: true }).length, 0,
    'A projected alert waits for candle spacing beyond its second anchor')
  assert.equal(evaluateTrend([[14400, 3]], { trend: rayAnchors, trendScale: spacedScale, trendRay: true }).length, 1,
    'The projected alert retains its original slope through a newly confirmed gap')
  const ma = { mode: 'simple', length: 175, timeframe: 'M1' }
  const maBars = Array.from({ length: 176 }, (_, i) => ({ time: chartOrigin - (175 - i) * 60, open: 0.6, high: 0.61, low: 0.59, close: 0.6 }))
  assert.equal(maAlertTarget(maBars.slice(-174), ma), undefined, 'A short candle window has no SMA target')
  for (const mode of ['simple', 'exponential']) {
    const settings = { ...ma, mode }
    for (const bars of [maBars.slice(-175), maBars]) {
      const bid = 0.61
      const liveBars = [...bars.slice(0, -1), { ...bars.at(-1), close: bid }]
      const expected = createMaCalculator().sync(liveBars, settings, 'M1').points.at(-1).value
      assert.ok(Math.abs(maAlertTarget(bars, settings).priceAt(bid) - expected) < 1e-12, `${mode} uses the forming candle close`)
    }
  }
  const maRecord = { id: 'ma', brokerId: 'Broker A', symbol: 'CADCHF', ma, direction: null,
    precision: 5, status: 'armed', createdAt: base, triggeredAt: null, triggeredBid: null }
  function evaluateMa(rows, overrides = {}) {
    const samples = new Map()
    let alerts = [{ ...maRecord, ...overrides }]
    const fired = []
    for (const [seconds, bid, latency = 0, candles = maBars] of rows) {
      const tickAt = base + seconds * 1000
      const quotes = bid == null ? [] : [{ ...quote('CADCHF', bid), tickAt, tickChartTime: chartOrigin + seconds }]
      const targets = new Map([['ma', maAlertTarget(candles, ma)]])
      const result = evaluatePriceAlerts(alerts, 'Broker A', quotes, tickAt + latency, null, undefined, undefined, targets, samples)
      alerts = result.alerts
      fired.push(...result.triggered)
    }
    return fired
  }
  assert.equal(evaluateMa([[1, 0.6]]).length, 1, 'A fresh exact SMA touch fires')
  assert.equal(evaluateMa([[1, 0.59], [2, 0.61], [3, 0.59]]).length, 1, 'A sampled upward cross fires once')
  assert.equal(evaluateMa([[1, 0.61], [2, 0.59]]).length, 1, 'A sampled downward cross fires')
  assert.equal(evaluateMa([[1, 0.59], [2, null], [3, 0.61]]).length, 0, 'An interruption clears the crossing baseline')
  assert.equal(evaluateMa([[1, 0.59], [17, 0.61]]).length, 0, 'A gap between quotes clears the crossing baseline')
  assert.equal(evaluateMa([[1, 0.6, 16_000]]).length, 0, 'A stale touch is ignored')
  assert.equal(evaluateMa([[1, 0.6]], { maArmedAt: base + 2000 }).length, 0, 'A touch before rearm is ignored')
  assert.equal(evaluateMa([[61, 0.6], [62, 0.6, 0, maBars.slice(-174)]]).length, 0, 'Waits for the new candle and sufficient history')
  const nextMaBars = [...maBars, { ...maBars.at(-1), time: chartOrigin + 60 }]
  assert.equal(evaluateMa([[59, 0.59], [61, 0.61], [61, 0.61, 0, nextMaBars]]).length, 1,
    'Evaluates a rollover quote when the aligned candle becomes available')
  assert.equal(evaluateMa([[59, 0.59], [61, 0.61], [62, 0.59, 0, nextMaBars]])[0]?.triggeredBid, 0.61,
    'A reversal during the candle read preserves the sampled MA cross and its Bid')
  const saved = () => JSON.parse(dom.localStorage.getItem(priceAlertStorageKey))
  function Harness({ broker = 'Broker A', quotes = [quote('EURUSD', 1.1)], live = true, symbol = 'EURUSD' }) {
    const controller = usePriceAlerts(broker, quotes, live)
    React.useEffect(() => { api = controller; renderCount++ })
    return React.createElement(React.Fragment, null,
      React.createElement(PriceAlertLines, { seriesApi, alerts: controller.brokerAlerts, symbol, dragEnabled: false, selectedAlertId: controller.selectedAlertId }),
      React.createElement(PriceAlertsDock, { controller, brokerId: broker, symbols: quotes, selectedSymbol: symbol, timeframe: 'H1',
        drawingEnabled: Boolean(broker && live), drawingTool: null, onSelectSymbol: symbol => selectedSymbols.push(symbol), onCreate() {} }))
  }
  const render = (props = {}, key = 'session') => React.act(async () => root.render(React.createElement(Harness, { ...props, key })))
  const command = fn => React.act(async () => { await fn() })
  const click = node => command(() => { assert.ok(node); node.click() })
  const rowButton = (row, label) => [...row.querySelectorAll('.price-alert-actions button')].find(node => node.getAttribute('aria-label').startsWith(`${label} `))
  const inputProps = input => input[Object.keys(input).find(key => key.startsWith('__reactProps'))]
  const rename = row => command(() => row.querySelector('.price-alert-title').dispatchEvent(new dom.MouseEvent('dblclick', { bubbles: true })))
  let up, down, other
  await render()
  await command(() => api.enableSound())
  assert.equal(api.volume,30)
  await command(()=>api.setVolume(17))
  assert.equal(saved().volume,17)
  assert.equal(gains[0].gain.value,.17,'Master gain applies user volume to preset playback')
  await command(()=>api.setVolume(0));assert.equal(gains[0].gain.value,0)
  await command(()=>api.setVolume(17))
  const stableAdd = api.addAlert
  await command(() => { up = api.addAlert('EURUSD', 1.2, 5); down = api.addAlert('EURUSD', 1, 5); other = api.addAlert('GBPUSD', 1.3, 5) })
  assert.equal(lines.size, 2)
  assert.equal(saved().alerts.length, 3)
  assert.equal(saved().duration, 3)
  assert.equal(saved().soundId, 'thin')
  assert.deepEqual([...host.querySelectorAll('.price-alert-group')].map(group => [group.querySelector('.price-alert-group-title span').textContent, group.querySelectorAll('.price-alert-row').length]),
    [['GBPUSD', 1], ['EURUSD', 2]], 'Each pair has a single group with all of its alerts')
  assert.deepEqual([...host.querySelector('[aria-label="Price alert sound"]').options].map(option => option.textContent),
    ['Thin', 'Bell', 'Double beep', 'Digital', 'Pulse', 'Triple beep', 'Doorbell', 'Rising chime', 'Falling chime', 'Sonar', 'Buzzer', 'Soft chime'])
  const upRow = [...host.querySelectorAll('.price-alert-row')].find(row => row.querySelector('.price-alert-title').textContent === 'EURUSD Crossing 1.20000')
  assert.equal(upRow.querySelector('.price-alert-state').textContent, 'Active')
  assert.equal(upRow.querySelector('.price-alert-actions').querySelectorAll('button').length, 2, 'Only lifecycle and trash icons remain')
  assert.equal(upRow.querySelector('.price-alert-actions select').value, '', 'Existing horizontal alerts start unlabeled')
  assert.equal(upRow.querySelector('.price-alert-details'), null, 'Rows have no expandable details')
  assert.equal(upRow.querySelector('input[type="number"]'), null, 'Price editing uses the chart line')
  assert.ok([...upRow.querySelectorAll('.price-alert-actions button')].every(node => node.querySelector('svg') && !node.textContent.trim()), 'Actions use icons with accessible labels')
  const beforeSelection = JSON.stringify(saved())
  await click(upRow.querySelector('.price-alert-summary'))
  assert.deepEqual(selectedSymbols, ['EURUSD'], 'Clicking the alert block opens its chart')
  assert.equal(api.selectedAlertId, up)
  assert.equal(upRow.querySelector('.price-alert-summary').getAttribute('aria-pressed'), 'true')
  assert.equal([...lines].find(line => line.options.price === 1.2).options.color, '#0891b2')
  assert.equal([...lines].find(line => line.options.price === 1).options.color, '#b45309')
  await command(() => api.selectAlert(down))
  assert.equal([...lines].find(line => line.options.price === 1.2).options.color, '#b45309', 'The previously selected line returns to its normal color')
  assert.equal([...lines].find(line => line.options.price === 1).options.color, '#0891b2')
  assert.equal(host.querySelectorAll('.price-alert-row.selected').length, 1)
  await command(() => api.selectAlert(up))
  assert.equal(JSON.stringify(saved()), beforeSelection, 'Selection is presentation state and never rewrites saved alerts')
  assert.equal(upRow.querySelector('.price-alert-summary').hasAttribute('aria-expanded'), false)
  await click(rowButton(upRow, 'Pause'))
  assert.equal(upRow.querySelector('.price-alert-state').textContent, 'Stopped — Paused')
  assert.equal([...lines].find(line => line.options.price === 1.2).options.color, '#0891b2', 'The selected paused line remains highlighted')
  await click(rowButton(upRow, 'Resume'))
  assert.deepEqual(selectedSymbols, ['EURUSD'], 'Icon actions never open or switch charts')
  await rename(upRow)
  const nameInput = upRow.querySelector('[aria-label="Alert name for EURUSD"]')
  assert.equal(nameInput.value, 'EURUSD', 'Double-clicking starts from the pair so a name can be appended')
  const nameProps = inputProps(nameInput)
  await command(() => nameProps.onChange({ target: { value: '  London breakout  ' } }))
  await command(() => upRow.querySelector('form').dispatchEvent(new dom.Event('submit', { bubbles: true, cancelable: true })))
  assert.equal(saved().alerts.find(item => item.id === up).name, 'London breakout')
  assert.equal(upRow.querySelector('.price-alert-title').textContent, 'London breakout')
  assert.ok(upRow.querySelector('.price-alert-meta').textContent.includes('EURUSD Crossing 1.20000'), 'Named alerts keep their symbol and price visible')
  assert.equal([...lines].find(line => line.options.price === 1.2).options.title, '', 'Renaming keeps the chart line free of text')
  await rename(upRow)
  await command(() => inputProps(upRow.querySelector('input')).onChange({ target: { value: 'Cancelled edit' } }))
  await command(() => upRow.querySelector('input').dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.equal(saved().alerts.find(item => item.id === up).name, 'London breakout', 'Escape cancels inline naming')
  assert.equal(upRow.querySelector('input'), null)
  await command(() => upRow.querySelector('.price-alert-summary').dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'F2', bubbles: true })))
  await command(() => inputProps(upRow.querySelector('input')).onChange({ target: { value: 'EURUSD TEST' } }))
  await command(() => inputProps(upRow.querySelector('input')).onBlur())
  assert.equal(saved().alerts.find(item => item.id === up).name, 'EURUSD TEST', 'Leaving the name field saves without a separate button')
  await command(() => api.renameAlert(up, 'London breakout'))
  assert.equal(api.alerts.find(item => item.id === up).direction, 'above')
  assert.equal(api.alerts.find(item => item.id === down).direction, 'below')
  assert.equal(api.alerts.find(item => item.id === other).direction, null)
  const before = api.alerts
  const evaluation = evaluatePriceAlerts(before, 'Broker A', [quote('EURUSD', 1.15)], 100)
  assert.equal(evaluation.alerts, before, 'Unchanged evaluation preserves the saved state identity')
  assert.equal(evaluatePriceAlerts(before, 'Broker A', [quote('EURUSD', .99)], 100).triggered[0].id, down, 'Downward crossings trigger too')
  for (const bid of [NaN, Infinity, 0, -1]) {
    assert.equal(evaluatePriceAlerts(before, 'Broker A', [quote('EURUSD', bid)], 100).alerts, before, 'Invalid quotes never trigger or change the baseline')
  }
  assert.ok(host.textContent.includes('Waiting for quote'), 'Missing quotes are disclosed for individual alerts')
  const stableQuotes = [quote('EURUSD', 1.15)]
  await render({ quotes: stableQuotes })
  assert.equal(api.addAlert, stableAdd, 'Quote polling does not recreate chart drawing callbacks')
  const rendered = renderCount
  await render({ quotes: stableQuotes })
  assert.equal(renderCount, rendered + 1, 'No effect-driven render or polling timer for unchanged alerts')
  await render({ quotes: [quote('EURUSD', 1.21)], live: false })
  assert.equal(api.alerts.find(item => item.id === up).status, 'armed', 'Stale data cannot trigger')
  await render({ quotes: [quote('EURUSD', 1.21)], broker: 'Broker B' })
  assert.equal(api.alerts.find(item => item.id === up).status, 'armed', 'Other brokers cannot trigger')
  assert.equal(lines.size, 0, 'Other brokers do not display saved lines')
  assert.equal(api.selectedAlertId, null, 'Selections never highlight a different broker')
  let brokerBAlert
  await command(() => { brokerBAlert = api.addAlert('EURUSD', 1.5, 5); api.selectAlert(brokerBAlert) })
  assert.equal(host.querySelectorAll('.price-alert-group').length, 1, 'Only the connected broker starts expanded')
  await click(host.querySelector('[aria-label="Expand Broker A alerts"]'))
  assert.equal(host.querySelectorAll('.price-alert-group').length, 3, 'The same pair on different brokers gets separate groups')
  assert.ok(host.querySelector('[aria-label="EURUSD price alerts · Broker A"]'))
  assert.ok(host.querySelector('[aria-label="EURUSD price alerts · Broker B"]'))
  const beforeWrongBrokerClick = selectedSymbols.length
  await click([...host.querySelectorAll('.price-alert-summary')].find(node => node.getAttribute('aria-label').includes('London breakout')))
  assert.equal(selectedSymbols.length, beforeWrongBrokerClick, 'An alert from another broker cannot open the wrong broker chart')
  assert.equal(api.selectedAlertId, brokerBAlert, 'Clicking a foreign-broker row cannot change the selection')
  await command(() => api.deleteAlert(brokerBAlert))
  assert.equal(api.selectedAlertId, null, 'Deleting the selected alert clears its highlight')
  assert.equal(host.querySelectorAll('.price-alert-group').length, 2, 'Empty groups disappear after deletion')
  await render({ quotes: [quote('EURUSD', 1.21)] })
  assert.equal(api.alerts.find(item => item.id === up).status, 'triggered', 'A sampled jump over the target triggers')
  assert.equal(api.alerts.find(item => item.id === up).triggeredBid, 1.21)
  assert.equal(lines.size, 2, 'Triggered lines remain at their saved price')
  await command(() => api.selectAlert(up))
  assert.equal([...lines].find(line => line.options.price === 1.2).options.color, '#9333ea', 'Triggered purple takes precedence over selection cyan')
  assert.equal(soundStarts, 6, 'Three seconds schedules six thin-chime pulses')
  const triggeredRow = host.querySelector('.price-alert-row.triggered')
  assert.equal(host.querySelector('.price-alert-row'),triggeredRow,'An older-created alert moves ahead of newer alerts when triggered')
  assert.equal(triggeredRow.querySelector('.price-alert-state').textContent, 'Stopped — Triggered')
  assert.equal(triggeredRow.querySelector('time').getAttribute('title'), 'Asia/Jakarta (UTC+07:00)')
  assert.ok(rowButton(triggeredRow, 'Rearm')?.querySelector('svg'), 'Triggered alerts expose a rearm icon beside trash')
  assert.ok(soundStops.every(end => end <= 13), 'Playback ends within the selected duration')
  await render({ quotes: [quote('EURUSD', 1.22)] })
  assert.equal(soundStarts, 6, 'A one-shot alert never repeats')
  await render({ quotes: [quote('EURUSD', 1.23)] }, 'reload')
  assert.equal(soundStarts, 6, 'Persisted triggers do not replay on reload')
  assert.equal(api.alerts.find(item => item.id === up).status, 'triggered')
  assert.equal(api.alerts.find(item => item.id === up).name, 'London breakout', 'Names survive reload and triggering')
  assert.equal([...lines].find(line => line.options.price === 1.2).options.color, '#9333ea', 'Triggered lines remain purple after reload')
  const triggeredBeforeRename = api.alerts.find(item => item.id === up)
  await command(() => api.renameAlert(up, 'New name'))
  assert.deepEqual(api.alerts.find(item => item.id === up), { ...triggeredBeforeRename, name: 'New name' }, 'Renaming preserves trigger history and status')
  await command(() => api.renameAlert(up, ''))
  assert.ok(host.textContent.includes('EURUSD Crossing 1.20000'), 'An empty name restores the automatic title')
  await command(() => api.updateAlert(down, 'pause'))
  await command(() => api.moveAlert(down, 1.01))
  assert.equal(api.alerts.find(item => item.id === down).status, 'paused', 'Moving a paused alert never arms it')
  await command(() => api.moveAlert(down, 1))
  await render({ quotes: [quote('EURUSD', .99)] }, 'reload')
  assert.equal(api.alerts.find(item => item.id === down).status, 'paused')
  await command(() => api.updateAlert(down, 'arm'))
  assert.equal(api.alerts.find(item => item.id === down).direction, 'above', 'Rearming uses the current side')
  await render({ quotes: [quote('EURUSD', 1)] }, 'reload')
  assert.equal(api.alerts.find(item => item.id === down).status, 'triggered', 'Exact touch triggers')
  assert.ok(host.querySelector('.price-alert-row').textContent.includes('EURUSD Crossing 1.00000'),'Newest trigger appears first')
  assert.equal(api.soundBlocked, false, 'A fresh trigger attempts bounded resume instead of silently losing playback after reload')
  assert.equal(api.alerts.find(item => item.id === down).soundStatus, 'played')
  await command(() => api.setSound(false, 1))
  let dragged
  await command(() => { dragged = api.addAlert('EURUSD', 1.5, 5); api.setDraggingAlertId(dragged) })
  await render({ quotes: [quote('EURUSD', 1.6)] }, 'reload')
  assert.equal(api.alerts.find(item => item.id === dragged).status, 'armed', 'The dragged alert is suspended while quotes cross the old target')
  await command(() => { api.moveAlert(dragged, 1.7); api.setDraggingAlertId(null) })
  assert.equal(api.alerts.find(item => item.id === dragged).direction, 'above', 'The dropped level uses the latest Bid to choose its new side')
  await command(() => api.updateAlert(dragged, 'delete'))
  const mutedStarts = soundStarts
  await render({ quotes: [quote('GBPUSD', 1.2)], symbol: 'EURUSD' }, 'reload')
  await render({ quotes: [quote('GBPUSD', 1.3)], symbol: 'EURUSD' }, 'reload')
  assert.equal(api.alerts.find(item => item.id === other).status, 'triggered', 'All symbols monitor independently of the chart')
  assert.equal(soundStarts, mutedStarts, 'Mute preserves triggers without playing audio')
  await command(() => api.updateAlert(up, 'price', 1.4))
  assert.equal(api.alerts.find(item => item.id === up).status, 'armed')
  const selectionsBeforeDelete = selectedSymbols.length
  await click(rowButton([...host.querySelectorAll('.price-alert-row')].find(row => row.querySelector('.price-alert-title').textContent === 'EURUSD Crossing 1.40000'), 'Delete'))
  assert.equal(selectedSymbols.length, selectionsBeforeDelete, 'Trash deletes without navigating')
  assert.ok(!saved().alerts.some(item => item.id === up))
  await command(() => api.updateAlert(down, 'price', NaN))
  assert.equal(api.alerts.find(item => item.id === down).price, 1)
  blocked = true
  await command(() => api.previewSound())
  assert.equal(api.soundBlocked, true)
  assert.ok(host.textContent.includes('Sound is blocked'))
  blocked = false
  await command(() => api.enableSound())
  assert.equal(api.soundBlocked, false)
  await command(() => api.setSound(true, 5))
  await click(host.querySelector('.alert-sound-settings summary'))
  const previewStarts = soundStarts
  await command(() => api.previewSound())
  assert.equal(soundStarts - previewStarts, 10)
  assert.equal(api.previewing,true)
  const stopsBefore=soundStops.length
  await click([...host.querySelectorAll('.price-alert-sound button')].find(node=>node.textContent==='Stop'))
  assert.equal(api.previewing,false);assert.ok(soundStops.length>stopsBefore,'Stop cancels audible preview nodes')
  const signatures = new Set()
  for (const preset of priceAlertSounds) {
    const selector = host.querySelector('[aria-label="Price alert sound"]')
    await command(() => { selector.value = preset.id; selector.dispatchEvent(new dom.Event('change', { bubbles: true })) })
    assert.equal(saved().soundId, preset.id, 'Sound selector persists without changing alerts')
    const start = scheduledTones.length
    const stop = soundStops.length
    await click([...host.querySelectorAll('.price-alert-sound button')].find(node => node.textContent === 'Preview'))
    const tones = scheduledTones.slice(start)
    assert.ok(tones.length > 0, `${preset.label}: preview schedules audio`)
    assert.ok(soundStops.slice(stop).filter(at => at !== undefined).every(at => at <= 15), `${preset.label}: selected duration bounds playback`)
    signatures.add(JSON.stringify(tones))
  }
  assert.equal(signatures.size, priceAlertSounds.length, 'Each preset produces distinct pitches, rhythm or waveform')
  await render({ quotes: [] }, 'selected-sound-reload')
  assert.equal(api.soundId, 'soft-chime', 'Sound selection survives reload')
  await command(() => api.enableSound())
  await command(() => api.updateAlert(down, 'price', 1.4))
  await render({ quotes: [quote('EURUSD', 1.3)] }, 'selected-sound-reload')
  const triggerStart = scheduledTones.length
  await render({ quotes: [quote('EURUSD', 1.4)] }, 'selected-sound-reload')
  assert.equal(api.alerts.find(item => item.id === down).status, 'triggered')
  assert.equal(scheduledTones[triggerStart].pitch, 523, 'Automatic triggers use the saved preset too')
  dom.localStorage.setItem(priceAlertStorageKey, JSON.stringify({ ...saved(), alerts: [] }))
  await render({ quotes: [] }, 'trend-sound')
  await command(() => api.enableSound())
  const liveAt = Date.now() + 500
  const sampled = (offset, bid) => [{ ...quote('EURUSD', bid), tickAt: liveAt + offset, tickChartTime: (liveAt + offset) / 1000 }]
  let trendId
  await command(() => { trendId = api.addAlert('EURUSD', 1, 5, [
    { time: liveAt / 1000, price: 1 }, { time: (liveAt + 4000) / 1000, price: 1.4 },
  ]) })
  assert.ok(trendId)
  await command(() => api.labelAlert(trendId, 'demand'))
  const trendSoundStart = scheduledTones.length
  await render({ quotes: sampled(0, .9), symbol: 'GBPUSD' }, 'trend-sound')
  assert.equal(saved().alerts[0].status, 'armed')
  await render({ quotes: sampled(2000, 1.3), symbol: 'GBPUSD' }, 'trend-sound')
  assert.equal(saved().alerts[0].status, 'triggered', 'Trend crossings are evaluated even on another symbol')
  assert.equal(saved().alerts[0].soundStatus, 'played')
  assert.equal(saved().alerts[0].label, 'demand')
  assert.equal(scheduledTones[trendSoundStart].pitch, 523, 'The selected sound plays for the trend crossing')
  const afterTrend = scheduledTones.length
  await render({ quotes: sampled(3000, 1.4) }, 'trend-reload')
  assert.equal(scheduledTones.length, afterTrend, 'Reload does not replay a trend alert')
  dom.localStorage.setItem(priceAlertStorageKey, JSON.stringify({ ...saved(), alerts: [] }))
  const requests = []
  globalThis.fetch = (url, { signal }) => new Promise(resolve => requests.push({ url, signal, resolve }))
  await render({ quotes: [], symbol: 'GBPUSD' }, 'straight-trend')
  await command(() => api.enableSound())
  const reopening = (liveAt + 2000) / 1000
  const lastClosed = reopening - 3 * 3600
  const closingScale = createTrendAlertScale('H1', [{ time: lastClosed }], lastClosed)
  await command(() => api.addAlert('EURUSD', 1, 5, [{ time: lastClosed, price: 1 }, { time: reopening + 3600, price: 1.4 }], closingScale))
  await render({ quotes: sampled(2000, 1.2), symbol: 'GBPUSD' }, 'straight-trend')
  assert.equal(saved().alerts[0].status, 'armed', 'No trigger on guessed candle spacing after a gap')
  assert.match(requests[0].url, /symbol=EURUSD&timeframe=H1.*trend_alert=true/, 'The reference candles are fetched while viewing another symbol')
  assert.match(host.textContent, /Waiting for candles/)
  await render({ quotes: sampled(3000, 1.25), symbol: 'GBPUSD' }, 'straight-trend')
  assert.equal(requests.length, 1, 'An in-flight request is shared across later quote samples')
  await command(() => requests[0].resolve({ ok: false, status: 503, json: async () => ({}) }))
  await command(() => new Promise(resolve => setTimeout(resolve, 1100)))
  assert.equal(requests.length, 2, 'A transient candle request retries without another quote')
  await command(() => requests[1].resolve({ ok: true, json: async () => ({ symbol: 'EURUSD', timeframe: 'H1', start_pos: 0,
    next_start_pos: 2, has_older: false, source_generation: 0, bars: [{ time: lastClosed }, { time: reopening }] }) }))
  assert.equal(saved().alerts[0].triggeredBid, 1.2, 'The reopening touch is evaluated when its candle arrives, even after newer quotes')
  assert.equal(saved().alerts[0].soundStatus, 'played')
  assert.deepEqual(saved().alerts[0].trendScale.intervals, [[lastClosed, reopening]], 'The confirmed reference timeline survives reloads')
  dom.localStorage.setItem(priceAlertStorageKey, JSON.stringify({ ...saved(), alerts: [] }))
  await command(() => dom.dispatchEvent(new dom.StorageEvent('storage', { key: priceAlertStorageKey })))
  assert.equal(api.alerts.length, 0, 'Other-tab edits synchronize')
  dom.localStorage.setItem(priceAlertStorageKey, '{broken')
  assert.deepEqual(readPriceAlerts(), { alerts: [], playSound: true, duration: 3, soundId: 'thin', volume: 30 })
  dom.localStorage.setItem(priceAlertStorageKey, JSON.stringify({ alerts: [{ price: 'bad' }], duration: 999 }))
  assert.deepEqual(readPriceAlerts(), { alerts: [], playSound: true, duration: 3, soundId: 'thin', volume: 30 })
  const legacyAlert = { id: 'legacy', brokerId: 'Broker A', symbol: 'EURUSD', price: 1.5, precision: 5, direction: 'above', status: 'paused', createdAt: 1, triggeredAt: null, triggeredBid: null }
  dom.localStorage.setItem(priceAlertStorageKey, JSON.stringify({ alerts: [legacyAlert], playSound: false, duration: 10 }))
  assert.deepEqual(readPriceAlerts(), { alerts: [legacyAlert], playSound: false, duration: 10, soundId: 'thin', volume: 30 }, 'Existing saved alerts migrate without changing alarm choices')
  const invalidMa = { ...maRecord, id: 'invalid-ma', ma: { ...ma, length: 0 } }
  dom.localStorage.setItem(priceAlertStorageKey, JSON.stringify({ ...saved(), alerts: [legacyAlert, maRecord, invalidMa] }))
  assert.deepEqual(readPriceAlerts().alerts, [legacyAlert, maRecord], 'Saved MA settings restore alongside legacy alerts')
  dom.localStorage.setItem(priceAlertStorageKey, JSON.stringify({ ...saved(), alerts: [legacyAlert], soundId: 'unknown' }))
  assert.equal(readPriceAlerts().soundId, 'thin', 'Unknown sounds fall back safely')
  const latestMaBar = Math.floor(Date.now() / 60_000) * 60
  const emaBars = Array.from({ length: 5600 }, (_, i) => ({ time: latestMaBar - (5599 - i) * 60, open: 0.6, high: 0.61, low: 0.59, close: 0.6 }))
  const requestedPages = []
  globalThis.fetch = async url => {
    const query = new URL(url, 'http://localhost')
    assert.equal(query.pathname, '/api/v1/technical/candles')
    const count = Number(query.searchParams.get('count')), before = Number(query.searchParams.get('before'))
    requestedPages.push([count, before])
    const available = before ? emaBars.filter(bar => bar.time < before) : emaBars
    return { ok: true, json: async () => ({ symbol: 'CADCHF', timeframe: 'M1', source_generation: 0,
      bars: available.slice(-count), has_older: available.length > count }) }
  }
  await render({ quotes: [{ ...quote('CADCHF', 0.61), tickAt: Date.now() + 1000, tickChartTime: latestMaBar + 1 }] })
  let emaId
  await command(() => { emaId = api.addMaAlert('CADCHF', { mode: 'exponential', length: 700, timeframe: 'M1' }) })
  assert.deepEqual(requestedPages, [[5000, 0], [600, emaBars[600].time]], 'Long EMAs warm up across bridge pages')
  assert.equal(api.maStatuses.get(emaId), 'Active')
  await command(() => api.deleteAlert(emaId))
  await command(() => { api.addAlert('EURUSD', 1.2, 5) })
  const descriptor = Object.getOwnPropertyDescriptor(dom, 'localStorage')
  try {
    Object.defineProperty(dom, 'localStorage', { configurable: true, value: { getItem() { throw Error('Unavailable') }, setItem() { throw Error('Unavailable') } } })
    await command(() => { api.addAlert('EURUSD', 1.5, 5) })
    assert.equal(api.storageError, true)
    assert.ok(host.textContent.includes('session only'))
  } finally { if (descriptor) Object.defineProperty(dom, 'localStorage', descriptor); else delete dom.localStorage }
  await React.act(async () => root.render(null))
  assert.equal(lines.size, 0, 'All chart lines are removed on unmount')
  assert.ok(closes > 0, 'Audio contexts close on unmount')
  console.log('✓ Price alerts: exact touches/crossings, one-shot persistence, broker/symbol isolation, stale quotes, pause/rearm/edit/delete, sound/mute/duration/unlock, storage failures and cleanup')
} finally {
  await React.act(async () => root.unmount())
  await server.close(); await dom.happyDOM.close()
  for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
}
