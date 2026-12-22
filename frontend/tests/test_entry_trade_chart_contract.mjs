import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { createServer } from 'vite'
import { Window } from 'happy-dom'

// Real chart API and production overlays; canvas painting is a no-op.
const dom = new Window({ url: 'http://localhost:5173' })
const globals = { window: dom, document: dom.document, HTMLElement: dom.HTMLElement, Element: dom.Element, Node: dom.Node,
  navigator: dom.navigator, location: dom.location, ResizeObserver: dom.ResizeObserver,
  getComputedStyle: dom.getComputedStyle.bind(dom), IS_REACT_ACT_ENVIRONMENT: true }
const old = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
const frames = new Map(), captures = new Set(); let sequence = 0
window.requestAnimationFrame = fn => { frames.set(++sequence, fn); return sequence }
window.cancelAnimationFrame = id => frames.delete(id)
dom.SVGElement.prototype.setPointerCapture = id => captures.add(id)
dom.SVGElement.prototype.hasPointerCapture = id => captures.has(id)
dom.SVGElement.prototype.releasePointerCapture = id => captures.delete(id)
const contexts = new WeakMap()
dom.HTMLCanvasElement.prototype.getContext = function () {
  if (!contexts.has(this)) contexts.set(this, new Proxy({ canvas: this,
    measureText: text => ({ width: String(text).length * 7, actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 3 }) },
    { get: (target, key) => target[key] ?? (() => {}), set: (target, key, value) => { target[key] = value; return true } }))
  return contexts.get(this)
}
const server = await createServer({ root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), server: { middlewareMode: true, hmr: false } })
const { createRoot } = await import('react-dom/client')
const { createChart, CandlestickSeries, LineStyle } = await import('../node_modules/lightweight-charts/dist/lightweight-charts.development.mjs')
const host = document.createElement('div'); document.body.append(host)
const chartHost = document.createElement('div'), overlayHost = document.createElement('div'); host.append(chartHost, overlayHost)
const root = createRoot(overlayHost)
let chart
async function paint() {
  await React.act(async () => { for (let pass = 0; frames.size && pass < 15; pass++) { const pending = [...frames]; frames.clear(); for (const [, fn] of pending) fn(performance.now()) } })
  assert.equal(frames.size, 0, 'Chart and overlay settle without redraw loops')
}
const pointer = (element, type, x, y) => React.act(async () => element.dispatchEvent(new dom.PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'mouse', button: 0, clientX: x + 37, clientY: y + 81 })))
try {
  const { TradeChartLevels } = await server.ssrLoadModule('./src/entry-trade/chart-levels/TradeChartLevels.tsx')
  const { TradeEntryMarkers } = await server.ssrLoadModule('./src/entry-trade/chart-levels/TradeEntryMarkers.tsx')
  const { tradeEntryCandle } = await server.ssrLoadModule('./src/entry-trade/chart-levels/trade-entry-candle.ts')
  chart = createChart(chartHost, { width: 800, height: 400, autoSize: false,
    layout: { colorParsers: [color => /^#[\da-f]{6}$/i.test(color) ? [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16)).concat(1) : null] },
    crosshair: { mode: 0 }, localization: { locale: 'en-US' } })
  const price = chart.addSeries(CandlestickSeries)
  const priceLines = new Map()
  const createPriceLine = price.createPriceLine.bind(price), removePriceLine = price.removePriceLine.bind(price)
  price.createPriceLine = options => {
    const line = createPriceLine(options)
    priceLines.set(line, options)
    return line
  }
  price.removePriceLine = line => { priceLines.delete(line); removePriceLine(line) }
  const bars = Array.from({ length: 10 }, (_, index) => ({ time: 1791950400 + index * 60, open: 10, high: 12, low: 8, close: 11 }))
  price.setData(bars)
  chart.timeScale().setVisibleLogicalRange({ from: -1, to: 9 })
  await paint()
  const canvas = chart.panes()[0].getHTMLElement().querySelector('canvas:last-of-type')
  canvas.getBoundingClientRect = () => ({ left: 37, top: 81 })
  const pending = [], previews = []
  const draft = { symbol: 'EURUSD', side: 'buy', precision: 2, priceStep: 0.1, draggable: true,
    entryPrice: 10, slPrice: 9, tpPrice: 11,
    onPriceChange: (field, value) => pending.push([field, value]),
    onPreview: value => previews.push(value) }
  const render = async (overrides = {}) => {
    await React.act(async () => root.render(React.createElement(TradeChartLevels, { chartApi: chart, seriesApi: price,
      draft: { ...draft, ...overrides }, dragEnabled: true })))
    await paint()
  }
  const positions = [
    { ticket: '43', time: bars[4].time, side: 'sell', entry: 11, sl: 15, tp: 6 },
    { ticket: '44', time: bars[4].time + 5, side: 'sell', entry: 11, sl: 16, tp: 6.5 },
    { ticket: '42', time: bars[2].time + 59, side: 'buy', entry: 12.1, sl: 5, tp: 16 },
    { ticket: '41', time: bars[0].time - 1, side: 'buy', entry: 7, sl: 6, tp: 10 },
  ].map(position => ({ ...position, symbol: 'EURUSD', digits: 2 }))
  assert.equal(tradeEntryCandle(bars.filter((_, i) => i !== 2), positions[2].time, 60), undefined)
  assert.equal(tradeEntryCandle(bars, bars.at(-1).time + 60, 60), undefined)
  assert.equal(tradeEntryCandle([{ ...bars[0], closeOnly: true }], bars[0].time, 60), undefined)
  const markerRange = chart.priceScale('right').getVisibleRange()
  const markerTimeRange = chart.timeScale().getVisibleLogicalRange()
  let selectedPosition
  const onSelect = position => { selectedPosition = selectedPosition === position ? undefined : position }
  let limit = { ...positions[0], ticket: '45', time: bars[5].time + 14, side: 'buy', entry: 7.9 }
  const closed = [
    { ...positions[0], ticket: '46', exit_deal: '50', time: bars[1].time, entry: 10, exit: 20 },
    { ...positions[0], ticket: '47', exit_deal: '51', time: bars[6].time, entry: 9, exit: 9 },
  ]
  const renderMarkers = async () => {
    const rows = positions.map(trade => ({ kind: 'position', trade }))
    if (limit) rows.push({ kind: 'limit', trade: limit })
    rows.push(...closed.map(trade => ({ kind: 'closed', trade })))
    await React.act(async () => root.render(React.createElement(TradeEntryMarkers, { chart, series: price, rows, bars, step: 60,
      onToggle: onSelect, expanded: new Set(selectedPosition ? [selectedPosition.ticket] : []), closedInteractive: true })))
    await paint()
  }
  await renderMarkers()
  const liveMarker = ticket => overlayHost.querySelector(`.live-trade-entry[aria-label$="#${ticket}"]`)
  assert.equal(liveMarker('42').textContent, 'Long 12.10')
  assert.equal(liveMarker('43').textContent, 'Short 11.00')
  const anchor = (bar, entry) => `translate(${chart.timeScale().timeToCoordinate(bar.time)} ${price.priceToCoordinate(entry)})`
  assert.equal(liveMarker('42').getAttribute('transform'), anchor(bars[2], 12.1), 'A buy fill can sit above the candle high')
  assert.equal(liveMarker('43').getAttribute('transform'), anchor(bars[4], 11), 'A sell fill uses the execution price')
  assert.equal(liveMarker('44').getAttribute('transform'), anchor(bars[4], 11), 'Coincident fills keep their exact price anchor')
  assert.notEqual(liveMarker('43').querySelector('rect').getAttribute('y'), liveMarker('44').querySelector('rect').getAttribute('y'),
    'Coincident fills have separate caption hit areas')
  assert.equal(liveMarker('41'), null, 'Missing history does not misplace an entry marker')
  const limitMarker = () => liveMarker('45')
  assert.equal(limitMarker().getAttribute('data-kind'), 'limit')
  assert.equal(limitMarker().getAttribute('aria-label'), 'Buy Limit EURUSD entry at 7.90, order #45')
  assert.equal(limitMarker().getAttribute('transform'), anchor(bars[5], 7.9), 'A working limit can be outside the placement candle')
  limit = { ...limit, entry: 8.4 }
  await renderMarkers()
  assert.equal(limitMarker().getAttribute('transform'), anchor(bars[5], 8.4), 'A price edit keeps the working limit on its placement candle')
  positions.push({ ...limit, time: bars[7].time + 1, entry: 8.3 })
  limit = null
  await renderMarkers()
  assert.equal(limitMarker().getAttribute('data-kind'), 'position')
  assert.equal(limitMarker().getAttribute('transform'), anchor(bars[7], 8.3), 'A fill uses the position time and execution price')
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), markerRange)
  const clickMarker = async ticket => {
    await React.act(async () => liveMarker(ticket).querySelector('path').dispatchEvent(new dom.MouseEvent('click', { bubbles: true })))
    await renderMarkers()
  }
  await clickMarker('43')
  assert.equal(liveMarker('43').getAttribute('aria-pressed'), 'true')
  assert.equal(liveMarker('44').getAttribute('aria-pressed'), 'false')
  assert.deepEqual(chart.timeScale().getVisibleLogicalRange(), markerTimeRange, 'Clicking a live arrow preserves the time window')
  await React.act(async () => liveMarker('43').dispatchEvent(new dom.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })))
  await renderMarkers()
  assert.equal(liveMarker('43').getAttribute('aria-pressed'), 'false')
  await React.act(async () => liveMarker('44').querySelector('rect').dispatchEvent(new dom.MouseEvent('click', { bubbles: true })))
  await renderMarkers()
  assert.equal(liveMarker('44').getAttribute('aria-pressed'), 'true')
  await clickMarker('42')
  assert.equal(liveMarker('42').getAttribute('aria-pressed'), 'true')
  await clickMarker('42')
  const shownLines = () => [...priceLines.values()].map(({ title, price, lineStyle }) => [title, price, lineStyle])
  assert.deepEqual(shownLines(), [], 'Closed arrows alone do not place price lines')
  assert.equal(liveMarker('50').getAttribute('aria-pressed'), 'false')
  await clickMarker('50')
  assert.equal(liveMarker('50').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(shownLines(), [['Entry', 10, LineStyle.Solid], ['Exit', 20, LineStyle.Dashed]])
  assert.ok(chart.priceScale('right').getVisibleRange().to > 20, 'Opening the arrow brings the exit price into view')
  assert.deepEqual(chart.timeScale().getVisibleLogicalRange(), markerTimeRange)
  await clickMarker('51')
  assert.equal(liveMarker('50').getAttribute('aria-pressed'), 'false')
  assert.equal(liveMarker('51').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(shownLines(), [['Entry / Exit', 9, LineStyle.Solid]], 'A single line labels both prices at breakeven')
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), markerRange, 'Switching arrows restores the price scale before fitting the new trade')
  await React.act(async () => canvas.dispatchEvent(new dom.MouseEvent('click', { bubbles: true })))
  await paint()
  assert.equal(liveMarker('51').getAttribute('aria-pressed'), 'false')
  assert.deepEqual(shownLines(), [], 'A click outside the arrow removes the guides')
  await clickMarker('50')
  closed.shift()
  await renderMarkers()
  assert.equal(liveMarker('50'), null)
  assert.deepEqual(shownLines(), [], 'Unchecking a selected arrow removes its price lines')
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), markerRange)
  const handle = label => overlayHost.querySelector(`[aria-label="Drag ${label} price"]`)
  const labelCenter = label => {
    const box = label.closest('foreignObject')
    return Number(box.getAttribute('y')) + Number(box.getAttribute('height')) / 2
  }
  const nativePrice = label => price.priceToCoordinate(Number(label.getAttribute('aria-valuenow')))
  await render()
  assert.equal(overlayHost.querySelector('.live-trade-entry'), null, 'Entry markers are removed when the chart overlay closes')
  assert.ok([...priceLines.values()].every(line => line.axisLabelVisible === false), 'Draft captions bypass the native Bid and Ask label alignment')
  for (const [label, field, target] of [['Limit entry', 'entryPrice', 10.34], ['Take Profit', 'tpPrice', 11.56], ['Stop Loss', 'slPrice', 8.87]]) {
    const grip = handle(label)
    assert.ok(grip.classList.contains('trade-level-label'))
    const from = labelCenter(grip)
    const to = from + price.priceToCoordinate(target) - nativePrice(grip)
    const before = pending.length
    await pointer(grip, 'pointerdown', 630, from)
    await pointer(grip.closest('svg'), 'pointermove', 630, to); await paint()
    assert.deepEqual(previews.at(-1), { field, price: Number(target.toFixed(1)) })
    assert.equal(pending.length, before, 'Preview reaches the dock before any committed level changes')
    await pointer(grip.closest('svg'), 'pointerup', 630, to); await paint()
    assert.deepEqual(pending.at(-1), [field, Number(target.toFixed(1))])
    assert.equal(previews.at(-1), null)
  }
  const line = handle('Stop Loss')
  const lineHit = overlayHost.querySelector('.trade-price-line-hit[y1="' + nativePrice(line) + '"]')
  assert.ok(lineHit, 'An isolated level can also be grabbed along the line')
  await pointer(lineHit, 'pointerdown', 30, nativePrice(line))
  await pointer(line.closest('svg'), 'pointermove', 30, price.priceToCoordinate(8.5)); await paint()
  await React.act(async () => window.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape' }))); await paint()
  assert.equal(previews.at(-1), null, 'Cancelling restores the ticket preview')
  assert.equal(pending.length, 3)
  assert.equal(captures.size, 0)
  const cash = { currency: 'USD', entry: 10, volume: 1, profit: 2, loss: 1 }
  await render({ entryPrice: undefined, ticket: '123', cash })
  assert.equal(handle('Limit entry'), null)
  assert.equal(handle('Stop Loss').textContent, 'SL: 9.00 · −$10.00')
  assert.equal(handle('Take Profit').textContent, 'TP: 11.00 · +$20.00')
  const positionStop = handle('Stop Loss')
  assert.ok(handle('Take Profit'))
  await pointer(positionStop, 'pointerdown', 630, labelCenter(positionStop))
  await pointer(positionStop.closest('svg'), 'pointermove', 30, price.priceToCoordinate(8.5)); await paint()
  assert.deepEqual(previews.at(-1), { field: 'slPrice', price: 8.5 })
  assert.equal(handle('Stop Loss').textContent, 'SL: 8.50 · −$15.00', 'Cash updates on the label while dragging')
  await pointer(positionStop.closest('svg'), 'pointerup', 30, price.priceToCoordinate(8.5)); await paint()
  assert.deepEqual(pending.at(-1), ['slPrice', 8.5])
  await render({ draggable: false })
  assert.equal(handle('Limit entry'), null)

  const logicalBefore = chart.timeScale().getVisibleLogicalRange()
  const priceBefore = chart.priceScale('right').getVisibleRange()
  await render({ entryPrice: undefined, ticket: '123', slPrice: 5, tpPrice: 16, reveal: 0 })
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), priceBefore, 'Opening an edit with off-screen stops preserves the price range')
  await render({ entryPrice: undefined, ticket: '123', slPrice: 5, tpPrice: 16, reveal: 1 })
  assert.ok(handle('Stop Loss') && handle('Take Profit'), 'Explicitly fitting the draft brings off-screen stops into reach')
  assert.deepEqual(chart.timeScale().getVisibleLogicalRange(), logicalBefore, 'Revealing stops preserves the time window')
  const fitted = chart.priceScale('right').getVisibleRange()
  await render({ entryPrice: undefined, ticket: '123', slPrice: 5, tpPrice: 25, reveal: 1 })
  assert.deepEqual(chart.priceScale('right').getVisibleRange(), fitted, 'Typing a stop never continually changes chart zoom')
  assert.equal(handle('Take Profit'), null)
  await render({ entryPrice: undefined, ticket: '123', slPrice: 5, tpPrice: 25, reveal: 2 })
  assert.ok(handle('Take Profit'), 'Show levels brings a newly off-screen draft back')
  await render({ ticket: '123', slPrice: 10, tpPrice: 10, reveal: 2 })
  const coincident = ['Limit entry', 'Take Profit', 'Stop Loss'].map(handle)
  const centers = coincident.map(labelCenter)
  assert.ok(centers.slice(1).every((center, index) => center - centers[index] >= 24), 'Three coincident levels have separate labeled drag targets')
  assert.equal(overlayHost.querySelector('.trade-price-line-hit'), null, 'Overlapping lines are edited using their labels')
  const bid = price.createPriceLine({ price: 10, color: '#6478ef', title: 'Bid' })
  const ask = price.createPriceLine({ price: 10.01, color: '#d97706', title: 'Ask' })
  await paint()
  assert.deepEqual(coincident.map(labelCenter), centers, 'Bid and Ask labels do not move the trade labels')
  const stackedStop = handle('Stop Loss')
  const stackedCenter = labelCenter(stackedStop)
  assert.notEqual(stackedCenter, nativePrice(stackedStop))
  const commitsBeforeClick = pending.length
  await pointer(stackedStop, 'pointerdown', 630, stackedCenter)
  await pointer(stackedStop.closest('svg'), 'pointerup', 630, stackedCenter)
  assert.equal(pending.length, commitsBeforeClick, 'Clicking a displaced label does not jump its price')
  await pointer(stackedStop, 'pointerdown', 630, stackedCenter)
  const movedCenter = stackedCenter + price.priceToCoordinate(9.5) - nativePrice(stackedStop)
  await pointer(stackedStop.closest('svg'), 'pointermove', 630, movedCenter); await paint()
  await pointer(stackedStop.closest('svg'), 'pointerup', 630, movedCenter); await paint()
  assert.deepEqual(pending.at(-1), ['slPrice', 9.5], 'Dragging a stacked label uses its true line as the price origin')
  price.removePriceLine(bid)
  price.removePriceLine(ask)

  await React.act(async () => root.render(null)); await paint()
  assert.equal(overlayHost.querySelector('svg'), null)
  assert.equal(chart.priceScale('right').options().autoScale, true, 'Closing the editor restores the price scale it temporarily widened')

  let offscreen
  const reportVisibility = fields => { offscreen = fields }
  await render({ slPrice: 0, tpPrice: 0, slGuide: 6, tpGuide: 14, reveal: 1, onOffscreenLevels: reportVisibility })
  assert.ok(handle('Stop Loss') && handle('Take Profit'), 'The first fit includes both inactive limit guides')
  assert.equal(handle('Stop Loss').textContent, 'SL guide (Off): 6.00')
  assert.equal(handle('Take Profit').textContent, 'TP guide (Off): 14.00')
  assert.deepEqual(offscreen, [])
  const guide = handle('Stop Loss')
  await React.act(async () => guide.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })))
  assert.deepEqual(pending.at(-1), ['slPrice', 5.9], 'Guides use the same edit path as active stop lines')
  await render({ slPrice: 5.9, tpPrice: 25, reveal: 1, onOffscreenLevels: reportVisibility })
  assert.deepEqual(offscreen, ['tpPrice'], 'The editor can flag a newly out-of-view level')
  await render({ slPrice: 5.9, tpPrice: 25, reveal: 2, onOffscreenLevels: reportVisibility })
  assert.deepEqual(offscreen, [], 'An explicit fit clears the out-of-view indicator')
  await React.act(async () => root.render(null)); await paint()

  const milestoneMoves = []
  const milestoneGuides = { id: 'milestone-1', dragKey: 'original', amountAt: (_, value) => String(value),
    onMove: (field, value) => milestoneMoves.push([field, value]),
    levels: [{ field: 'trigger', price: 11, label: 'Milestone 1 trigger', amount: '+$5' }] }
  await render({ entryPrice: undefined, slPrice: 0, tpPrice: 0, milestoneGuides })
  const milestoneTrigger = () => handle('Milestone 1 trigger')
  const triggerGrip = milestoneTrigger()
  await pointer(triggerGrip, 'pointerdown', 30, Number(triggerGrip.getAttribute('y1')))
  const repriced = { ...milestoneGuides, levels: [{ ...milestoneGuides.levels[0], price: 11.1 }] }
  await render({ entryPrice: undefined, slPrice: 0, tpPrice: 0, milestoneGuides: repriced })
  assert.equal(captures.size, 1, 'Changing tick values keeps the milestone drag active')
  await pointer(milestoneTrigger().closest('svg'), 'pointerup', 30, price.priceToCoordinate(11.5))
  assert.deepEqual(milestoneMoves, [['trigger', 11.5]])
  await pointer(milestoneTrigger(), 'pointerdown', 30, Number(milestoneTrigger().getAttribute('y1')))
  await render({ entryPrice: undefined, slPrice: 0, tpPrice: 0, milestoneGuides: { ...repriced, dragKey: 'changed trade basis' } })
  assert.equal(captures.size, 0, 'Changing the trade basis cancels a pending drag')
  await React.act(async () => root.render(null)); await paint()

  const { BacktestChartLayer } = await server.ssrLoadModule('./src/backtest/BacktestChartLayer.tsx')
  const { applyPaperLevelEdit, paperLadderEdit, paperMilestoneGuides } = await server.ssrLoadModule('./src/market-data/candlestick-chart/manual-replay-trades.ts')
  const entryTime = bars[2].time, through = bars[8].time
  const milestone = { kind: 'milestone', index: 0 }
  const trade = { id: 1, side: 'long', lots: .1, entry: { time: entryTime, price: 10 }, stop: 9, maxStop: 9, takeProfit: 11.8,
    trail: { milestones: [{ trigger: 1, lock: .4 }, { trigger: 1.2, lock: .5 }] }, favorableMove: 1.1,
    stopSteps: [{ time: bars[4].time, price: 10.4, rule: milestone }], lockedStop: { price: 10.4, rule: milestone } }
  const edits = []
  const edit = { step: .1, start: () => {}, commit: (_, field, value) => edits.push([field, value]), preview: (source, field, value) => {
    const change = paperLadderEdit(source, field, value, 11.1, through, Infinity)
    if (!change) return
    const copy = { ...source }
    applyPaperLevelEdit(copy, change)
    copy.pendingMilestones = paperMilestoneGuides(copy)
    return copy
  } }
  const renderLadder = async source => {
    await React.act(async () => root.render(React.createElement(BacktestChartLayer, { chartApi: chart, seriesApi: price,
      trades: [{ ...source, pendingMilestones: paperMilestoneGuides(source) }],
      bars, through, precision: 2, expanded: new Set([1]), onToggle: () => {}, label: 'Replay', replaying: true, edit })))
    await paint()
  }
  const hit = label => overlayHost.querySelector(`[aria-label="Drag ${label}"]`)
  const fill = () => overlayHost.querySelector('.risk-ladder-target-fill')
  const ladder = () => overlayHost.querySelector('[data-risk-ladder]')
  await renderLadder(trade)
  const chartWidth = Number(ladder().ownerSVGElement.getAttribute('width'))
  assert.equal(Number(hit('MAX TP').getAttribute('x2')), chartWidth, 'An isolated target can be grabbed anywhere on its line')
  assert.ok(Number(hit('Stop Loss price').getAttribute('x2')) <= Number(hit('SL+ milestone 1 lock').getAttribute('x1')),
    'Coincident stop and milestone lines get separate drag areas')
  const startWidth = fill().getAttribute('width')
  for (const [label, field, target] of [['Stop Loss price', 'max-stop', 10.6], ['MAX TP', 'max-target', 11.5],
    ['SL+ milestone 2 lock', { kind: 'milestone', index: 1 }, 10.7]]) {
    const grip = hit(label)
    assert.ok(grip, `${label} has a drag handle`)
    const from = Number(grip.getAttribute('y1'))
    const gripX = .2 * Number(grip.getAttribute('x1')) + .8 * Number(grip.getAttribute('x2'))
    await pointer(grip, 'pointerdown', gripX, from)
    await pointer(ladder(), 'pointermove', 190, from)
    await pointer(ladder(), 'pointerup', 190, from)
    assert.equal(edits.length, field === 'max-stop' ? 0 : field === 'max-target' ? 1 : 2, 'A purely horizontal drag has no effect')
    await pointer(grip, 'pointerdown', gripX, from)
    await pointer(ladder(), 'pointermove', 190, price.priceToCoordinate(target)); await paint()
    const preview = field === 'max-stop' ? overlayHost.querySelector('.risk-ladder-current-stop text')
      : field === 'max-target' ? overlayHost.querySelector('.paper-trade-target text') : [...overlayHost.querySelectorAll('.risk-ladder-milestone-lock text')].at(-1)
    assert.match(preview?.textContent ?? '', new RegExp(target.toFixed(2)))
    assert.equal(fill().getAttribute('width'), startWidth)
    await pointer(ladder(), 'pointerup', 260, price.priceToCoordinate(target)); await paint()
    assert.deepEqual(edits.at(-1), [field, target])
  }
  await renderLadder({ ...trade, exit: { time: bars[6].time, price: 11 } })
  assert.ok(Number(fill().getAttribute('width')) < Number(startWidth), 'The ladder ends at the exit candle')
  assert.equal(hit('MAX TP'), null, 'Closed trade levels are historical')
  console.log('Trade levels: tick-aligned drag previews reach the dock before release, with cancellation and cleanup.')
} finally {
  await React.act(async () => root.unmount()); chart?.remove(); await server.close(); await dom.happyDOM.close()
  for (const [key, value] of old) { if (value) Object.defineProperty(globalThis, key, value); else delete globalThis[key] }
}
