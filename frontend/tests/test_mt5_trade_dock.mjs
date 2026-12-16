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
let loseNextLimitReply = false
let lostLimitRequest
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
      activePositions = activePositions.map(row => row.identifier === payload.identifier ? { ...row, sl: payload.sl, tp: payload.tp, strategy: payload.strategy,
        strategy_revision: payload.strategy_revision + 1 } : row)
      return response({ status: 'done', message: 'Position strategy saved.' })
    }
    if (url.endsWith('/stops')) return response({ status: 'done', message: 'Position levels updated.' })
    if (url.endsWith('/limits/modify')) {
      limits = limits.map(order => order.ticket === payload.order_ticket
        ? { ...order, entry: payload.limit_price, sl: payload.sl, tp: payload.tp,
          ...(payload.strategy ? { strategy: payload.strategy, strategy_revision: payload.limit_strategy_revision + 1 } : {}) } : order)
      return response({ status: 'done', message: 'Limit order updated.', order: payload.order_ticket })
    }
    if (url.endsWith('/limits/cancel')) {
      limits = limits.filter(order => order.ticket !== payload.cancel_order_ticket)
      return response({ status: 'done', message: 'Limit order canceled.', order: payload.cancel_order_ticket })
    }
    if (payload.limit_price) {
      limits = [{ ...payload, digits: quote.digits, price_step: quote.price_step, tick_profit: quote.tick_profit * brokerTickFactor,
        tick_loss: quote.tick_loss * brokerTickFactor, ticket: '789', entry: payload.limit_price, time: position.time }]
      if (loseNextLimitReply) {
        loseNextLimitReply = false
        lostLimitRequest = payload.request_id
        throw new Error('Connection lost after order acceptance')
      }
      return response({ status: 'done', message: 'Limit order accepted by MT5.', order: '789' })
    }
    return response({ status: 'done', message: 'Order filled.', volume: payload.volume, price: quote.ask, deal: '98' })
  }
  if (url.startsWith('/api/v1/trading/receipts/')) {
    checked = url.split('/').at(-1)
    if (checked === lostLimitRequest) return response({ status: 'done', message: 'Working limit order verified in MT5.', order: '789' })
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
  const popover = () => document.querySelector('.replay-popover')
  const popupButton = label => [...popover().querySelectorAll('button')].find(node => node.textContent === label)
  const field = label => [...popover().querySelectorAll('label')].find(node => node.textContent.trim().startsWith(label)).querySelector('input, select')
  const selectField = (label, value) => React.act(async () => {
    const select = field(label)
    select.value = value
    select.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  const editNumber = (label, value) => React.act(async () => {
    const input = field(label)
    input[Object.getOwnPropertyNames(input).find(key => key.startsWith('__reactProps$'))].onChange({ currentTarget: { valueAsNumber: value } })
  })
  const saveStrategy = () => click(popupButton('Save strategy'))
  const dockStrategy = () => container.querySelector('[aria-label="Strategy for new live orders"]')
  const rowStrategy = () => container.querySelector('[aria-label^="Strategy for BTCUSD"]')
  const gear = () => container.querySelector('[aria-label="Live Trade settings"]')
  const closePosition = () => container.querySelector('[aria-label^="Close position BTCUSD"]')
  const mouse = (element, detail) => element.dispatchEvent(new dom.MouseEvent('click', { bubbles: true, detail }))
  let draft = null
  let selectedSymbol = null
  let chartPositions = null
  let entryPosition = null
  const onChartDraft = value => { draft = value }
  const onSelectSymbol = value => { selectedSymbol = value }
  const onPositionsChange = value => { chartPositions = value }
  const onShowEntry = value => { entryPosition = value }
  const render = (symbol = 'EURUSD', generation = 1, synthetic = false, timeframe = 'M1') =>
    React.act(async () => root.render(React.createElement(Mt5TradeDock, {
      symbol, timeframe, generation: generation ?? undefined, synthetic, onChartDraft, onSelectSymbol, onPositionsChange, onShowEntry,
    })))

  await render()
  assert.deepEqual(chartPositions, [position])
  await click(button('Show entry'))
  assert.deepEqual(entryPosition, position)
  assert.equal(draft, null)
  assert.equal(button('Show levels'), undefined)
  assert.equal(button('Edit stops'), undefined)
  assert.equal(container.querySelector('#mt5-ticket-sl, #mt5-ticket-tp, #mt5-comment'), null)
  assert.match(container.textContent, /MT5 Mobile/)
  assert.match(container.textContent, /−\$555\.55/)
  assert.ok(container.textContent.includes(position.comment))
  assert.equal(container.querySelector('input[type="checkbox"]'), null)
  await click(gear())
  assert.match(popover().textContent, /Broker-Demo #12345/)
  assert.equal(field('One-click trading').checked, false)
  await click(gear())

  await click(dockStrategy())
  assert.equal(field('Force close one hour before New York rollover').checked, true)
  await editNumber('Maximum loss', -10)
  await editNumber('Maximum profit', 20)
  await click(field('Exit on MA crossover'))
  await click(field('Fixed timeframe'))
  await selectField('MA timeframe', 'M15')
  await saveStrategy()
  await change('mt5-volume', '0.02')
  await click(button('LONG · ASK 1.10011'))
  assert.equal(submits.length, 0)
  await click(button('Cancel'))
  await click(button('LONG · ASK 1.10011'))
  assert.ok(container.querySelector('[aria-label="Confirm market order"]').textContent.includes(login))
  await click(button('Send market order'))
  const { strategy: initialStrategy, ...initialOrder } = submits[0].payload
  assert.equal(initialStrategy.settings.maExit.timeframe, 'M15')
  assert.deepEqual({ ...initialOrder, request_id: undefined }, {
    request_id: undefined, symbol: 'EURUSD', login, server: account.server, side: 'buy', volume: 0.02,
    sl: 1.09911, tp: 1.10211, comment: '',
  })

  await click(rowStrategy())
  assert.equal(selectedSymbol, 'BTCUSD')
  assert.equal(draft, null)
  await render('BTCUSD')
  assert.ok(popover(), 'The position Strategy stays open while the chart switches symbols')
  assert.equal(draft.ticket, position.ticket)
  assert.equal(draft.entryPrice, undefined)
  assert.equal(draft.draggable, true)
  assert.equal(draft.slPrice, position.sl)
  assert.equal(draft.tpPrice, position.tp)
  const strategyWindow = popover()
  const grip = strategyWindow.querySelector('[aria-label="Move Strategy window"]')
  const placement = () => [strategyWindow.style.left, strategyWindow.style.top]
  strategyWindow.getBoundingClientRect = () => new dom.DOMRect(...placement().map(parseFloat),
    parseFloat(strategyWindow.style.width), 250)
  const pointer = (type, clientX, clientY) => React.act(async () => grip.dispatchEvent(new dom.PointerEvent(type,
    { pointerId: 7, button: 0, clientX, clientY, bubbles: true })))
  const initialPlacement = placement().map(parseFloat)
  await pointer('pointerdown', 160, 40)
  await pointer('pointermove', 200, 85)
  assert.deepEqual(placement().map(parseFloat), [initialPlacement[0] + 40, initialPlacement[1] + 45])
  await pointer('pointermove', 5000, 5000)
  assert.deepEqual(placement().map(parseFloat), [dom.innerWidth - parseFloat(strategyWindow.style.width) - 8, dom.innerHeight - 258])
  await pointer('pointerup', 5000, 5000)
  const boundedPlacement = placement()
  await pointer('pointermove', 0, 0)
  assert.deepEqual(placement(), boundedPlacement, 'Releasing the grip stops moving the window')
  await React.act(async () => grip.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true })))
  const keyboardPlacement = placement()
  assert.equal(parseFloat(keyboardPlacement[1]), parseFloat(boundedPlacement[1]) - 16)
  await React.act(async () => dom.dispatchEvent(new dom.Event('resize')))
  assert.deepEqual(placement(), keyboardPlacement, 'A resize preserves a Strategy position that still fits')
  const viewport = { width: dom.innerWidth, height: dom.innerHeight }
  await React.act(async () => {
    dom.happyDOM.setViewport({ width: 540, height: 430 })
    dom.dispatchEvent(new dom.Event('resize'))
  })
  assert.deepEqual(placement().map(parseFloat), [8, 172], 'Shrinking the viewport keeps the whole window reachable')
  await React.act(async () => {
    dom.happyDOM.setViewport(viewport)
    dom.dispatchEvent(new dom.Event('resize'))
  })
  const draggedPlacement = placement()
  const firstReveal = draft.reveal
  await click(popupButton('Fit levels on chart'))
  assert.ok(draft.reveal > firstReveal)
  await React.act(async () => draft.onPriceChange('slPrice', btcQuote.ask + 1))
  assert.equal(popupButton('Save strategy').disabled, true, 'A stop above Bid cannot be submitted for a long position')
  await React.act(async () => draft.onPriceChange('slPrice', position.sl - 0.001))
  assert.equal(popupButton('Save strategy').disabled, true, 'An off-tick stop cannot be submitted')
  await React.act(async () => draft.onPriceChange('slPrice', position.sl))
  const movedSl = 46008.86
  await React.act(async () => draft.onPreview({ field: 'slPrice', price: movedSl }))
  assert.match(popover().textContent, /Locks in profit/)
  assert.equal(popover().querySelector('[aria-label="Maximum Loss (SL) amount"]').value, '100')
  assert.match(container.querySelector('.mt5-positions tbody').textContent, /\+\$200\.00.*Draft/)
  assert.equal(draft.slPrice, position.sl)
  assert.equal(popupButton('Save strategy').disabled, true)
  await React.act(async () => draft.onPreview(null))
  const enterPositionAmount = (level, value) => React.act(async () => {
    const input = popover().querySelector(`[aria-label="${level} amount"]`)
    input[Object.getOwnPropertyNames(input).find(key => key.startsWith('__reactProps$'))].onChange({ currentTarget: { value } })
  })
  for (const [amount, price] of [['-5', 45903.86], ['0', 45908.86], ['5', 45913.86]]) {
    await enterPositionAmount('Maximum Loss (SL)', amount)
    assert.equal(draft.slPrice, price)
  }
  await React.act(async () => draft.onPriceChange('slPrice', movedSl))
  const tpAction = popupButton('Remove TP')
  const tpPrice = strategyWindow.querySelector('[aria-label="TP price"]')
  await enterPositionAmount('Maximum Profit (TP)', '600')
  assert.equal(draft.tpPrice, 46508.86)
  await React.act(async () => draft.onPriceChange('tpPrice', 46408.86))
  assert.equal(popover().querySelector('[aria-label="Maximum Profit (TP) amount"]').value, '500')
  await click(tpAction)
  assert.equal(draft.tpPrice, 0)
  assert.equal(popupButton('Add TP'), tpAction, 'Adding and removing a target uses the same action slot')
  assert.equal(strategyWindow.querySelector('[aria-label="TP price"]'), tpPrice)
  await click(popupButton('Add TP'))
  assert.ok(draft.tpPrice > position.current)
  assert.equal(popupButton('Remove TP'), tpAction)
  await click(popupButton('Remove TP'))
  assert.deepEqual(placement(), draggedPlacement, 'Editing a trade keeps the chosen window position')
  assert.equal(submits.length, 1, 'Chart and popover changes remain a draft before Save strategy')
  await click(field('Milestones'))
  await editNumber('When profit reaches', 40)
  assert.equal(draft.milestones[0].stop, position.entry)
  await React.act(async () => draft.onMilestoneChange(1, position.entry + 5))
  assert.equal(draft.milestones[0].stop, position.entry + 5)
  await saveStrategy()
  const positionEdit = submits[1]
  assert.equal(positionEdit.url, '/api/v1/trading/strategy')
  assert.deepEqual(positionEdit.payload.position_basis, { side: position.side, entry: position.entry, volume: position.volume })
  assert.deepEqual([positionEdit.payload.sl, positionEdit.payload.tp], [movedSl, 0])
  assert.deepEqual([positionEdit.payload.previous_sl, positionEdit.payload.previous_tp], [position.sl, position.tp])
  assert.equal(positionEdit.payload.strategy.settings.trail.milestones.levels[0].trigger, 40)
  assert.equal(positionEdit.payload.strategy.settings.trail.milestones.levels[0].lock, 5)
  assert.equal(draft, null)

  await click(rowStrategy())
  activePositions = [{ ...activePositions[0], sl: 46010, volume: 0.02 }]
  await React.act(async () => new Promise(resolve => setTimeout(resolve, 2100)))
  assert.match(popover().textContent, /Position changed in MT5/)
  assert.equal(popupButton('Save strategy').disabled, true)
  assert.equal(draft, null)
  await click(popupButton('Cancel'))
  await click(rowStrategy())
  await render()
  assert.equal(popover(), null, 'Changing to an unrelated symbol cancels the current strategy draft')

  await click(gear())
  await click(field('One-click trading'))
  await click(gear())
  lost = true
  await click(button('SHORT · BID 1.10001'))
  assert.equal(submits.length, 3)
  assert.equal(button('LONG · ASK 1.10011').disabled, true)
  await React.act(async () => root.render(null))
  await render()
  await click(gear())
  assert.equal(field('One-click trading').checked, true)
  await click(gear())
  await click(button('Check MT5 result'))
  assert.equal(checked, submits[2].payload.request_id)
  assert.equal(submits.length, 3, 'Checking a lost result never dispatches another trade')
  assert.match(container.textContent, /Partial fill verified in MT5/)
  lost = false
  await click(gear())
  await click(field('One-click trading'))
  await click(gear())

  const limitClock = () => container.querySelector('button[aria-label="Limit order"]')
  await click(limitClock())
  assert.ok(draft.entryPrice < quote.ask)
  assert.equal(draft.draggableFields, undefined, 'Entry, SL, and TP can all be dragged in the limit draft')
  await change('mt5-limit-entry', '1.099001')
  assert.equal(button('Review Buy Limit').disabled, true)
  await React.act(async () => draft.onPriceChange('entryPrice', 1.0985))
  assert.equal(draft.slPrice, 1.0975)
  assert.equal(draft.tpPrice, 1.1005)
  const limitStrategy = label => container.querySelector(`[aria-label="${label}"]`)
  await click(limitStrategy('Strategy for limit draft'))
  await click(popupButton('Remove SL'))
  assert.equal(draft.slPrice, 0)
  await click(popupButton('Add SL'))
  assert.ok(draft.slPrice > 0 && draft.slPrice < draft.entryPrice)
  await editNumber('Maximum Loss', -10)
  assert.equal(draft.slPrice, 1.0975, 'Typing maximum loss sets the SL line')
  await React.act(async () => draft.onPreview({ field: 'tpPrice', price: 1.1008 }))
  assert.equal(field('Maximum Profit').value, '23')
  assert.equal(draft.tpPrice, 1.1005, 'A pointer preview leaves the confirmed draft unchanged')
  await React.act(async () => { draft.onPreview(null); draft.onPriceChange('tpPrice', 1.1008) })
  assert.equal(field('Maximum Profit').value, '23')
  await selectField('TP units', 'cnt')
  assert.equal(field('Maximum Profit').value, '230')
  assert.equal(draft.tpPrice, 1.1008, 'Changing units keeps the target at its chart price')
  await click(popupButton('Done'))
  await click(button('Review Buy Limit'))
  assert.equal(submits.length, 3)
  await click(button('Send limit order'))
  assert.equal(submits[3].payload.limit_price, 1.0985)
  assert.equal(submits[3].payload.tp, 1.1008)
  assert.deepEqual(submits[3].payload.strategy.settings.target, { unit: 'cnt', amount: 230 })
  await click(limitRow())
  assert.equal(draft.ticket, '789')
  await React.act(async () => draft.onPriceChange('entryPrice', 1.0986))
  assert.equal(draft.slPrice, 1.0975, 'Moving a working limit preserves its configured stop')
  assert.equal(draft.tpPrice, 1.1008)
  await click(limitStrategy('Strategy for limit order #789'))
  assert.equal(field('Maximum Profit').value, '22')
  await editNumber('Maximum Profit', 20)
  assert.equal(draft.tpPrice, 1.1006, 'Typing a working limit target updates its chart line')
  await click(popupButton('Done'))
  await click(button('Review changes'))
  await click(button('Save limit changes'))
  assert.equal(submits[4].url, '/api/v1/trading/limits/modify')
  assert.equal(submits[4].payload.previous_price, 1.0985)
  assert.equal(submits[4].payload.limit_price, 1.0986)
  assert.equal(submits[4].payload.sl, 1.0975)
  assert.equal(submits[4].payload.tp, 1.1006)
  await click(limitClock())
  await change('mt5-limit-entry', '1.10005')
  assert.equal(button('Review limit').disabled, true, 'A level inside the spread has no limit side')
  await React.act(async () => draft.onPriceChange('entryPrice', 1.1015))
  assert.ok(draft.slPrice > draft.entryPrice)
  assert.equal(draft.side, 'sell')
  assert.equal(draft.tpPrice, 1.0995, 'The next draft starts with the saved Strategy defaults')
  await click(limitClock())
  assert.equal(draft, null)

  fresh = false
  await render('BTCUSD', 3)
  assert.equal(closePosition().disabled, true, 'A stale quote disables position close')
  await click(rowStrategy())
  await React.act(async () => draft.onPriceChange('slPrice', movedSl))
  assert.equal(popupButton('Save strategy').disabled, true)
  assert.match(popover().textContent, /Waiting for a fresh MT5 quote/)
  await click(popupButton('Cancel'))
  fresh = true
  await render('USD', 4, true)
  assert.equal(button('LONG · ASK —').disabled, true)
  await render('EURUSD', null)
  assert.equal(button('LONG · ASK —').disabled, true)

  await render('EURUSD', 5, false, 'H4')
  assert.equal(historyReads, 0, 'Closed history loads only when selected')
  const beforeClose = submits.length
  await React.act(async () => closePosition().focus())
  await React.act(async () => mouse(closePosition(), 1))
  assert.match(container.textContent, /Press again to confirm/)
  assert.equal(submits.length, beforeClose)
  const repeatedKey = new dom.KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true })
  await React.act(async () => closePosition().dispatchEvent(repeatedKey))
  assert.equal(repeatedKey.defaultPrevented, true)
  await React.act(async () => closePosition().dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.doesNotMatch(container.textContent, /Press again to confirm/)
  await React.act(async () => mouse(closePosition(), 1))
  activePositions = activePositions.map(row => ({ ...row, volume: 0.03 }))
  await render('GBPUSD', 5, false, 'H4')
  assert.doesNotMatch(container.textContent, /Press again to confirm/)
  await React.act(async () => mouse(closePosition(), 2))
  assert.equal(submits.length, beforeClose, 'A close arm expires when the position size changes')
  await React.act(async () => mouse(closePosition(), 3))
  assert.equal(submits.length, beforeClose + 1)
  assert.equal(submits.at(-1).url, '/api/v1/trading/close')
  assert.equal(submits.at(-1).payload.volume, 0.03)
  assert.equal(closePosition(), null)
  await click(button('Closed Trade'))
  assert.equal(container.querySelector('[aria-label="Open MT5 positions and limit orders"]'), null)
  assert.match(container.querySelector('[aria-label="Closed MT5 trades"]').textContent, /Manual · Fyodor/)
  await click(button('Open Trade'))
  assert.equal(container.querySelector('[aria-label="Closed MT5 trades"]'), null)
  assert.ok(container.querySelector('[aria-label="Open MT5 positions and limit orders"]'))

  brokerCurrency = 'CNT'
  brokerTickFactor = 100
  await render('EURUSD', 6)
  await click(dockStrategy())
  assert.match(popover().textContent, /Each \$1 in the strategy is 100 CNT/)
  await selectField('SL and SL+ units', 'usd')
  await editNumber('Maximum loss', -3)
  await saveStrategy()
  await click(button('LONG · ASK 1.10011'))
  await click(button('Send market order'))
  assert.equal(submits.at(-1).payload.sl, 1.09711, 'A $3 strategy stop uses 300 CNT on this account')
  assert.equal(submits.at(-1).payload.strategy.settings.maExit.timeframe, 'M15')
  assert.deepEqual(submits.at(-1).payload.strategy.settings.stop, { amount: 3, unit: 'usd' })
  assert.equal(submits.at(-1).payload.strategy.settings.target.unit, 'pips')
  await click(dockStrategy())
  await selectField('SL and SL+ units', 'cnt')
  assert.equal(field('Maximum loss').value, '-300')
  await selectField('TP units', 'usd')
  await editNumber('Maximum profit', 6)
  await saveStrategy()
  await click(button('LONG · ASK 1.10011'))
  await click(button('Send market order'))
  assert.equal(submits.at(-1).payload.sl, 1.09711)
  assert.equal(submits.at(-1).payload.tp, 1.10611)
  assert.deepEqual(submits.at(-1).payload.strategy.settings.stop, { amount: 300, unit: 'cnt' })
  activePositions = [position]
  await render('BTCUSD', 7)
  const beforeKeyboardClose = submits.length
  await click(closePosition())
  assert.equal(submits.length, beforeKeyboardClose)
  await click(closePosition())
  assert.equal(submits.length, beforeKeyboardClose + 1)
  activePositions = [position]
  await React.act(async () => root.render(null))
  localStorage.setItem('fyodor.live-trade.hidden-columns.v1', '["profit"]')
  await render('EURUSD', 8)
  assert.ok(closePosition(), 'Position close stays visible with P/L hidden')
  const cancelLimit = container.querySelector('[aria-label="Cancel limit order EURUSD #789"]')
  const beforeCancel = submits.length
  await click(cancelLimit)
  assert.equal(submits.length, beforeCancel)
  await click(cancelLimit)
  assert.equal(submits.at(-1).url, '/api/v1/trading/limits/cancel')
  assert.equal(submits.at(-1).payload.cancel_order_ticket, '789')
  assert.equal(container.querySelector('[aria-label="Cancel limit order EURUSD #789"]'), null)
  console.log('MT5 dock: presets, combined strategy and stop edits, history toggle, receipt recovery, and close confirmation passed.')

  const { TradeEntryDock } = await server.ssrLoadModule('./src/entry-trade/trade-entry/TradeEntryDock.tsx')
  const { formatProtectionAmount } = await server.ssrLoadModule('./src/entry-trade/trade-entry/trade-entry-model.ts')
  assert.deepEqual([-1.593408969, 4.057358826].map(value => formatProtectionAmount(value, 'usd')), ['-1.59', '4.06'])
  assert.equal(formatProtectionAmount(405.7358826, 'cnt'), '406')
  assert.notEqual(Number(formatProtectionAmount(0.0001, 'usd')), 0, 'A small nonzero estimate stays distinct from breakeven')
  const renderTradeEntry = (symbol, generation) => React.act(async () => root.render(React.createElement(TradeEntryDock, {
    key: generation, symbol, generation, timeframe: 'M1', onChartDraft, onSelectSymbol, onPositionsChange, synthetic: false,
  })))
  const panel = () => document.querySelector('.trade-entry-panel')
  const panelButton = label => [...panel().querySelectorAll('button')].find(node => node.textContent === label)
  const toggle = (field, action) => click(panel().querySelector(`[aria-label="Turn ${field} ${action}"]`))
  const control = label => [...panel().querySelectorAll('label')].find(node => node.textContent.trimStart().startsWith(label)).querySelector('input')
  const unit = field => panel().querySelector(`[aria-label="${field} units"]`)
  const edit = (element, value) => React.act(async () => {
    const props = element[Object.getOwnPropertyNames(element).find(key => key.startsWith('__reactProps$'))]
    if (props) props.onChange({ target: { value, validity: element.validity } })
    else {
      element.value = value
      element.dispatchEvent(new dom.Event('change', { bubbles: true }))
    }
  })
  const headerStrategy = () => container.querySelector('[aria-label="Strategy for new orders"]')
  await renderTradeEntry('EURUSD', 9)
  const clock = () => container.querySelector('[aria-label="Limit order"]')
  assert.ok(button('Long · Ask 1.10011').classList.contains('trade-entry-long'))
  assert.ok(button('Short · Bid 1.10001').classList.contains('trade-entry-short'))
  await click(clock())
  assert.deepEqual([draft.slPrice, draft.tpPrice], [0, 0])
  assert.equal(draft.entryLineWidth, 3)
  assert.ok(draft.slGuide < draft.entryPrice && draft.tpGuide > draft.entryPrice)
  const draggedGuide = draft.slGuide
  await React.act(async () => draft.onPriceChange('slPrice', draft.slGuide))
  assert.ok(Number(control('Maximum Loss').value) < 0)
  assert.equal(draft.slGuide, undefined)
  await toggle('SL', 'off')
  assert.equal(draft.slPrice, 0)
  assert.ok(draft.slGuide > 0)
  await toggle('SL', 'on')
  assert.equal(draft.slPrice, draggedGuide)
  await toggle('SL', 'off')
  await click(panelButton('Place Buy Limit'))
  assert.deepEqual([submits.at(-1).payload.sl, submits.at(-1).payload.tp], [0, 0], 'Untouched guides are excluded from the order')
  await click(button('Cancel limit'))
  await click(panelButton('Confirm cancellation'))

  await click(clock())
  await edit(unit('SL'), 'usd')
  const beforeLostLimit = submits.length
  loseNextLimitReply = true
  await click(panelButton('Place Buy Limit'))
  assert.equal(panelButton('Place Buy Limit').disabled, true)
  await click(button('Check MT5 result'))
  assert.equal(panel(), null, 'A verified placement closes the original draft')
  assert.equal(submits.length, beforeLostLimit + 1, 'Verification only checks the original request')
  await click(container.querySelector('[aria-label="Strategy for EURUSD #789"]'))
  assert.equal(unit('SL').value, 'usd', 'Recovered orders keep their selected units')
  await click(panelButton('Cancel'))
  await click(button('Cancel limit'))
  await click(panelButton('Confirm cancellation'))

  await click(headerStrategy())
  assert.equal(unit('SL').value, 'cnt')
  assert.equal(unit('TP').value, 'cnt')
  await toggle('SL', 'on')
  await toggle('TP', 'on')
  await edit(control('Maximum Loss'), '-500')
  await edit(unit('SL'), 'usd')
  assert.equal(control('Maximum Loss').value, '-5', 'A $5 loss equals a 500 CNT loss')
  await edit(unit('TP'), 'pips')
  await edit(control('Maximum Profit'), '20')
  await click(panelButton('Save defaults'))
  const beforeMarket = submits.length
  await click(button('Long · Ask 1.10011'))
  assert.equal(submits.length, beforeMarket)
  await click(panelButton('Send market order'))
  assert.deepEqual([submits.at(-1).payload.side, submits.at(-1).payload.sl, submits.at(-1).payload.tp], ['buy', 1.09511, 1.10211])
  assert.equal('limit_price' in submits.at(-1).payload, false)

  await click(clock())
  assert.match(panel().textContent, /Buy Limit/)
  const originalPrices = [draft.slPrice, draft.tpPrice]
  const tickFactor = brokerTickFactor
  brokerTickFactor *= 2
  await React.act(async () => new Promise(resolve => setTimeout(resolve, 2100)))
  assert.deepEqual([draft.slPrice, draft.tpPrice], originalPrices, 'Tick-value refreshes keep the chart prices fixed')
  assert.equal(control('Maximum Loss').value, '-10.00', 'The refreshed cash estimate reflects the fixed price')
  brokerTickFactor = tickFactor
  await React.act(async () => new Promise(resolve => setTimeout(resolve, 2100)))
  assert.deepEqual([draft.slPrice, draft.tpPrice], originalPrices)
  await React.act(async () => draft.onPreview({ field: 'entryPrice', price: 1.0998 }))
  assert.equal(control('Maximum Loss').value, '-4.90', 'The amount changes during entry drag preview')
  assert.deepEqual([draft.slPrice, draft.tpPrice], originalPrices)
  await React.act(async () => { draft.onPreview(null); draft.onPriceChange('entryPrice', 1.0998) })
  assert.equal(control('Maximum Loss').value, '-4.90')
  assert.equal(control('Maximum Profit').value, '21')
  await edit(control('Limit entry'), String((quote.bid + quote.ask) / 2))
  assert.equal(panelButton('Place limit').disabled, true, 'An entry inside the spread remains unplaceable')
  assert.equal(draft.entryLabel, 'LIMIT DRAFT')
  assert.ok(draft.slPrice < draft.entryPrice && draft.tpPrice > draft.entryPrice)
  await edit(control('Limit entry'), '1.10111')
  assert.equal(draft.side, 'sell')
  assert.deepEqual([draft.slPrice, draft.tpPrice], originalPrices, 'Changing sides leaves both prices where they were')
  assert.equal(panelButton('Place Sell Limit').disabled, true, 'Levels on the wrong side must be adjusted before placement')
  await edit(control('Maximum Loss'), '-5')
  assert.equal(draft.slPrice, 1.10611)
  assert.equal(control('Maximum Loss').value, '-5')
  await React.act(async () => draft.onPriceChange('tpPrice', 1.09811))
  assert.equal(control('Maximum Profit').value, '30')
  await click(panelButton('Place Sell Limit'))
  assert.deepEqual([submits.at(-1).payload.limit_price, submits.at(-1).payload.side, submits.at(-1).payload.tp], [1.10111, 'sell', 1.09811])
  assert.match(container.textContent, /1\.10611 \(-500 CNT\).*1\.09811 \(300 CNT\)/)
  assert.ok([...container.querySelectorAll('.trade-entry-short')].some(cell => cell.textContent === 'Sell Limit'))
  await click(container.querySelector('[aria-label="Strategy for EURUSD #789"]'))
  assert.equal(draft.tpPrice, 1.09811)
  assert.match(panel().querySelector('header').textContent, /Short #789/)
  assert.deepEqual([unit('SL').value, unit('TP').value], ['usd', 'pips'], 'Working orders retain the submitted display units')
  assert.equal(control('Maximum Loss').value, '-5.00')
  await edit(control('Limit entry'), '1.10121')
  assert.deepEqual([draft.slPrice, draft.tpPrice], [1.10611, 1.09811], 'A working limit entry also keeps both protection prices fixed')
  assert.equal(control('Maximum Loss').value, '-4.90')
  assert.equal(control('Maximum Profit').value, '31')
  await edit(control('Limit entry'), '1.10111')
  await edit(control('Maximum Loss'), '0')
  assert.equal(draft.slPrice, draft.entryPrice)
  assert.equal(panelButton('Save Strategy').disabled, true, 'MT5 requires working limit protection away from its entry')
  await toggle('SL', 'off')
  assert.equal(draft.slPrice, 0)
  await toggle('SL', 'on')
  assert.equal(draft.slPrice, draft.entryPrice)
  await edit(control('Maximum Loss'), '-5')
  assert.equal(draft.slPrice, 1.10611)
  await edit(unit('TP'), 'pips')
  await edit(control('Maximum Profit'), '35')
  await click(panelButton('Save Strategy'))
  assert.equal(submits.at(-1).url, '/api/v1/trading/limits/modify')
  assert.equal(submits.at(-1).payload.tp, 1.09761)
  await click(button('Cancel limit'))
  await click(panelButton('Confirm cancellation'))
  assert.equal(submits.at(-1).url, '/api/v1/trading/limits/cancel')
  await click(headerStrategy())
  assert.equal(control('Maximum Profit').value, '20', 'Editing an existing limit leaves new-order defaults alone')
  await click(panelButton('Cancel'))

  brokerCurrency = 'USD'
  brokerTickFactor = 1
  await renderTradeEntry('BTCUSD', 10)
  await click(headerStrategy())
  assert.equal(unit('SL').value, 'usd')
  assert.equal(unit('TP').value, 'usd')
  assert.equal(control('Maximum Loss').value, '0', 'A different account gets its own defaults')
  await click(panelButton('Cancel'))
  await click(container.querySelector(`[aria-label="Strategy for BTCUSD #${position.ticket}"]`))
  assert.match(panel().querySelector('header').textContent, new RegExp(`Long #${position.ticket}`))
  assert.equal(draft.reveal, 0, 'Opening position Strategy preserves zoom')
  await edit(control('Maximum Loss'), '0')
  assert.equal(draft.slPrice, position.entry, 'Zero explicitly sets the SL at the fill price')
  assert.equal(control('Maximum Loss').value, '0')
  assert.match(panel().textContent, /Breakeven/)
  await toggle('SL', 'off')
  assert.equal(draft.slPrice, 0, 'Only turning the level off removes the broker price')
  await toggle('SL', 'on')
  assert.equal(draft.slPrice, position.entry, 'Turning the level on restores breakeven')
  await edit(control('Maximum Loss'), '5')
  assert.match(panel().textContent, /Locks in profit/)
  assert.equal(draft.slPrice, position.entry + 2.5)
  await click(panelButton('Cancel'))
  await click(container.querySelector(`[aria-label="Strategy for BTCUSD #${position.ticket}"]`))
  activePositions = [{ ...position, sl: 45700, strategy_revision: 1 }]
  await React.act(async () => new Promise(resolve => setTimeout(resolve, 2100)))
  assert.equal(draft.slPrice, 45700)
  assert.equal(draft.draggable, true, 'An untouched editor follows the refreshed MT5 position')
  await React.act(async () => draft.onPriceChange('slPrice', 45800))
  assert.equal(control('Maximum Loss').value, '-108.86')
  activePositions = [{ ...activePositions[0], sl: 45725 }]
  await React.act(async () => new Promise(resolve => setTimeout(resolve, 2100)))
  assert.equal(draft.slPrice, 45800)
  assert.equal(panelButton('Save Strategy').disabled, true)
  await click(panelButton('Reload MT5 levels'))
  assert.equal(draft.slPrice, 45725)
  await React.act(async () => draft.onPriceChange('slPrice', 45800))
  await click(panelButton('Save Strategy'))
  assert.equal(submits.at(-1).url, '/api/v1/trading/strategy')
  assert.deepEqual([submits.at(-1).payload.previous_sl, submits.at(-1).payload.sl, submits.at(-1).payload.strategy_revision], [45725, 45800, 1])
  assert.equal(submits.at(-1).payload.strategy.settings.closeBeforeRollover, false, 'A basic position edit creates no automatic exit rules')
  await click(button('Close position'))
  await click(panelButton('Confirm close'))
  assert.equal(submits.at(-1).url, '/api/v1/trading/close')
  await click(button('Closed Trade'))
  assert.match(container.querySelector('[aria-label="Closed trades"]').textContent, /BTCUSD/)

  localStorage.setItem('fyodor.trade-entry.defaults:' + JSON.stringify([account.server, login, 'USD']),
    JSON.stringify({ sl: { amount: 5, unit: 'usd' }, tp: { amount: 5, unit: 'usd' } }))
  Object.assign(btcQuote, { bid: position.entry, ask: position.entry + 0.5 })
  activePositions = [{ ...position, sl: 0, tp: 0 }]
  await renderTradeEntry('BTCUSD', 11)
  await click(headerStrategy())
  assert.deepEqual([control('Maximum Loss').value, control('Maximum Profit').value], ['-5', '5'], 'Existing defaults migrate to signed amounts')
  await click(panelButton('Cancel'))
  await click(container.querySelector(`[aria-label="Strategy for BTCUSD #${position.ticket}"]`))
  await toggle('SL', 'on')
  await toggle('TP', 'on')
  await edit(control('Maximum Loss'), '-5')
  await edit(control('Maximum Profit'), '5')
  const reviewed = [45903.86, 45911.36]
  assert.deepEqual([draft.slPrice, draft.tpPrice], reviewed)
  await click(panelButton('Save Strategy'))
  assert.deepEqual([submits.at(-1).payload.sl, submits.at(-1).payload.tp], reviewed)
  assert.match(container.textContent, /45903\.86 \(-5\$\).*45911\.36 \(5\$\)/)
  assert.ok([...container.querySelectorAll('td.trade-entry-long')].some(cell => cell.textContent === '5.82'))
  await click(container.querySelector(`[aria-label="Strategy for BTCUSD #${position.ticket}"]`))
  assert.deepEqual([control('Maximum Loss').value, control('Maximum Profit').value], ['-5.00', '5.00'], 'Reopening displays rounded cash amounts')
  await toggle('SL', 'off')
  await click(panelButton('Save Strategy'))
  assert.deepEqual([submits.at(-1).payload.sl, submits.at(-1).payload.tp], [0, reviewed[1]])
  await click(container.querySelector(`[aria-label="Strategy for BTCUSD #${position.ticket}"]`))
  assert.equal(control('Maximum Loss').value, '-5.00', 'Saving SL off remembers the amount')
  assert.equal(control('Maximum Loss').disabled, true)
  await toggle('SL', 'on')
  assert.equal(draft.slPrice, reviewed[0])

  activePositions = [{ ...position, side: 'sell', profit: -5.82, sl: 0, tp: 0 }]
  await renderTradeEntry('BTCUSD', 12)
  assert.ok([...container.querySelectorAll('td.trade-entry-short')].some(cell => cell.textContent === '-5.82'))
  await click(container.querySelector(`[aria-label="Strategy for BTCUSD #${position.ticket}"]`))
  assert.match(panel().querySelector('header').textContent, /Short #/)
  await toggle('SL', 'on')
  await toggle('TP', 'on')
  await edit(control('Maximum Loss'), '-5')
  await edit(control('Maximum Profit'), '5')
  const reviewedShort = [45913.86, 45906.36]
  assert.deepEqual([draft.slPrice, draft.tpPrice], reviewedShort)
  await edit(unit('SL'), 'cnt')
  await edit(unit('TP'), 'pips')
  assert.deepEqual([control('Maximum Loss').value, control('Maximum Profit').value], ['-500', '2.5'])
  assert.deepEqual([draft.slPrice, draft.tpPrice], reviewedShort, 'Switching units never moves open position stops')
  await click(panelButton('Save Strategy'))
  assert.deepEqual([submits.at(-1).payload.sl, submits.at(-1).payload.tp], reviewedShort)

  Object.assign(quote, { tick_profit: 0, tick_loss: 0 })
  await renderTradeEntry('EURUSD', 13)
  await click(clock())
  assert.equal(control('Maximum Loss').disabled, true)
  assert.match(panel().textContent, /Cash estimate unavailable/)
  await toggle('SL', 'off')
  await toggle('SL', 'on')
  assert.ok(draft.slPrice > 0, 'Adding a stop by price works without cash data')
  await edit(unit('SL'), 'pips')
  assert.ok(Number(control('Maximum Loss').value) < 0)
  await click(panelButton('Cancel'))

  activePositions = []
  account.netting = true
  Object.assign(quote, { tick_profit: 1, tick_loss: 1 })
  await renderTradeEntry('EURUSD', 14)
  await click(button('Long · Ask 1.10011'))
  const newShort = { ...position, symbol: 'EURUSD', side: 'sell', entry: 1.12, sl: 0, tp: 0 }
  activePositions = [newShort]
  await React.act(async () => new Promise(resolve => setTimeout(resolve, 2100)))
  assert.match(panel().textContent, /The net position changed/)
  assert.equal(panelButton('Send market order').disabled, true)
  await click(panelButton('Back'))
  await click(button('Long · Ask 1.10011'))
  await click(panelButton('Send market order'))
  assert.deepEqual(submits.at(-1).payload.net_position, { position: {
    ticket: newShort.ticket, identifier: newShort.identifier, side: 'sell', entry: 1.12, volume: newShort.volume, sl: 0, tp: 0,
  } })
  limits = null
  await renderTradeEntry('EURUSD', 15)
  assert.match(container.textContent, /Working limits are unavailable/)
  assert.match(container.textContent, /EURUSD/, 'Open positions remain visible without the limit list')
  activePositions = []
  await renderTradeEntry('EURUSD', 16)
  assert.doesNotMatch(container.textContent, /No open positions or working limits/)

  account.netting = false
  limits = []
  activePositions = [{ ...position, sl: 45903.86, tp: 0 }]
  Object.assign(btcQuote, { bid: 46000, ask: 46000.5 })
  await renderTradeEntry('BTCUSD', 17)
  await click(headerStrategy())
  const milestonesTable = () => panel().querySelector('table[aria-label="SL+ Milestones"]')
  const milestoneField = (index, name) => panel().querySelector(`[aria-label="Milestone ${index} ${name}"]`)
  const addMilestone = () => click(panel().querySelector('[aria-label="Add milestone"]'))
  const strategyGrip = panel().querySelector('.trade-entry-panel-grip')
  strategyGrip.setPointerCapture = () => {}
  const pointerOnGrip = (type, x, y) => React.act(async () => strategyGrip.dispatchEvent(
    new dom.PointerEvent(type, { pointerId: 12, button: 0, clientX: x, clientY: y, bubbles: true })))
  await pointerOnGrip('pointerdown', 10, 10)
  await pointerOnGrip('pointermove', 130, 90)
  await pointerOnGrip('pointerup', 130, 90)
  assert.deepEqual([panel().style.left, panel().style.top], ['120px', '80px'])
  assert.equal(milestonesTable(), null)
  await click(control('SL+ Milestones'))
  await addMilestone()
  await edit(milestoneField(1, 'profit trigger'), '20')
  await edit(milestoneField(1, 'stop amount'), '15')
  await click(control('SL+ Milestones'))
  assert.equal(milestonesTable(), null)
  await click(control('SL+ Milestones'))
  assert.equal(milestoneField(1, 'stop amount').value, '15')
  await click(control('Force close one hour before New York rollover'))
  assert.equal(panel().querySelector('[role="tooltip"]').textContent, '3:00 AM Jakarta during New York daylight time, 4:00 AM during standard time.')
  assert.ok(panel().lastElementChild.classList.contains('trade-entry-rollover'))
  await click(panelButton('Save defaults'))
  await click(button('Long · Ask 46000.50'))
  await click(panelButton('Send market order'))
  assert.equal(submits.at(-1).payload.strategy.settings.closeBeforeRollover, true)
  assert.deepEqual(submits.at(-1).payload.strategy.settings.trail.milestones.levels, [{ trigger: 20, lock: 15 }])
  await click(clock())
  assert.equal(milestoneField(1, 'stop amount').value, '15')
  assert.equal(control('Force close one hour before New York rollover').checked, true)
  await click(panelButton('Cancel'))

  const tradeStrategy = () => container.querySelector(`[aria-label="Strategy for BTCUSD #${position.ticket}"]`)
  await click(tradeStrategy())
  assert.equal(control('SL+ Milestones').checked, false, 'Saving header defaults never changes an existing position')
  await click(control('SL+ Milestones'))
  await addMilestone()
  await edit(milestoneField(1, 'profit trigger'), '5')
  await addMilestone()
  await edit(milestoneField(2, 'profit trigger'), '20')
  await edit(milestoneField(2, 'stop amount'), '15')
  const ladder = draft.milestoneLadder
  assert.deepEqual(ladder.bands, [{ start: 45908.86, end: 45911.36 }, { start: 45911.36, end: 45918.86 }])
  await edit(unit('SL'), 'usd')
  await React.act(async () => draft.onPriceChange('slPrice', 45917.86))
  assert.deepEqual(draft.milestoneLadder, ladder, 'Moving the broker stop leaves the profit-trigger bands in place')
  assert.equal(Number(control('Maximum Loss').value), 18)
  await click(panelButton('Save Strategy'))
  assert.equal(submits.at(-1).payload.strategy.independentSl, true)
  assert.deepEqual(submits.at(-1).payload.strategy.settings.trail.milestones.levels, [{ trigger: 5, lock: 0 }, { trigger: 20, lock: 15 }])
  assert.equal(submits.at(-1).payload.sl, 45917.86)
  assert.equal(submits.at(-1).payload.strategy.settings.closeBeforeRollover, false)
  await click(tradeStrategy())
  assert.equal(milestoneField(1, 'profit trigger').value, '5')
  await click(panelButton('Cancel'))
  console.log('Trade Entry: account defaults, market and limit requests, row editing, MT5 refresh conflicts, and close/cancel passed.')
} finally {
  await React.act(async () => root.unmount())
  await server.close()
  await dom.close()
  for (const [key, descriptor] of prior) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }
}
