import assert from 'node:assert/strict'
import React from 'react'
import { Window } from 'happy-dom'
import { createServer } from 'vite'

const dom = new Window({ url: 'http://localhost:5173' })
Object.assign(globalThis, { window: dom, document: dom.document, IS_REACT_ACT_ENVIRONMENT: true })
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: dom.navigator })
const { createRoot } = await import('react-dom/client')
const server = await createServer({ server: { middlewareMode: true, hmr: false } })
try {
  const { runMarketStructureBacktest, defaultBacktestSettings } = await server.ssrLoadModule('/src/backtest/market-structure-backtest.ts')
  const { backtestProfitUsd } = await server.ssrLoadModule('/src/backtest/backtest-run.ts')
  const { BacktestChartLayer } = await server.ssrLoadModule('/src/backtest/BacktestChartLayer.tsx')
  const { matchingCandleFrames, visibleBacktestResult } = await server.ssrLoadModule('/src/backtest/backtest-replay-candles.ts')
  const { createAtrCalculator } = await server.ssrLoadModule('/src/market-data/indicators/atr/atr-calculation.ts')
  const settings = { ...defaultBacktestSettings, swingStrength: 1, atrBufferPercent: 0 }
  const rows = [
    ...Array.from({ length: 14 }, () => [100, 105, 95, 100]),
    [100, 105, 90, 100], [100, 104, 92, 100],
    [95, 104, 88, 89], [89, 104, 87, 88], [88, 104, 86, 87],
    [86, 104, 84, 89],
  ]
  const candles = source => source.map(([open, high, low, close], index) => ({ open, high, low, close, time: index + 1 }))
  const run = (source, start = 19) => runMarketStructureBacktest(candles(source), start, settings)

  assert.deepEqual(run(rows.slice(0, -1)), { trades: [], pendingEntry: 19, pendingExit: undefined },
    'An already closed final candle emits a signal but cannot fill it')
  assert.equal(run(rows, 20).trades.length, 0, 'A pre-start entry signal cannot create a position')
  const [entry] = run(rows).trades
  assert.equal(entry.side, 'short')
  assert.deepEqual(entry.entry, { signalTime: 19, time: 20, price: 86 })
  const entryAtr = createAtrCalculator().sync(candles(rows), 14, 'test').atr[18].value
  assert.equal(entry.stop, 86 + 2 * entryAtr, 'ATR is frozen from the closing signal candle')
  const [customStop] = runMarketStructureBacktest(candles(rows), 19, { ...settings, stopAtrPeriod: 5, stopAtrMultiplier: 3 }).trades
  const shorterAtr = createAtrCalculator().sync(candles(rows), 5, 'test').atr[18].value
  assert.equal(customStop.stop, 86 + 3 * shorterAtr)

  const failures = [...rows, [89, 104, 80, 87], [87, 104, 82, 88],
    [88, 104, 78, 79], [79, 104, 76, 81], [81, 104, 75, 79],
    [79, 104, 74, 81], [81, 104, 73, 79], [79, 104, 72, 81]]
  assert.deepEqual(run(failures).pendingExit, { reason: 'three-failures', signalTime: 28 })
  const [failed] = run([...failures, [82, 104, 80, 89]]).trades
  assert.deepEqual([failed.exit.reason, failed.exit.signalTime, failed.exit.time, failed.exit.price],
    ['three-failures', 28, 29, 82])
  const [mirrored] = run([...failures, [82, 104, 80, 89]]
    .map(([open, high, low, close]) => [200 - open, 200 - low, 200 - high, 200 - close])).trades
  assert.equal(mirrored.side, 'long')
  assert.deepEqual([mirrored.exit.reason, mirrored.exit.signalTime, mirrored.exit.time, mirrored.exit.price],
    ['three-failures', 28, 29, 118])
  const cash = { lots: 0.2, usd: { step: 0.5, profit: 10, loss: 20 } }
  assert.equal(backtestProfitUsd(cash, entry, 84), 8, 'An open short uses the replay or final mark price')
  assert.equal(backtestProfitUsd(cash, entry, 88), -16, 'Losses use the saved loss tick value')
  assert.equal(backtestProfitUsd(cash, failed, 300), 16, 'A realized trade always uses the exit fill')
  assert.equal(backtestProfitUsd({}, failed, 84), undefined, 'Runs without saved USD values stay unpriced')

  const [opposite] = run([...rows, [100, 107, 99, 106], [106, 108, 101, 107], [107, 109, 102, 108],
    [109, 110, 105, 107]]).trades
  assert.deepEqual([opposite.exit.reason, opposite.exit.signalTime, opposite.exit.time, opposite.exit.price],
    ['opposite-break', 23, 24, 109])
  const [intrabar] = run([...rows.slice(0, -1), [86, entry.stop + 1, 84, 88]]).trades
  assert.deepEqual([intrabar.exit.reason, intrabar.exit.time, intrabar.exit.price, intrabar.exit.profitR],
    ['atr-stop', 20, entry.stop, -1])
  const gapOpen = entry.stop + 2
  const [gap] = run([...rows, [gapOpen, gapOpen + 1, 100, 104]]).trades
  assert.equal(gap.exit.price, gapOpen, 'A stop gapped through at the open fills at that open')
  assert.equal(visibleBacktestResult({ trades: [intrabar] }, 19).trades.length, 0)
  const partial = { time: 20, open: 86, high: entry.stop - 1, low: 85, close: 88 }
  assert.equal(visibleBacktestResult({ trades: [intrabar] }, 19, partial).trades[0].exit, undefined,
    'An intrabar stop stays hidden until a replay frame reaches it')
  assert.equal(visibleBacktestResult({ trades: [intrabar] }, 19, { ...partial, high: entry.stop }).trades[0].exit, intrabar.exit)
  const recorded = candles(rows).at(-1)
  const matching = { open: recorded.open, frames: [[10, recorded.high, recorded.low, recorded.close, 20]] }
  assert.equal(matchingCandleFrames(recorded, matching, 5), matching.frames)
  assert.deepEqual(matchingCandleFrames(recorded, { ...matching, open: recorded.open + 1 }, 5), [],
    'A tick sample with a different opening price cannot reconstruct a candle')

  const container = dom.document.createElement('div')
  dom.document.body.append(container)
  const root = createRoot(container)
  const chartApi = { paneSize: () => ({ width: 400, height: 300 }),
    timeScale: () => ({ timeToCoordinate: time => time * 5, logicalToCoordinate: index => index * 5 }) }
  const seriesApi = { attachPrimitive() {}, detachPrimitive() {}, priceToCoordinate: price => 300 - price * 2 }
  try {
    await React.act(async () => root.render(React.createElement(BacktestChartLayer, { chartApi, seriesApi, trades: [failed], through: 30, precision: 2 })))
    const dot = container.querySelector('[role="button"]')
    assert.equal(dot.getAttribute('cx'), '100', 'The dot is centered on the actual entry candle')
    assert.equal(dot.getAttribute('cy'), '128', 'The dot is centered on the actual fill price')
    assert.equal(container.querySelector('.backtest-stop'), null)
    await React.act(async () => { dot.dispatchEvent(new dom.MouseEvent('click', { bubbles: true })) })
    const line = container.querySelector('.backtest-stop')
    assert.equal(dot.getAttribute('aria-pressed'), 'true')
    assert.equal(line.getAttribute('x1'), '100')
    assert.equal(line.getAttribute('x2'), '145', 'The stop segment ends at the exit candle')
    await React.act(async () => { dot.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    assert.equal(dot.getAttribute('aria-pressed'), 'false')
    assert.equal(container.querySelector('.backtest-stop'), null)
  } finally { await React.act(async () => root.unmount()) }
  console.log('✓ MS Backtest: strategy fills, customizable stops, USD P/L, replay visibility, and chart entry toggles')
} finally {
  await server.close()
  await dom.close()
}
