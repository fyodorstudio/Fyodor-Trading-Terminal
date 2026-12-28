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
let loseNextLimitReply = false
let lostLimitRequest
let loseNextStrategyReply = false
let lostStrategyRequest
let limits = []
let activePositions = [position]
let strategyExit
let brokerCurrency = 'CNT'
let brokerTickFactor = 100
let accountMetrics = { balance: 431.78, equity: 439.45, margin: 42.79, margin_free: 396.66, margin_level: 1026.99 }
let historyReads = 0
let closed = []
const response = body => ({ ok: true, json: async () => structuredClone(body) })
globalThis.fetch = async (url, options) => {
  assert.equal(options.headers['X-Fyodor-Trade'], '1')
  if (options.method === 'POST') {
    const payload = JSON.parse(options.body)
    submits.push({ url, payload })
    if (url.endsWith('/close')) {
      closed = activePositions.filter(row => row.identifier === payload.identifier).map(row => ({ ...row, exit_deal: '987',
        close_time: row.time + 60, exit: row.current, exit_reason: 'Manual · Fyodor' }))
      activePositions = activePositions.filter(row => row.identifier !== payload.identifier)
      return response({ status: 'done', message: 'Position closed.', deal: '987' })
    }
    if (url.endsWith('/strategy')) {
      activePositions = activePositions.map(row => row.identifier === payload.identifier ? { ...row, sl: payload.sl, tp: payload.tp, strategy: payload.strategy,
        strategy_revision: payload.strategy_revision + 1 } : row)
      if (loseNextStrategyReply) {
        loseNextStrategyReply = false
        lostStrategyRequest = payload.request_id
        throw new Error('Connection lost after saving the strategy')
      }
      const levelsChanged = payload.sl !== payload.previous_sl || payload.tp !== payload.previous_tp
      return response({ status: 'done', message: levelsChanged ? 'Position strategy and levels saved.' : 'Position strategy saved.' })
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
    if (url.split('/').at(-1) === lostLimitRequest) return response({ status: 'done', message: 'Working limit order verified in MT5.', order: '789' })
    if (url.split('/').at(-1) === lostStrategyRequest) return response({ status: 'done', message: 'Position strategy saved.' })
    return response({ status: 'partial', message: 'Partial fill verified in MT5.', volume: 0.01, price: quote.bid })
  }
  if (url.startsWith('/api/v1/trading/history?')) {
    historyReads++
    return response({ ...account, rows: closed, next_before: null })
  }
  const symbol = new URL(url, 'http://localhost').searchParams.get('symbol')
  const selectedQuote = symbol === position.symbol ? btcQuote : symbol === 'USDHKDc' ? { ...quote, buy: false, sell: false } : quote
  return response({ ...account, currency: brokerCurrency, account_metrics: accountMetrics, currency_digits: 2, symbol, quote: { ...selectedQuote,
    tick_profit: selectedQuote.tick_profit * brokerTickFactor, tick_loss: selectedQuote.tick_loss * brokerTickFactor },
  positions: activePositions, limits, strategy_exit: strategyExit })
}

try {
  let draft = null
  let entryRow = null
  let chartTrades = null
  const onChartDraft = value => { draft = value }
  const onSelectSymbol = () => {}
  const onChartRowsChange = value => { chartTrades = value }
  const onShowEntry = value => { entryRow = value }
  const { TradeEntryDock } = await server.ssrLoadModule('./src/entry-trade/trade-entry/TradeEntryDock.tsx')
  const { formatProtectionAmount } = await server.ssrLoadModule('./src/entry-trade/trade-entry/trade-entry-model.ts')
  const { stopCashLabel } = await server.ssrLoadModule('./src/entry-trade/dock/trade-stop-units.ts')
  const { draftRules, fixedStrategy, milestoneLadder, moveMilestone } = await server.ssrLoadModule('./src/entry-trade/trade-entry/trade-entry-rules.ts')
  for (const [side, entry, price] of [['buy', 1.1, 1.2], ['sell', 1.2, 1.1]]) {
    const basis = { symbol: 'EURUSD', side, entry, volume: .03,
      format: { price_step: .00001, digits: 5, tick_profit: .123456789123, tick_loss: .123456789123 } }
    const cashRules = draftRules({ enabled: true, unit: 'usd', levels: [{ trigger: 25, lock: 0 }], closeBeforeRollover: false, maExit: fixedStrategy.maExit })
    const { id } = cashRules.levels[0]
    const moved = moveMilestone(cashRules, id, 'trigger', price, basis, 'USD')
    assert.equal(moved.levels[0].trigger, '37.0370367369')
    const projected = milestoneLadder(moved, basis, 'USD', 1, id).guides.levels[0].price
    assert.ok(Math.abs(projected - price) <= 2 * Number.EPSILON * Math.max(entry, price), 'The converted cash amount keeps the chosen tick')
  }
  assert.deepEqual([-1.593408969, 4.057358826].map(value => formatProtectionAmount(value, 'usd')), ['-1.59', '4.06'])
  assert.equal(formatProtectionAmount(405.7358826, 'cnt'), '406')
  assert.notEqual(Number(formatProtectionAmount(0.0001, 'usd')), 0, 'A small nonzero estimate stays distinct from breakeven')
  const renderTradeEntry = (symbol, generation) => React.act(async () => root.render(React.createElement(TradeEntryDock, {
    key: generation, symbol, generation, timeframe: 'M1', onChartDraft, onSelectSymbol, onChartRowsChange, onShowEntry, synthetic: false,
  })))
  const panel = () => document.querySelector('.trade-entry-panel')
  const panelButton = label => [...panel().querySelectorAll('button')].find(node => node.textContent === label)
  const toggle = (field, action) => click(panel().querySelector(`[aria-label="Turn ${field} ${action}"]`))
  const control = label => [...panel().querySelectorAll('label')].find(node => node.textContent.trimStart().startsWith(label)).querySelector('input')
  const unit = field => panel().querySelector(`[aria-label="${field} units"]`)
  const edit = (element, value) => React.act(async () => {
    const props = element[Object.getOwnPropertyNames(element).find(key => key.startsWith('__reactProps$'))]
    if (props) props.onChange({ target: { value, validity: element.validity }, currentTarget: { value, valueAsNumber: Number(value) } })
    else {
      element.value = value
      element.dispatchEvent(new dom.Event('change', { bubbles: true }))
    }
  })
  const headerStrategy = () => container.querySelector('[aria-label="Strategy for new orders"]')
  const headerSettings = () => container.querySelector('[aria-label="Trade Entry settings"]')
  const headerAccount = () => container.querySelector('.trade-entry-account')
  const headerConfirmation = () => container.querySelector('.trade-entry-confirmation')
  const closePanel = () => click(panel().querySelector('[aria-label="Close editor"]'))
  const openTable = () => container.querySelector('[aria-label="Open trades"]')
  const headings = table => [...table.querySelectorAll('thead th')].map(cell => cell.textContent)
  const tradeCell = (table, symbol, heading) => {
    const row = [...table.querySelectorAll('tbody tr')].find(tr => tr.firstElementChild?.textContent === symbol)
    return row?.children[headings(table).indexOf(heading)]?.textContent
  }
  const ratioShort = { ...position, ticket: '100', identifier: '100', symbol: 'USDCADc', side: 'sell',
    entry: 1.44196, sl: 1.44266, tp: 1.44021, price_step: 0.00001, digits: 5, volume: .3,
    tick_loss: 15 / (70 * .3), tick_profit: 36 / (175 * .3), profit: -1 }
  activePositions = [position, ratioShort, { ...position, ticket: '101', identifier: '101', symbol: 'BE', sl: position.entry, profit: 0 },
    { ...position, ticket: '102', identifier: '102', symbol: 'NOQUOTE', tick_loss: 0 }]
  limits = [{ ...ratioShort, ticket: '103', symbol: 'LIMIT' }]
  await renderTradeEntry('USDHKDc', 8)
  const blockedEntryText = 'New trades are disabled for USDHKDc on this MT5 account.'
  assert.equal(container.querySelector('small[role="status"]').textContent, blockedEntryText)
  assert.equal(button('Long · Ask 1.10011').disabled, true)
  assert.equal(button('Short · Bid 1.10001').disabled, true)
  assert.equal(container.querySelector('[aria-label="Limit order"]').disabled, true)
  assert.equal(button('Long · Ask 1.10011').title, blockedEntryText)
  await renderTradeEntry('EURUSD', 8)
  assert.equal(container.querySelector('small[role="status"]'), null)
  assert.equal(button('Long · Ask 1.10011').disabled, false)
  assert.equal(button('Short · Bid 1.10001').disabled, false)
  const slColumn = headings(openTable()).indexOf('S/L')
  assert.deepEqual(headings(openTable()).slice(slColumn, slColumn + 3), ['S/L', 'R:R', 'T/P'])
  assert.equal(tradeCell(openTable(), 'BTCUSD', 'R:R'), '1:2.00', 'R:R uses asymmetric MT5 cash tick values')
  assert.equal(tradeCell(openTable(), 'USDCADc', 'R:R'), '1:2.40')
  assert.equal(tradeCell(openTable(), 'BE', 'R:R'), '—')
  assert.equal(tradeCell(openTable(), 'NOQUOTE', 'R:R'), '—')
  assert.equal(tradeCell(openTable(), 'LIMIT', 'R:R'), '1:2.40')
  assert.equal(tradeCell(openTable(), 'LIMIT', 'P/L CNT'), '—')
  assert.equal(tradeCell(openTable(), 'BTCUSD', 'P/L CNT'), '5.82')
  assert.equal(tradeCell(openTable(), 'USDCADc', 'P/L CNT'), '-1.00')
  assert.equal(tradeCell(openTable(), 'BE', 'P/L CNT'), '0.00')
  assert.deepEqual([...headerAccount().children].map(cell => cell.textContent), [
    'Balance 431.78', 'Equity 439.45', 'Margin 42.79', 'Free margin 396.66', 'Margin level 1026.99%', 'Broker-Demo · #12345 · CNT',
  ])
  await click(headerSettings())
  assert.equal(control('One-click market orders').checked, false)
  await click(control('Balance'))
  await click(control('Margin level'))
  assert.doesNotMatch(headerAccount().textContent, /Balance|Margin level/)
  assert.match(headerAccount().textContent, /Free margin 396\.66/)
  await closePanel()
  activePositions = [position]
  limits = []
  await renderTradeEntry('EURUSD', 9)
  assert.doesNotMatch(headerAccount().textContent, /Balance|Margin level/, 'Header preferences persist after reopening the dock')
  await click(headerSettings())
  await click(control('Balance'))
  await click(control('Margin level'))
  await closePanel()
  const clock = () => container.querySelector('[aria-label="Limit order"]')
  const tradeColumns = () => document.querySelector('[aria-label="Trade columns"]')
  await click(button('Lots'))
  assert.match(tradeColumns().textContent, /Trade columns.*Opened from.*Comment.*Strategy/)
  await click(tradeColumns().querySelector('[data-column="riskReward"] input'))
  assert.equal(headings(openTable()).includes('R:R'), false)
  await click(tradeColumns().querySelector('[data-column="riskReward"] input'))
  assert.equal(headings(openTable()).includes('R:R'), true)
  await click(tradeColumns().querySelector('[data-column="strategy"] input'))
  assert.equal(container.querySelector('[aria-label="Strategy for BTCUSD #9007199254741002"]').closest('td').querySelector('button:last-child').textContent, 'Close position')
  const closeControl = button('Close position')
  assert.equal(closeControl.previousElementSibling.textContent, 'Show entry')
  await click(closeControl.previousElementSibling)
  assert.equal(entryRow.kind, 'position')
  assert.equal(entryRow.trade.ticket, position.ticket)
  await click(tradeColumns().querySelector('[data-column="strategy"] input'))
  await click(button('Lots'))
  assert.equal(historyReads, 0, 'Closed history loads only when selected')
  assert.ok(button('Long · Ask 1.10011').classList.contains('trade-entry-long'))
  assert.ok(button('Short · Bid 1.10001').classList.contains('trade-entry-short'))
  await click(clock())
  assert.deepEqual([draft.slPrice, draft.tpPrice], [0, 0])
  assert.equal(draft.entryLineWidth, 3)
  assert.equal(draft.protectionLineWidth, 3)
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
  const cancelLimit = button('Cancel limit')
  assert.equal(cancelLimit.previousElementSibling.textContent, 'Show entry')
  await click(cancelLimit.previousElementSibling)
  assert.equal(entryRow.kind, 'limit')
  assert.equal(entryRow.trade.ticket, '789')
  assert.deepEqual(chartTrades.rows.find(row => row.kind === 'limit'), entryRow)
  await click(cancelLimit)
  await click(panelButton('Confirm cancellation'))
  assert.equal(chartTrades.rows.some(row => row.kind === 'limit'), false, 'A canceled order leaves the chart snapshot')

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
  assert.equal(Number(control('Lots').value), .01)
  await edit(control('Maximum Loss'), '-5')
  const plannedPrices = [draft.entryPrice, draft.slPrice, draft.tpPrice]
  const cashFor = field => stopCashLabel(draft[field], draft.side, draft.priceStep, draft.cash)
  assert.equal(cashFor('slPrice'), '−$5.00 (−CNT 500.00)')
  await edit(control('Lots'), '0.015')
  assert.equal(panelButton('Place Buy Limit').disabled, true)
  assert.equal(draft.cash, undefined, 'Invalid lots clear the cash estimate without resetting the chart')
  assert.deepEqual([draft.entryPrice, draft.slPrice, draft.tpPrice], plannedPrices)
  await edit(control('Lots'), '0.10')
  assert.equal(control('Maximum Loss').value, '-50.00')
  assert.equal(control('Maximum Profit').value, '20', 'The pip target is tied to the price distance')
  assert.equal(cashFor('slPrice'), '−$50.00 (−CNT 5,000.00)')
  assert.equal(cashFor('tpPrice'), '+$20.00 (+CNT 2,000.00)')
  assert.deepEqual([draft.entryPrice, draft.slPrice, draft.tpPrice], plannedPrices)
  await click(panelButton('Place Buy Limit'))
  const { volume, limit_price: entryPrice, sl, tp } = submits.at(-1).payload
  assert.equal(volume, .1)
  assert.deepEqual([entryPrice, sl, tp], plannedPrices)
  await click(button('Cancel limit'))
  await click(panelButton('Confirm cancellation'))

  await click(clock())
  assert.equal(Number(control('Lots').value), .01, 'Limit draft lots are seeded from the entry toolbar')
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
  accountMetrics = { ...accountMetrics, equity: 444.1 }
  await click(panelButton('Save Strategy'))
  assert.equal(submits.at(-1).url, '/api/v1/trading/strategy')
  assert.deepEqual([submits.at(-1).payload.previous_sl, submits.at(-1).payload.sl, submits.at(-1).payload.strategy_revision], [45725, 45800, 1])
  assert.equal(submits.at(-1).payload.strategy.settings.closeBeforeRollover, false, 'A basic position edit creates no automatic exit rules')
  assert.equal(headerStrategy().nextElementSibling, headerConfirmation())
  assert.equal(headerConfirmation().textContent, 'Position strategy and levels saved.')
  assert.equal([...container.querySelectorAll('[role="status"]')].filter(node => node.textContent === headerConfirmation().textContent).length, 1)
  assert.match(headerAccount().textContent, /Equity 444\.10/, 'Account totals refresh with the trading snapshot')
  await click(headerSettings())
  await click(control('Trade confirmations'))
  assert.equal(headerConfirmation(), null)
  await closePanel()
  await click(button('Close position'))
  await click(panelButton('Confirm close'))
  assert.equal(submits.at(-1).url, '/api/v1/trading/close')
  await click(button('Closed Trade'))
  const closedTable = () => container.querySelector('[aria-label="Closed trades"]')
  const closedArrow = () => closedTable().querySelector('input[aria-label^="Show arrow"]')
  const chartClosedRow = () => chartTrades.rows.find(row => row.kind === 'closed')
  assert.match(closedTable().textContent, /BTCUSD.*Manual · Fyodor/)
  assert.equal(tradeCell(closedTable(), 'BTCUSD', 'P/L USD'), '5.82')
  assert.equal(closedArrow().checked, false)
  assert.equal(chartClosedRow(), undefined)
  await click(closedArrow())
  assert.equal(closedArrow().checked, true)
  assert.equal(chartClosedRow().trade.exit_deal, '987')
  await click(closedArrow())
  assert.equal(chartClosedRow(), undefined)
  await click(button('Show entry'))
  assert.equal(closedArrow().checked, true)
  assert.equal(entryRow.kind, 'closed')
  assert.deepEqual(chartClosedRow(), entryRow)
  await click(button('Open Trade'))
  assert.equal(container.querySelector('input[aria-label^="Show arrow"]'), null)
  assert.equal(chartClosedRow(), undefined)
  await click(button('Closed Trade'))
  assert.equal(closedArrow().checked, true, 'The dock remembers checked arrows when returning to Closed Trade')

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
  assert.equal(panel().lastElementChild.tagName, 'FOOTER')
  const touchCheckbox = () => control('Force close when price reach MA')
  const touchField = (index, field) => panel().querySelector(`[aria-label="MA touch ${index} ${field}"]`)
  const addTouch = () => click(panel().querySelector('[aria-label="Add MA touch"]'))
  assert.equal(touchCheckbox().closest('fieldset').nextElementSibling.className, 'trade-entry-rollover')
  await click(touchCheckbox())
  assert.equal(panelButton('Save defaults').disabled, true, 'Enabling a price-touch rule requires at least one MA')
  await addTouch()
  await edit(touchField(1, 'period'), '800')
  await edit(touchField(1, 'timeframe'), 'M5')
  await addTouch()
  await edit(touchField(2, 'type'), 'simple')
  await edit(touchField(2, 'period'), '50')
  await edit(touchField(2, 'timeframe'), 'H1')
  const touchSettings = { enabled: true, levels: [{ mode: 'exponential', length: 800, timeframe: 'M5' },
    { mode: 'simple', length: 50, timeframe: 'H1' }] }
  await click(control('Exit on MA crossover'))
  await click(control('Fixed timeframe'))
  await edit(panel().querySelector('.trade-entry-ma-exit label:nth-child(3) select'), 'M15')
  await edit(control('First average period'), '20')
  await click(panelButton('Save defaults'))
  await click(button('Long · Ask 46000.50'))
  await click(panelButton('Send market order'))
  assert.equal(submits.at(-1).payload.strategy.settings.closeBeforeRollover, true)
  assert.equal(submits.at(-1).payload.strategy.settings.maExit.timeframe, 'M15')
  assert.equal(submits.at(-1).payload.strategy.settings.maExit.first.length, 20)
  assert.deepEqual(submits.at(-1).payload.strategy.settings.maTouch, touchSettings)
  assert.deepEqual(submits.at(-1).payload.strategy.settings.trail.milestones.levels, [{ trigger: 20, lock: 15 }])
  await click(clock())
  assert.equal(milestoneField(1, 'stop amount').value, '15')
  assert.equal(control('Force close one hour before New York rollover').checked, true)
  assert.equal(control('Exit on MA crossover').checked, true)
  assert.equal(touchCheckbox().checked, true)
  assert.deepEqual([touchField(1, 'period').value, touchField(1, 'timeframe').value], ['800', 'M5'])
  await click(panelButton('Cancel'))

  const tradeStrategy = () => container.querySelector(`[aria-label="Strategy for BTCUSD #${position.ticket}"]`)
  await click(tradeStrategy())
  assert.equal(control('SL+ Milestones').checked, false, 'Saving header defaults never changes an existing position')
  assert.equal(control('Exit on MA crossover').checked, false)
  assert.equal(touchCheckbox().checked, false)
  await click(touchCheckbox())
  await addTouch()
  await edit(touchField(1, 'period'), '800')
  await edit(touchField(1, 'timeframe'), 'M5')
  await click(control('Exit on MA crossover'))
  await click(control('SL+ Milestones'))
  await addMilestone()
  await edit(milestoneField(1, 'profit trigger'), '5')
  await addMilestone()
  await edit(milestoneField(2, 'profit trigger'), '20')
  await edit(milestoneField(2, 'stop amount'), '15')
  const ladder = draft.milestoneLadder
  assert.deepEqual(ladder.bands.map(({ start, end, label }) => ({ start, end, label })), [
    { start: 45908.86, end: 45911.36, label: '+$5' }, { start: 45911.36, end: 45918.86, label: '+$20' },
  ])
  await edit(unit('SL'), 'usd')
  await React.act(async () => draft.onPriceChange('slPrice', 45917.86))
  assert.deepEqual(draft.milestoneLadder, ladder, 'Moving the broker stop leaves the profit-trigger bands in place')
  assert.equal(Number(control('Maximum Loss').value), 18)

  const milestoneUnits = panel().querySelector('[aria-label="Milestone units"]')
  await edit(milestoneUnits, 'cnt')
  await edit(milestoneField(1, 'stop amount'), '500')
  assert.equal(milestoneField(1, 'stop amount').getAttribute('aria-invalid'), 'true')
  assert.equal(panelButton('Save Strategy').disabled, true)
  assert.deepEqual(draft.milestoneLadder.bands.map(band => band.label), ['+2000 CNT'], 'An invalid row leaves other milestones on the chart')
  await edit(milestoneField(1, 'profit trigger'), '501')
  assert.equal(draft.milestoneLadder.bands[0].label, '+501 CNT')
  await edit(milestoneField(1, 'profit trigger'), '499')
  assert.equal(panelButton('Save Strategy').disabled, true)
  await edit(milestoneField(1, 'stop amount'), '0')
  assert.equal(draft.milestoneLadder.bands[0].label, '+499 CNT')
  assert.equal(panelButton('Save Strategy').disabled, false)
  await edit(milestoneField(1, 'stop amount'), '-100000000')
  assert.equal(panelButton('Save Strategy').disabled, true, 'A stop outside the price range is blocked')
  await edit(milestoneField(1, 'stop amount'), '0')
  await edit(milestoneField(1, 'profit trigger'), '500')
  await edit(milestoneUnits, 'usd')
  await click(panelButton('Save Strategy'))
  assert.equal(submits.at(-1).payload.strategy.independentSl, true)
  assert.deepEqual(submits.at(-1).payload.strategy.settings.trail.milestones.levels, [{ trigger: 5, lock: 0 }, { trigger: 20, lock: 15 }])
  assert.equal(submits.at(-1).payload.sl, 45917.86)
  assert.equal(submits.at(-1).payload.strategy.settings.closeBeforeRollover, false)
  assert.equal(submits.at(-1).payload.strategy.settings.maExit.enabled, true)
  assert.deepEqual(submits.at(-1).payload.strategy.settings.maTouch, { enabled: true, levels: [touchSettings.levels[0]] })
  assert.equal(submits.at(-1).payload.strategy.chartTimeframe, 'M1')
  await click(tradeStrategy())
  assert.equal(milestoneField(1, 'profit trigger').value, '5')
  await edit(milestoneField(1, 'profit trigger'), '6')
  loseNextStrategyReply = true
  await click(panelButton('Save Strategy'))
  assert.ok(panel(), 'The editor stays open while the result is unknown')
  assert.equal(panelButton('Save Strategy').disabled, true)
  assert.ok(button('Check MT5 result'), 'Hiding confirmations leaves verification controls available')
  await click(button('Check MT5 result'))
  assert.equal(panel(), null, 'Verifying the saved edit closes its original editor')
  await click(tradeStrategy())
  assert.equal(milestoneField(1, 'profit trigger').value, '6')
  await click(panelButton('Cancel'))
  strategyExit = { symbol: 'BTCUSD', ticket: position.ticket, frame: 'M15', time: position.time + 30, price: 46025.5, volume: .01 }
  await renderTradeEntry('BTCUSD', 18)
  assert.match(container.textContent, /MA crossover \(M15\) · MT5 fill 46025\.5 @/)
  strategyExit = { ...strategyExit, reason: 'ma_touch', frame: 'M5' }
  await renderTradeEntry('BTCUSD', 19)
  assert.match(container.textContent, /MA price touch \(M5\) · MT5 fill 46025\.5 @/)
  await renderTradeEntry('EURUSD', 19)
  assert.doesNotMatch(container.textContent, /MA price touch \(M5\) · MT5 fill/)
  await renderTradeEntry('BTCUSD', 19)
  assert.match(container.textContent, /MA price touch \(M5\) · MT5 fill 46025\.5 @/)
  await click(headerStrategy())
  await edit(milestoneField(1, 'profit trigger'), '100000000')
  await edit(milestoneField(1, 'stop amount'), '-100000000')
  await click(panelButton('Save defaults'))
  assert.equal(button('Long · Ask 46000.50').disabled, true)
  assert.equal(button('Short · Bid 46000.00').disabled, true)
  assert.match(container.textContent, /Milestone 1 needs a trigger and stop within the symbol’s price range/)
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
