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
  side: 'buy', volume: 0.01, entry: 45908.86, current: 45695.44, sl: 45353.31, tp: 46464.41, digits: 2, profit: -2.13,
  comment: 'MT5 position', price_step: 0.01 }
const quote = { bid: 1.10001, ask: 1.10011, digits: 5, price_step: 0.00001, fresh: true, buy: true, sell: true,
  volume_min: 0.01, volume_step: 0.01, volume_max: 2, limit_time: 'gtc', stop_distance: 0.0001, tick_profit: 1, tick_loss: 1 }
const submits = []
let lost = false
let checked = null
let limits = []
const response = body => ({ ok: true, json: async () => structuredClone(body) })
globalThis.fetch = async (url, options) => {
  assert.equal(options.headers['X-Fyodor-Trade'], '1')
  if (options.method === 'POST') {
    const payload = JSON.parse(options.body)
    submits.push({ url, payload })
    if (lost) throw new Error('Connection lost')
    if (url.endsWith('/stops')) return response({ status: 'done', message: 'Position levels updated.' })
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
  const symbol = new URL(url, 'http://localhost').searchParams.get('symbol')
  return response({ ...account, symbol, quote, positions: [position], limits })
}

try {
  const { Mt5TradeDock } = await server.ssrLoadModule('./src/entry-trade/dock/Mt5TradeDock.tsx')
  let draft = null
  const onChartDraft = value => { draft = value }
  const render = (symbol = 'EURUSD', generation = 1, synthetic = false) =>
    React.act(async () => root.render(React.createElement(Mt5TradeDock, { symbol, generation: generation ?? undefined, synthetic, onChartDraft })))
  await render()
  assert.ok(container.textContent.includes(position.ticket))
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
  assert.deepEqual({ ...submits[0].payload, request_id: undefined }, {
    request_id: undefined, symbol: 'EURUSD', login, server: account.server, side: 'buy', volume: 0.02, sl: 1.099, tp: 0, comment: 'order comment',
  })
  assert.ok(container.textContent.includes('Deal #98'))

  await click(button('Edit stops'))
  await change('mt5-position-tp', '')
  await click(button('Update stops'))
  assert.equal(submits[1].url, '/api/v1/trading/stops')
  assert.equal(submits[1].payload.ticket, position.ticket)
  assert.equal(submits[1].payload.identifier, position.identifier)
  assert.equal(submits[1].payload.sl, position.sl)
  assert.equal(submits[1].payload.tp, 0)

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
  assert.ok(draft.plan.entryPrice < quote.ask)
  await React.act(async () => draft.onPriceChange('entryPrice', 1.099004))
  assert.equal(Number(container.querySelector('#mt5-limit-entry').value), 1.099)
  await click(container.querySelector('[aria-label="Add S/L on chart"]'))
  assert.ok(draft.plan.slPrice < draft.plan.entryPrice)
  await change('mt5-volume', '0.1')
  await change('mt5-ticket-units', 'pips')
  await change('mt5-ticket-sl', '10')
  await change('mt5-ticket-tp', '20')
  assert.equal(draft.plan.slPrice, 1.098)
  assert.equal(draft.plan.tpPrice, 1.101)
  await change('mt5-ticket-units', 'cash')
  assert.equal(Number(container.querySelector('#mt5-ticket-sl').value), 10)
  await change('mt5-ticket-tp', '15')
  assert.equal(draft.plan.tpPrice, 1.1005)
  await React.act(async () => draft.onPriceChange('entryPrice', 1.0985))
  assert.equal(draft.plan.tpPrice, 1.1, 'Relative stop moves with the entry')
  await click(button('Place Buy Limit'))
  assert.equal(submits.length, 3)
  assert.equal(draft.draggable, false)
  await click(button('Send limit order'))
  assert.equal(submits[3].payload.limit_price, 1.0985)
  assert.equal(submits[3].payload.sl, 1.0975)
  assert.equal(submits[3].payload.tp, 1.1)
  assert.ok(container.textContent.includes('Working'))
  await change('mt5-order-mode', 'sell-limit')
  assert.ok(draft.plan.entryPrice > quote.bid)
  assert.ok(draft.plan.slPrice > draft.plan.entryPrice)
  await change('mt5-order-mode', 'market')
  assert.equal(draft, null)

  await render('USD', 1, true)
  assert.equal(button('LONG · ASK —').disabled, true)
  await render('EURUSD', null)
  assert.equal(button('LONG · ASK —').disabled, true)
  console.log('MT5 dock: market and limit orders, stop units, chart draft, receipt recovery and unavailable symbols passed.')
} finally {
  await React.act(async () => root.unmount())
  await server.close()
  await dom.close()
  for (const [key, descriptor] of prior) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }
}
