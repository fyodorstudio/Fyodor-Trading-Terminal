import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { createServer } from 'vite'
import { Window } from 'happy-dom'

const directory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const server = await createServer({ root: directory, server: { middlewareMode: true, hmr: false } })
const dom = new Window({ url: 'http://localhost:5173' })
const globals = { window: dom, document: dom.document, localStorage: dom.localStorage, HTMLElement: dom.HTMLElement,
  Node: dom.Node, navigator: dom.navigator, IS_REACT_ACT_ENVIRONMENT: true, fetch: null }
const prior = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
const { createRoot } = await import('react-dom/client')
const container = document.createElement('div')
document.body.append(container)
const root = createRoot(container)
const button = (label) => [...container.querySelectorAll('button')].find(element => element.textContent.trim() === label)
const click = (element) => React.act(async () => { assert.ok(element); element.click() })
const change = (id, value) => React.act(async () => {
  const element = container.querySelector('#' + id)
  const props = element[Object.getOwnPropertyNames(element).find(key => key.startsWith('__reactProps$'))]
  if (props) props.onChange({ target: { value } })
  else {
    element.value = value
    element.dispatchEvent(new dom.Event('change', { bubbles: true }))
  }
})

const login = '12345'
const account = { login, server: 'Broker-Demo', currency: 'USD', netting: false, can_trade: true }
const position = { ticket: '9007199254741002', identifier: '42', symbol: 'BTCUSD', time: 1796500000,
  side: 'buy', volume: 0.01, entry: 45908.86, current: 46200, sl: 45353.31, tp: 46464.41, digits: 2, profit: 5.82,
  comment: 'MT5 position', price_step: 0.01, tick_loss: 1, tick_profit: 2, opened_from: 'mobile' }
const quote = { bid: 1.10001, ask: 1.10011, digits: 5, price_step: 0.00001, fresh: true, buy: true, sell: true,
  volume_min: 0.01, volume_step: 0.01, volume_max: 2, limit_time: 'gtc', stop_distance: 0.0001, tick_profit: 1, tick_loss: 1 }
const btcQuote = { ...quote, bid: position.current, ask: position.current + 0.5, digits: position.digits,
  price_step: position.price_step, stop_distance: 1 }
const submits = []
let lost = false
let checked = null
let limits = []
let activePositions = [position]
let brokerCurrency = 'USD'
let brokerTickFactor = 1
let historyReads = 0
let closed = []
let fresh = true
const response = body => ({ ok: true, json: async () => structuredClone(body) })
globalThis.fetch = async (url, options) => {
  assert.equal(options.headers['X-Fyodor-Trade'], '1')
  if (options.method === 'POST') {
    const payload = JSON.parse(options.body)
    submits.push({ url, payload })
    if (lost) throw new Error('Connection lost')
    if (url.endsWith('/close')) {
      closed = activePositions.filter(row => row.identifier === payload.identifier).map(row => ({ ...row, exit_deal: '987',
        close_time: row.time + 60, exit: row.current, exit_reason: 'Manual · Fyodor' }))
      activePositions = activePositions.filter(row => row.identifier !== payload.identifier)
      return response({ status: 'done', message: 'Position closed.', deal: '987' })
    }
    if (url.endsWith('/strategy')) {
      activePositions = activePositions.map(row => row.identifier === payload.identifier ? { ...row, strategy: payload.strategy,
        strategy_revision: payload.strategy_revision + 1 } : row)
      return response({ status: 'done', message: 'Position strategy saved.' })
    }
    if (url.endsWith('/stops')) return response({ status: 'done', message: 'Position levels updated.' })
    if (url.endsWith('/limits/modify')) {
      limits = limits.map(order => order.ticket === payload.order_ticket
        ? { ...order, entry: payload.limit_price, sl: payload.sl, tp: payload.tp } : order)
      return response({ status: 'done', message: 'Limit order updated.', order: payload.order_ticket })
    }
    if (payload.limit_price) {
      limits = [{ ...position, ...payload, digits: quote.digits, ticket: '789', entry: payload.limit_price }]
      return response({ status: 'done', message: 'Limit order accepted by MT5.', order: '789' })
    }
    return response({ status: 'done', message: 'Order filled.', volume: payload.volume, price: quote.ask, deal: '98' })
  }
  if (url.startsWith('/api/v1/trading/receipts/')) {
    checked = url.split('/').at(-1)
    return response({ status: 'partial', message: 'Partial fill verified in MT5.', volume: 0.01, price: quote.bid })
  }
  if (url.startsWith('/api/v1/trading/history?')) {
    historyReads++
    return response({ ...account, rows: closed, next_before: null })
  }
  const symbol = new URL(url, 'http://localhost').searchParams.get('symbol')
  const selectedQuote = symbol === position.symbol ? btcQuote : quote
  return response({ ...account, currency: brokerCurrency, symbol, quote: { ...selectedQuote, fresh,
    tick_profit: selectedQuote.tick_profit * brokerTickFactor, tick_loss: selectedQuote.tick_loss * brokerTickFactor }, positions: activePositions, limits })
}

try {
  const { Mt5TradeDock } = await server.ssrLoadModule('./src/entry-trade/dock/Mt5TradeDock.tsx')
  const limitRow = () => container.querySelector('[aria-label^="Edit EURUSD limit order"]').closest('tr')
  let draft = null
  let selectedSymbol = null
  let chartPositions = null
  let entryPosition = null
  let viewedPosition = null
  let shownStrategyLevels = null
  const onChartDraft = value => { draft = value }
  const onSelectSymbol = value => { selectedSymbol = value }
  const onPositionsChange = value => { chartPositions = value }
  const onShowEntry = value => { entryPosition = value }
  const onToggleLevels = value => { viewedPosition = value }
  const onShowLevels = value => { shownStrategyLevels = value }
  const render = (symbol = 'EURUSD', generation = 1, synthetic = false, timeframe = 'M1') =>
    React.act(async () => root.render(React.createElement(Mt5TradeDock, {
      symbol, timeframe, generation: generation ?? undefined, synthetic, onChartDraft, onSelectSymbol, onPositionsChange, onShowEntry, onToggleLevels, onShowLevels,
    })))
  await render()
  assert.deepEqual(chartPositions, [position], 'Open positions are available to the chart before opening the editor')
  await click(button('Show entry'))
  assert.deepEqual(entryPosition, position)
  assert.equal(draft, null, 'Locating the entry does not open the stop editor')
  await click(button('Show levels'))
  assert.deepEqual(viewedPosition, position)
  viewedPosition = null
  await click(button('Edit stops').closest('tr'))
  assert.deepEqual(viewedPosition, position, 'Clicking a position row opens the read-only levels view')
  assert.equal(draft, null, 'Viewing does not enter stop editing')
  assert.ok(container.textContent.includes(position.ticket))
  assert.match(container.textContent, /MT5 Mobile/)
  assert.match(container.textContent, /−\$555\.55/)
  assert.equal(container.querySelector('[aria-label^="Strategy for"]').textContent, 'Configure')
  assert.ok(container.textContent.includes(position.comment))
  assert.equal(Number(container.querySelector('#mt5-ticket-tp').step), quote.price_step)
  assert.equal(container.querySelector('input[type="checkbox"]').checked, false)
  await change('mt5-comment', 'order comment')
  await change('mt5-volume', '0.02')
  await change('mt5-ticket-sl', '1.099')
  await click(button('LONG · ASK 1.10011'))
  assert.equal(submits.length, 0)
  await click(button('Cancel'))
  assert.equal(submits.length, 0)
  await click(button('LONG · ASK 1.10011'))
  assert.ok(container.querySelector('[aria-label="Confirm market order"]').textContent.includes(login))
  await click(button('Send market order'))
  assert.equal(submits.length, 1)
  const { strategy: initialStrategy, ...initialOrder } = submits[0].payload
  assert.equal(initialStrategy.slPaused, false, 'The ticket stop is the strategy baseline for a new position')
  assert.deepEqual({ ...initialOrder, request_id: undefined }, {
    request_id: undefined, symbol: 'EURUSD', login, server: account.server, side: 'buy', volume: 0.02, sl: 1.099, tp: 0, comment: 'order comment',
  })
  assert.ok(container.textContent.includes('Deal #98'))

  await click(button('Edit stops'))
  assert.equal(selectedSymbol, 'BTCUSD', 'Editing the open position opens its chart')
  assert.equal(draft, null, 'Stops do not appear on a different symbol')
  await render('BTCUSD')
  assert.equal(draft.ticket, position.ticket)
  assert.equal(draft.entryPrice, undefined)
  assert.equal(draft.slPrice, position.sl)
  assert.equal(draft.tpPrice, position.tp)
  assert.equal(draft.draggable, true)
  await change('mt5-position-sl', String(btcQuote.ask + 1))
  assert.equal(button('Update stops').disabled, true, 'A long stop above Bid cannot be submitted')
  await change('mt5-position-sl', String(position.sl - 0.001))
  assert.equal(button('Update stops').disabled, true, 'An off-tick stop cannot be submitted')
  await change('mt5-position-sl', String(position.sl))
  const firstReveal = draft.reveal
  await click(button('Fit draft levels'))
  assert.ok(draft.reveal > firstReveal)
  await change('mt5-position-units', 'pips')
  const movedSl = 46008.86
  await React.act(async () => draft.onPreview({ field: 'slPrice', price: movedSl }))
  assert.equal(Number(container.querySelector('#mt5-position-sl').value), -100, 'Trailing a stop past entry updates signed pips during the drag')
  assert.equal(draft.slPrice, position.sl)
  assert.match(container.querySelector('.mt5-positions tbody').textContent, /\+\$200\.00.*Draft/)
  assert.equal(button('Update stops').disabled, true)
  await React.act(async () => draft.onPreview(null))
  assert.equal(Number(container.querySelector('#mt5-position-sl').value), 555.55)
  await React.act(async () => draft.onPriceChange('slPrice', movedSl))
  assert.equal(submits.length, 1, 'Dropping a position stop only updates the draft')
  await change('mt5-position-units', 'cash')
  assert.equal(Number(container.querySelector('#mt5-position-sl').value), -200)
  await change('mt5-position-tp', '')
  assert.equal(draft.tpPrice, 0)
  const beforeAdd = draft.reveal
  await click(container.querySelector(`[aria-label="Add T/P for BTCUSD #${position.ticket}"]`))
  assert.ok(draft.tpPrice > position.current)
  assert.equal(draft.reveal, beforeAdd, 'Adding a stop leaves the viewport alone')
  await change('mt5-position-tp', '')
  await click(button('Update stops'))
  assert.equal(submits[1].url, '/api/v1/trading/stops')
  assert.equal(submits[1].payload.ticket, position.ticket)
  assert.equal(submits[1].payload.identifier, position.identifier)
  assert.equal(submits[1].payload.previous_sl, position.sl)
  assert.equal(submits[1].payload.previous_tp, position.tp)
  assert.equal(submits[1].payload.sl, movedSl)
  assert.equal(submits[1].payload.tp, 0)
  assert.equal(draft, null)
  await render()

  await click(container.querySelector('input[type="checkbox"]'))
  lost = true
  await click(button('SHORT · BID 1.10001'))
  assert.equal(submits.length, 3)
  assert.equal(submits[2].payload.side, 'sell')
  assert.equal(button('LONG · ASK 1.10011').disabled, true)
  await React.act(async () => root.render(null))
  await render()
  assert.equal(container.querySelector('input[type="checkbox"]').checked, true)
  assert.equal(button('LONG · ASK 1.10011').disabled, true)
  await click(button('Check MT5 result'))
  assert.equal(checked, submits[2].payload.request_id)
  assert.equal(submits.length, 3, 'Checking a lost result never dispatches another trade')
  assert.ok(container.textContent.includes('Partial fill verified in MT5.'))
  assert.equal(button('LONG · ASK 1.10011').disabled, false)

  lost = false
  await click(container.querySelector('input[type="checkbox"]'))
  await change('mt5-order-mode', 'buy-limit')
  assert.ok(draft.entryPrice < quote.ask)
  await change('mt5-limit-entry', '1.099001')
  assert.equal(button('Place Buy Limit').disabled, true, 'A working entry must match the tick grid')
  await React.act(async () => draft.onPriceChange('entryPrice', 1.099))
  assert.equal(Number(container.querySelector('#mt5-limit-entry').value), 1.099)
  await click(container.querySelector('[aria-label="Add S/L on chart"]'))
  assert.ok(draft.slPrice < draft.entryPrice)
  await change('mt5-volume', '0.1')
  await change('mt5-ticket-units', 'pips')
  await change('mt5-ticket-sl', '10')
  await change('mt5-ticket-tp', '20')
  assert.equal(draft.slPrice, 1.098)
  assert.equal(draft.tpPrice, 1.101)
  await change('mt5-ticket-units', 'cash')
  assert.equal(Number(container.querySelector('#mt5-ticket-sl').value), 10)
  await change('mt5-ticket-tp', '15')
  assert.equal(draft.tpPrice, 1.1005)
  await React.act(async () => draft.onPreview({ field: 'tpPrice', price: 1.1007 }))
  assert.equal(Number(container.querySelector('#mt5-ticket-tp').value), 17)
  assert.equal(draft.tpPrice, 1.1005, 'Preview does not alter the committed chart draft')
  await React.act(async () => draft.onPreview(null))
  assert.equal(Number(container.querySelector('#mt5-ticket-tp').value), 15)
  await React.act(async () => draft.onPriceChange('entryPrice', 1.0985))
  assert.equal(draft.slPrice, 1.098, 'Moving the entry leaves the stop price fixed')
  assert.equal(draft.tpPrice, 1.1005, 'Moving the entry leaves the target price fixed')
  assert.equal(Number(container.querySelector('#mt5-ticket-tp').value), 20)
  await click(button('Place Buy Limit'))
  assert.equal(submits.length, 3)
  assert.equal(draft.draggable, false)
  await click(button('Send limit order'))
  assert.equal(submits[3].payload.limit_price, 1.0985)
  assert.equal(submits[3].payload.sl, 1.098)
  assert.equal(submits[3].payload.tp, 1.1005)
  await click(limitRow())
  assert.equal(draft.ticket, '789')
  await change('mt5-ticket-units', 'pips')
  await React.act(async () => draft.onPriceChange('entryPrice', 1.0986))
  assert.equal(Number(container.querySelector('#mt5-ticket-sl').value), 6)
  await click(button('Review changes'))
  assert.equal(submits.length, 4)
  await click(button('Save limit changes'))
  assert.equal(submits[4].url, '/api/v1/trading/limits/modify')
  assert.equal(submits[4].payload.order_ticket, '789')
  assert.equal(submits[4].payload.previous_price, 1.0985)
  assert.equal(submits[4].payload.limit_price, 1.0986)
  assert.equal(submits[4].payload.sl, 1.098)
  assert.equal(submits[4].payload.tp, 1.1005)
  assert.ok(container.textContent.includes('Limit order updated.'))
  await change('mt5-order-mode', 'sell-limit')
  assert.ok(draft.entryPrice > quote.bid)
  assert.equal(draft.slPrice, 0, 'Switching order sides clears incompatible draft stops')
  await change('mt5-order-mode', 'market')
  assert.equal(draft, null)
  await render('GBPUSD')
  await click(limitRow())
  assert.equal(selectedSymbol, 'EURUSD', 'Editing a different symbol requests its chart')
  await render('EURUSD')
  assert.equal(draft.ticket, '789')
  assert.equal(draft.entryPrice, 1.0986)
  await click(button('Cancel edit'))
  assert.equal(draft, null)

  // An editor must not survive navigation to a different chart symbol or let
  // a draft proceed on a stale quote or after the underlying position closes.
  await click(button('Edit stops'))
  await render('BTCUSD')
  await render('EURUSD')
  assert.equal(button('Update stops'), undefined)
  assert.equal(draft, null)
  fresh = false
  await render('BTCUSD', 2)
  await click(button('Edit stops'))
  await change('mt5-position-sl', '46000')
  assert.equal(button('Update stops').disabled, true)
  assert.match(container.textContent, /Waiting for a fresh MT5 quote/)
  activePositions = []
  await render('BTCUSD', 3)
  assert.equal(draft, null)
  assert.deepEqual(chartPositions, [])
  assert.equal(button('Update stops').disabled, true)
  activePositions = [position]
  fresh = true

  await render('USD', 1, true)
  assert.equal(button('LONG · ASK —').disabled, true)
  await render('EURUSD', null)
  assert.equal(button('LONG · ASK —').disabled, true)

  await render('EURUSD', 4, false, 'H1')
  const popover = () => document.querySelector('.replay-popover')
  const field = label => [...popover().querySelectorAll('label')].find(node => node.textContent.trim().startsWith(label)).querySelector('input, select')
  const editNumber = (label, value) => React.act(async () => {
    const input = field(label)
    const props = input[Object.getOwnPropertyNames(input).find(key => key.startsWith('__reactProps$'))]
    props.onChange({ currentTarget: { valueAsNumber: value } })
  })
  const saveStrategy = () => click([...popover().querySelectorAll('button')].find(node => node.textContent === 'Save strategy'))
  const dockStrategy = () => container.querySelector('button[aria-label="Strategy"]')
  await click(dockStrategy())
  assert.equal(popover().querySelector('[role="tab"]'), null, 'Live Strategy opens directly to its controls')
  assert.equal(field('Force close one hour before New York rollover').checked, true)
  await editNumber('Maximum loss', 20)
  await click(field('Exit on MA crossover'))
  await click(field('Fixed timeframe'))
  const maFrame = field('MA timeframe')
  await React.act(async () => {
    maFrame.value = 'M15'
    maFrame.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  await saveStrategy()
  await change('mt5-ticket-sl', '')
  await click(button('LONG · ASK 1.10011'))
  await click(button('Send market order'))
  const firstPreset = submits.at(-1).payload
  assert.equal(firstPreset.sl, 1.09811)
  assert.equal(firstPreset.strategy.settings.maExit.timeframe, 'M15')
  assert.equal(firstPreset.strategy.settings.closeBeforeRollover, true)
  await click(dockStrategy())
  await editNumber('Maximum loss', 30)
  await click(field('Force close one hour before New York rollover'))
  await saveStrategy()
  await render('EURUSD', 4, false, 'H4')
  await click(button('LONG · ASK 1.10011'))
  await click(button('Send market order'))
  assert.equal(firstPreset.strategy.settings.stop.amount, 20)
  assert.equal(submits.at(-1).payload.strategy.settings.stop.amount, 30)
  assert.equal(submits.at(-1).payload.strategy.settings.closeBeforeRollover, false)
  assert.equal(submits.at(-1).payload.strategy.settings.maExit.timeframe, 'M15', 'Changing the chart leaves the fixed MA timeframe intact')

  activePositions = [{ ...position, strategy: firstPreset.strategy, strategy_revision: 1 }]
  await render('EURUSD', 5, false, 'H4')
  const rowStrategy = () => container.querySelector(`[aria-label="Strategy for ${position.symbol} #${position.ticket}"]`)
  selectedSymbol = null
  await click(rowStrategy())
  assert.equal(selectedSymbol, null, 'A position strategy opens without switching the chart')
  assert.doesNotMatch(popover().textContent, /SL \(Maximum Loss\)|TP \(Maximum Profit\)/)
  assert.match(popover().textContent, /Use Edit stops/)
  assert.equal(field('MA timeframe').value, 'M15')
  assert.equal(field('Force close one hour before New York rollover').checked, true)
  await click(field('Milestones'))
  await editNumber('When profit reaches', 40)
  await saveStrategy()
  const positionEdit = submits.at(-1)
  assert.equal(positionEdit.url, '/api/v1/trading/strategy')
  assert.equal(positionEdit.payload.identifier, position.identifier)
  assert.equal(positionEdit.payload.strategy_revision, 1)
  assert.equal(positionEdit.payload.preserve_levels, true)
  assert.deepEqual([positionEdit.payload.sl, positionEdit.payload.tp], [position.sl, position.tp])
  assert.equal(positionEdit.payload.strategy.settings.trail.milestones.levels[0].trigger, 40)
  assert.equal(shownStrategyLevels.ticket, position.ticket, 'Saving an enabled milestone opens the chart levels')
  await click(dockStrategy())
  assert.equal(field('Maximum loss').value, '30', 'Saving a row strategy leaves the defaults intact')
  await click([...popover().querySelectorAll('button')].find(node => node.textContent === 'Cancel'))
  await click(container.querySelector('.trade-column-trigger'))
  await click(document.querySelector('[data-column="strategy"] input'))
  assert.equal(rowStrategy(), null)
  assert.match(localStorage.getItem('fyodor.live-trade.hidden-columns.v1'), /strategy/)
  assert.equal(historyReads, 0, 'Closed history loads only when expanded')
  const closePosition = () => container.querySelector(`[aria-label="Close position BTCUSD #${position.ticket}"]`)
  const mouse = (element, type, detail) => element.dispatchEvent(new dom.MouseEvent(type, { bubbles: true, detail }))
  const beforeClose = submits.length
  await React.act(async () => closePosition().focus())
  await click(closePosition())
  assert.match(container.textContent, /Press again to close/)
  const repeatedKey = new dom.KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true })
  await React.act(async () => closePosition().dispatchEvent(repeatedKey))
  assert.equal(repeatedKey.defaultPrevented, true, 'Holding Enter cannot supply the second activation')
  await React.act(async () => closePosition().dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.doesNotMatch(container.textContent, /Press again to close/)
  await React.act(async () => mouse(closePosition(), 'click', 1))
  assert.equal(submits.length, beforeClose, 'One mouse click never submits a close')
  assert.equal(container.querySelector('[aria-label="Confirm position close"]'), null)
  activePositions = activePositions.map(row => ({ ...row, volume: 0.02 }))
  await render('GBPUSD', 5, false, 'H4')
  await React.act(async () => { mouse(closePosition(), 'click', 2); mouse(closePosition(), 'dblclick', 2) })
  assert.equal(submits.length, beforeClose, 'A refreshed position needs a new double-click')
  await React.act(async () => {
    const close = closePosition()
    mouse(close, 'click', 1)
    mouse(close, 'click', 2)
    mouse(close, 'dblclick', 2)
    mouse(close, 'dblclick', 2)
  })
  assert.equal(submits.length, beforeClose + 1, 'Double-click submits exactly one close')
  const manual = submits.at(-1)
  assert.equal(manual.url, '/api/v1/trading/close')
  assert.equal(manual.payload.ticket, position.ticket)
  assert.equal(manual.payload.close_side, 'buy')
  assert.equal(manual.payload.volume, 0.02)
  assert.equal(closePosition(), null, 'The open row disappears after MT5 confirms the update')
  await click(button('Show closed trades'))
  const history = container.querySelector('[aria-label="Closed MT5 trades"]')
  assert.match(history.textContent, /MT5 Mobile/)
  assert.match(history.textContent, /Manual · Fyodor/)
  assert.match(history.textContent, /46200.00/)

  await click(button('Hide closed trades'))
  brokerCurrency = 'CNT'
  brokerTickFactor = 100
  await render('EURUSD', 6)
  await click(dockStrategy())
  assert.match(popover().textContent, /Each \$1 in the strategy is 100 CNT/)
  const slUnits = field('SL, TP and SL+ units')
  assert.equal(slUnits.querySelector('[value="usd"]').disabled, false)
  await React.act(async () => {
    slUnits.value = 'usd'
    slUnits.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  await editNumber('Maximum loss', 3)
  await saveStrategy()
  await click(button('LONG · ASK 1.10011'))
  await click(button('Send market order'))
  assert.equal(submits.at(-1).payload.sl, 1.09711, 'A $3 strategy stop uses 300 CNT on this account')
  assert.deepEqual(submits.at(-1).payload.strategy.settings.stop, { amount: 3, unit: 'usd' }, 'The saved preset stays in dollars')
  assert.equal(submits.at(-1).payload.strategy.settings.target.unit, 'usd', 'The preset shares one unit for both levels')
  activePositions = [position]
  await render('BTCUSD', 7)
  const beforeKeyboardClose = submits.length
  await React.act(async () => closePosition().focus())
  await click(closePosition())
  assert.equal(submits.length, beforeKeyboardClose)
  await click(closePosition())
  assert.equal(submits.length, beforeKeyboardClose + 1, 'Two keyboard activations close the same position')
  assert.equal(submits.at(-1).url, '/api/v1/trading/close')
  console.log('MT5 dock: orders, stop edits, receipt recovery and in-place position close passed.')
} finally {
  await React.act(async () => root.unmount())
  await server.close()
  await dom.close()
  for (const [key, descriptor] of prior) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }
}
