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
  const { backtestProfitUsd, realizedBacktestR, summarizeBacktest } = await server.ssrLoadModule('/src/backtest/backtest-run.ts')
  const { BacktestChartLayer } = await server.ssrLoadModule('/src/backtest/BacktestChartLayer.tsx')
  const { visibleBacktestResult } = await server.ssrLoadModule('/src/backtest/backtest-replay-candles.ts')
  const { matchingCandleFrames } = await server.ssrLoadModule('/src/market-data/candlestick-chart/replay-candle-frames.ts')
  const { createAtrCalculator } = await server.ssrLoadModule('/src/market-data/indicators/atr/atr-calculation.ts')
  const { completedCandle, paperActiveStop, paperLadderEdit, projectManualTick, projectManualTrade } =
    await server.ssrLoadModule('/src/market-data/candlestick-chart/manual-replay-trades.ts')
  const { alignPaperMaCrosses, defaultPaperStrategy, paperMaCrosses, paperStrategyUsesCash, resolvePaperStrategy } =
    await server.ssrLoadModule('/src/market-data/candlestick-chart/paper-strategy.ts')
  const { findPaperLimitFill } = await server.ssrLoadModule('/src/market-data/candlestick-chart/paper-limit-orders.ts')
  const { formatPaperChartMove } = await server.ssrLoadModule('/src/market-data/candlestick-chart/paper-chart-measurements.ts')
  const settings = { ...defaultBacktestSettings, swingStrength: 1, atrBufferPercent: 0, zoneTolerancePercent: 0, confirmationCloses: 3 }
  const rows = [
    ...Array.from({ length: 14 }, () => [100, 105, 95, 100]),
    [100, 105, 90, 100], [100, 104, 92, 100],
    [95, 104, 88, 89], [89, 104, 87, 88], [88, 104, 86, 87],
    [86, 104, 84, 89],
  ]
  const candles = source => source.map(([open, high, low, close], index) => ({ open, high, low, close, time: index + 1 }))
  const manualBars = candles([[95, 120, 80, 100], [101, 112, 95, 110], [110, 125, 102, 121], [107, 108, 104, 105]])
  const manualOrder = { id: 1, side: 'long', entry: { time: 1, price: 100, frame: completedCandle }, stop: 90, lots: 0.1,
    trail: { milestones: [{ trigger: 10, lock: 0 }], repeat: { interval: 10, move: 10, lossMove: 10 } } }
  assert.equal(projectManualTrade(manualOrder, []), undefined)
  const atEntry = projectManualTrade(manualOrder, manualBars.slice(0, 1))
  assert.equal(atEntry.exit, undefined, 'The entry candle’s earlier wick cannot stop a close fill')
  assert.equal(atEntry.stopSteps, undefined)
  const { nextNewYorkRolloverCutoff } = await server.ssrLoadModule('/src/market-data/market-watch/forex-sessions.ts')
  assert.equal(nextNewYorkRolloverCutoff(Date.parse('2026-01-12T20:59:59Z')), Date.parse('2026-01-12T21:00:00Z'))
  assert.equal(nextNewYorkRolloverCutoff(Date.parse('2026-07-10T20:00:00Z')), Date.parse('2026-07-13T20:00:00Z'))
  const cutoffBar = { ...manualBars[1], low: 80, close: 104 }
  const beforeRollover = projectManualTrade(manualOrder, [manualBars[0], cutoffBar], 1, undefined, 2)
  assert.equal(beforeRollover.exit, undefined)
  assert.deepEqual(projectManualTrade(manualOrder, [manualBars[0], cutoffBar], 2, undefined, 2).exit,
    { time: 2, chartTime: 2, price: 101, reason: 'rollover' }, 'The fill at candle open precedes later price touches')
  const rolloverFrames = [[100, 102, 99, 101, 1], [600, 103, 99, 102, 1], [900, 104, 80, 104, 1]]
  const partialAtCutoff = { bar: { ...cutoffBar, low: 99 }, frames: rolloverFrames }
  assert.equal(projectManualTick(manualOrder, { ...partialAtCutoff, frame: 1 }, beforeRollover, undefined, 2.5).exit, undefined)
  const rolloverFill = projectManualTick(manualOrder, { ...partialAtCutoff, frame: 2 }, beforeRollover, undefined, 2.5).exit
  assert.deepEqual(rolloverFill, { time: 2.6, chartTime: 2, price: 102, reason: 'rollover' })
  assert.deepEqual(projectManualTrade({ ...manualOrder, observedExit: { ...rolloverFill, frame: 2, at: 2.6 } },
    [manualBars[0], cutoffBar], 2, undefined, 2.5).exit, rolloverFill, 'The recorded tick fill survives candle completion')
  const beforeGap = projectManualTrade(manualOrder, manualBars.slice(0, 3))
  assert.deepEqual(beforeGap.stopSteps, [{ time: 2, price: 100, rule: { kind: 'milestone', index: 0 } },
    { time: 3, price: 110, rule: { kind: 'repeat', count: 1 } }])
  assert.equal(beforeGap.exit, undefined)
  assert.deepEqual(projectManualTrade(manualOrder, manualBars).exit, { time: 4, price: 107, reason: 'trailing-stop' },
    'A stop through a gap fills at the next available open')
  const shortOrder = { ...manualOrder, side: 'short', stop: 110 }
  const shortBars = manualBars.map(({ time, open, high, low, close }) => ({ time, open: 200 - open, high: 200 - low,
    low: 200 - high, close: 200 - close }))
  assert.deepEqual(projectManualTrade(shortOrder, shortBars).exit, { time: 4, price: 93, reason: 'trailing-stop' })
  const firstMilestone = projectManualTrade(manualOrder, manualBars.slice(0, 2))
  const raiseLock = paperLadderEdit(firstMilestone, firstMilestone.stopSteps[0].rule, 105, 110, 2, completedCandle)
  const editOrder = { ...manualOrder, levelEdits: [raiseLock] }
  assert.equal(paperActiveStop(projectManualTrade(editOrder, manualBars.slice(0, 1))), 90, 'Rewinding hides edits')
  assert.deepEqual(projectManualTrade(editOrder, manualBars).exit, { time: 3, price: 105, reason: 'trailing-stop' })
  assert.equal(paperLadderEdit(firstMilestone, firstMilestone.stopSteps[0].rule, 111, 110, 2, completedCandle), undefined)
  const loosenBase = paperLadderEdit(firstMilestone, 'max-stop', 87, 110, 2, completedCandle)
  const adjustedBase = projectManualTrade({ ...manualOrder, levelEdits: [loosenBase] }, manualBars.slice(0, 2))
  assert.equal(adjustedBase.maxStop, 87)
  assert.equal(paperActiveStop(adjustedBase), 87, 'The active stop changes immediately to the dragged price')
  const lockInProfit = paperLadderEdit(firstMilestone, 'max-stop', 102, 110, 2, completedCandle)
  const protectedOrder = { ...manualOrder, levelEdits: [lockInProfit] }
  assert.equal(paperActiveStop(projectManualTrade(protectedOrder, manualBars.slice(0, 2))), 102)
  assert.equal(paperActiveStop(projectManualTrade(protectedOrder, manualBars.slice(0, 1))), 90, 'Rewinding hides the manual lock')
  const raiseRepeat = paperLadderEdit(beforeGap, beforeGap.stopSteps[1].rule, 114, 121, 3, completedCandle)
  assert.equal(raiseRepeat.strategy.trail.repeat.move, 14)
  assert.equal(raiseRepeat.strategy.trail.repeat.interval, 10)
  assert.equal(paperActiveStop(projectManualTrade({ ...manualOrder, levelEdits: [raiseRepeat] }, manualBars.slice(0, 3))), 114)
  const firstShortMilestone = projectManualTrade(shortOrder, shortBars.slice(0, 2))
  const shortProfitLock = paperLadderEdit(firstShortMilestone, 'max-stop', 98, 90, 2, completedCandle)
  assert.equal(paperActiveStop(projectManualTrade({ ...shortOrder, levelEdits: [shortProfitLock] }, shortBars.slice(0, 2))), 98)
  const lowerLock = paperLadderEdit(firstShortMilestone, firstShortMilestone.stopSteps[0].rule, 95, 90, 2, completedCandle)
  assert.deepEqual(projectManualTrade({ ...shortOrder, levelEdits: [lowerLock] }, shortBars).exit,
    { time: 3, price: 95, reason: 'trailing-stop' })
  const tickBar = { ...manualBars[1], high: 104, low: 96, close: 104 }
  const exitedOrder = { ...manualOrder, manualExit: { time: 2, price: 104, frame: 1, bar: tickBar } }
  assert.equal(projectManualTrade(exitedOrder, manualBars.slice(0, 1)).exit, undefined, 'A rewind hides a recorded manual exit')
  assert.deepEqual(projectManualTrade(exitedOrder, manualBars).exit, { time: 2, price: 104, reason: 'manual' },
    'An exit fills at the replay price and supersedes later price moves')
  const liveOrder = { ...manualOrder, manualExit: { time: 2, price: 104, frame: 0, bar: tickBar } }
  assert.equal(projectManualTrade(manualOrder, manualBars, 1).stopSteps, undefined, 'A forming candle cannot advance the trail')
  assert.deepEqual(projectManualTick(manualOrder, { bar: { ...tickBar, low: 89 }, frame: 0 }, atEntry).exit,
    { time: 2, price: 90, reason: 'stop-loss' }, 'Live extrema can trigger the initial stop')
  assert.deepEqual(projectManualTick(liveOrder, { bar: tickBar, frame: 0 }, atEntry).exit,
    { time: 2, price: 104, reason: 'manual' }, 'Closing during a live candle records its current price')
  assert.deepEqual(projectManualTrade(liveOrder, [manualBars[0], { ...tickBar, low: 89 }]).exit,
    { time: 2, price: 104, reason: 'manual' }, 'Later ticks cannot change an already closed position')
  const tickOrder = { ...manualOrder, entry: { ...manualOrder.entry, frame: 1 },
    entryFrames: [[0, 120, 80, 100, 1, 120, 80], [500, 120, 80, 104, 3, 104, 88]] }
  assert.equal(projectManualTick(tickOrder, { bar: manualBars[0], frame: 1 }).exit, undefined)
  assert.deepEqual(projectManualTick(tickOrder, { bar: manualBars[0], frame: 2 }).exit,
    { time: 1, price: 90, reason: 'stop-loss' }, 'Interval extrema catch a post-entry stop within the earlier candle range')
  const editedTickBar = { time: 2, open: 100, high: 116, low: 100, close: 113 }
  const framesAfterEntry = [[100, 116, 100, 106, 1, 116, 100], [200, 116, 100, 108, 2, 110, 106], [300, 116, 100, 113, 3, 113, 108]]
  const targetEdit = { ...paperLadderEdit(atEntry, 'max-target', 112, 106, 2, 1), frames: framesAfterEntry }
  const editedTicks = { ...manualOrder, takeProfit: 125, levelEdits: [targetEdit] }
  assert.equal(projectManualTick(editedTicks, { bar: editedTickBar, frame: 2, frames: framesAfterEntry }, atEntry).exit, undefined,
    'A wick before the edit cannot trigger the newly dragged target')
  assert.deepEqual(projectManualTrade(editedTicks, [manualBars[0], editedTickBar]).exit,
    { time: 2, price: 112, reason: 'take-profit' }, 'Later ticks can fill the new target, even after the candle completes')

  const userStrategy = { ...defaultPaperStrategy, stop: { unit: 'pips', amount: 20 }, target: { unit: 'pips', amount: 100 },
    trail: { ...defaultPaperStrategy.trail, milestones: { enabled: true, levels: [{ trigger: 40, lock: 20 }] } } }
  const userEntry = { time: 1, price: 1.1, frame: completedCandle }
  const paperOrder = { id: 2, side: 'long', entry: userEntry, lots: .1,
    ...resolvePaperStrategy(userStrategy, 'long', userEntry.price, .0001, .1) }
  assert.equal(paperOrder.stop.toFixed(5), '1.09800')
  assert.equal(paperOrder.takeProfit.toFixed(5), '1.11000')
  const profitBars = candles([[1.1, 1.1, 1.1, 1.1], [1.1, 1.104, 1.099, 1.103], [1.103, 1.107, 1.102, 1.104]])
  assert.equal(projectManualTrade(paperOrder, profitBars.slice(0, 2)).stopSteps[0].price.toFixed(5), '1.10200')
  assert.equal(projectManualTrade(paperOrder, profitBars).exit.reason, 'trailing-stop')
  const noTarget = resolvePaperStrategy({ ...userStrategy, target: { ...userStrategy.target, amount: 0 } }, 'long', userEntry.price, .0001, .1)
  assert.equal(noTarget.takeProfit, undefined)
  assert.equal(projectManualTrade({ ...paperOrder, ...noTarget }, profitBars).exit.reason, 'trailing-stop')
  const riskSide = resolvePaperStrategy({ ...userStrategy, trail: {
    ...userStrategy.trail, milestones: { enabled: true, levels: [{ trigger: 40, lock: -10 }] },
  } }, 'long', userEntry.price, .0001, .1)
  assert.equal(projectManualTrade({ ...paperOrder, ...riskSide }, profitBars.slice(0, 2)).stopSteps[0].price.toFixed(5), '1.09900')
  const targetBar = { ...profitBars[2], open: 1.105, high: 1.111, low: 1.104 }
  assert.equal(projectManualTrade(paperOrder, [...profitBars.slice(0, 2), targetBar]).exit.reason, 'take-profit')
  const crossedBoth = { ...targetBar, low: 1.101 }
  assert.equal(projectManualTrade(paperOrder, [...profitBars.slice(0, 2), crossedBoth]).exit.reason, 'trailing-stop',
    'The stop wins when the order of both touches is unknown')
  const observedTarget = projectManualTick(paperOrder, { bar: targetBar, frame: 2 }, projectManualTrade(paperOrder, profitBars.slice(0, 2))).exit
  const recordedOrder = { ...paperOrder, observedExit: { ...observedTarget, frame: 2 } }
  assert.equal(projectManualTrade(recordedOrder, [...profitBars.slice(0, 2), crossedBoth]).exit.reason, 'take-profit',
    'A later stop touch in the same candle cannot override the observed tick target')
  assert.equal(projectManualTrade(recordedOrder, profitBars.slice(0, 2)).exit, undefined)

  const usd = { step: .0001, loss: 10, profit: 12 }
  const mixed = { ...userStrategy, stop: { unit: 'usd', amount: 20 } }
  assert.equal(resolvePaperStrategy(mixed, 'long', 1.1, .0001, .1), undefined, 'Cash needs USD tick values')
  const cashOrder = { ...paperOrder, lots: .1, usd, ...resolvePaperStrategy(mixed, 'long', 1.1, .0001, .1, usd) }
  assert.equal(formatPaperChartMove(cashOrder, cashOrder.stop, 'stop'), '-$20.00')
  assert.equal(formatPaperChartMove(cashOrder, cashOrder.takeProfit, 'target'), '+100 pips')
  const cashTrail = { ...defaultPaperStrategy, stop: { unit: 'usd', amount: 0 }, trail: {
    milestones: { enabled: true, levels: [{ trigger: 20, lock: -10 }] },
    repeat: { enabled: true, interval: 10, move: 6 },
  } }
  const cashTrailRates = { step: 1, profit: 20, loss: 10 }
  assert.equal(paperStrategyUsesCash(cashTrail), true, 'Dollar milestones require USD data even without an initial stop')
  assert.equal(resolvePaperStrategy(cashTrail, 'long', 100, 1, .5), undefined)
  const trailBars = candles([[100, 100, 100, 100], [100, 102, 100, 102], [102, 103, 102, 103],
    [103, 104, 103, 104], [104, 105, 104, 105]])
  const longCashTrail = { ...manualOrder, ...resolvePaperStrategy(cashTrail, 'long', 100, 1, .5, cashTrailRates) }
  const shortCashTrail = { ...shortOrder, ...resolvePaperStrategy(cashTrail, 'short', 100, 1, .5, cashTrailRates) }
  const mirrorTrailBars = trailBars.map(({ time, open, high, low, close }) => ({ time, open: 200 - open, high: 200 - low,
    low: 200 - high, close: 200 - close }))
  assert.deepEqual(projectManualTrade(longCashTrail, trailBars).stopSteps.map(step => step.price.toFixed(2)),
    ['98.00', '99.20', '100.20', '100.80'], 'Each step adds $6 across breakeven, even with different profit and loss tick values')
  assert.deepEqual(projectManualTrade(shortCashTrail, mirrorTrailBars).stopSteps.map(step => step.price.toFixed(2)),
    ['102.00', '100.80', '99.80', '99.20'])

  const blank = resolvePaperStrategy(defaultPaperStrategy, 'long', 100, 1, .5)
  assert.equal(blank.stop, undefined)
  assert.equal(blank.takeProfit, undefined)
  assert.equal(blank.trail, undefined)
  const simpleTrail = { ...defaultPaperStrategy, stop: { unit: 'usd', amount: 3 },
    trail: { milestones: { enabled: true, levels: [{ trigger: 3, lock: -1.5 }] }, repeat: { enabled: true, interval: 2, move: .5 } } }
  const simpleBars = candles([[100, 100, 100, 100], [100, 100.3, 100, 100.3], [100.3, 100.5, 100.3, 100.5]])
  const simpleOrder = { ...manualOrder, ...resolvePaperStrategy(simpleTrail, 'long', 100, 1, .5, cashTrailRates) }
  assert.equal(simpleOrder.stop, 99.4)
  assert.deepEqual(projectManualTrade(simpleOrder, simpleBars).stopSteps.map(step => step.price.toFixed(2)), ['99.70', '99.80'],
    'The first move sets a $1.50 loss and the next step adds $0.50 to the stop')
  const noInitialStop = { ...simpleTrail, stop: { unit: 'usd', amount: 0 }, trail: {
    milestones: { enabled: true, levels: [{ trigger: 3, lock: 0 }] }, repeat: { ...simpleTrail.trail.repeat, move: 0 },
  } }
  const noInitialOrder = { ...manualOrder, ...resolvePaperStrategy(noInitialStop, 'long', 100, 1, .5, cashTrailRates) }
  assert.equal(noInitialOrder.stop, undefined)
  assert.deepEqual(projectManualTrade(noInitialOrder, simpleBars).stopSteps.map(step => step.price), [100],
    'SL+ installs breakeven with no initial stop, and a zero repeat amount keeps it there')
  const zeroTrigger = { ...noInitialStop, trail: { ...noInitialStop.trail, milestones: { enabled: true, levels: [{ trigger: 0, lock: 0 }] } } }
  assert.equal(resolvePaperStrategy(zeroTrigger, 'long', 100, 1, .5).trail, undefined)

  const milestoneTrail = { ...simpleTrail, trail: {
    milestones: { enabled: true, levels: [{ trigger: 15, lock: 8 }, { trigger: 5, lock: 0 }, { trigger: 10, lock: 4.5 }] },
    repeat: { enabled: true, interval: 5, move: 2 },
  } }
  const milestoneBars = candles([[100, 100, 100, 100], [100, 100.5, 100, 100.5], [100.5, 101, 100.5, 101],
    [101, 101.5, 101, 101.5], [101.5, 102, 101.5, 102], [102, 102.5, 102, 102.5]])
  const projectMilestones = (strategy, bars = milestoneBars) => {
    const order = { ...manualOrder, ...resolvePaperStrategy(strategy, 'long', 100, 1, .5, cashTrailRates) }
    return projectManualTrade(order, bars).stopSteps?.map(step => step.price.toFixed(2))
  }
  assert.deepEqual(projectMilestones(milestoneTrail), ['100.00', '100.45', '100.80', '101.00', '101.20'],
    'Dollar milestones follow trigger order, and repeating starts one interval after the highest milestone')
  const centTrail = { ...milestoneTrail, stop: { unit: 'cnt', amount: 300 }, target: { unit: 'cnt', amount: 2500 }, trail: {
    milestones: { enabled: true, levels: [{ trigger: 500, lock: 0 }, { trigger: 1000, lock: 450 }, { trigger: 1500, lock: 800 }] },
    repeat: { enabled: true, interval: 500, move: 200 },
  } }
  const centOrder = { ...manualOrder, lots: .5, usd: cashTrailRates,
    ...resolvePaperStrategy(centTrail, 'long', 100, 1, .5, cashTrailRates) }
  assert.equal(centOrder.stop, simpleOrder.stop)
  assert.equal(centOrder.takeProfit, 102.5)
  assert.deepEqual(projectMilestones(centTrail, milestoneBars.slice(0, -1)), projectMilestones(milestoneTrail, milestoneBars.slice(0, -1)))
  assert.equal(formatPaperChartMove(centOrder, centOrder.stop, 'stop'), '-300 CNT')
  assert.equal(formatPaperChartMove(centOrder, 100.45, 'rung'), '+450 CNT')
  assert.equal(formatPaperChartMove(centOrder, centOrder.takeProfit, 'target'), '+2,500 CNT')
  assert.deepEqual(projectMilestones(milestoneTrail, [milestoneBars[0], { ...milestoneBars[4], open: 100 }]), ['101.00'],
    'A candle can reach multiple milestones and the first repeat step')
  const repeatOff = { ...milestoneTrail, trail: { ...milestoneTrail.trail, repeat: { ...milestoneTrail.trail.repeat, enabled: false } } }
  assert.deepEqual(projectMilestones(repeatOff), ['100.00', '100.45', '100.80'], 'The repeat toggle preserves milestone moves')
  const milestonesOff = { ...milestoneTrail, trail: {
    ...milestoneTrail.trail, milestones: { ...milestoneTrail.trail.milestones, enabled: false },
  } }
  assert.equal(projectMilestones(milestonesOff), undefined, 'Turning off milestones also pauses the repeating trail')
  const repeatWithZeroTrigger = { ...zeroTrigger, trail: { ...zeroTrigger.trail, repeat: milestoneTrail.trail.repeat } }
  assert.equal(resolvePaperStrategy(repeatWithZeroTrigger, 'long', 100, 1, .5).trail, undefined,
    'A zero trigger cannot activate the repeating trail or require USD tick values')
  const looseMilestone = { ...milestoneTrail, trail: { ...milestoneTrail.trail, milestones: {
    enabled: true, levels: [{ trigger: 5, lock: 0 }, { trigger: 10, lock: 4.5 }, { trigger: 15, lock: 2 }],
  } } }
  assert.deepEqual(projectMilestones(looseMilestone), ['100.00', '100.45', '100.65', '100.85'],
    'A looser milestone leaves the stronger stop in place and the repeat builds from it')
  const pipShort = { ...shortOrder, ...resolvePaperStrategy({ ...milestoneTrail, stop: { unit: 'pips', amount: 0 } }, 'short', 100, .1, .5) }
  const fallingMilestoneBars = milestoneBars.map(({ time, open, high, low, close }) => ({ time, open: 200 - open, high: 200 - low,
    low: 200 - high, close: 200 - close }))
  assert.deepEqual(projectManualTrade(pipShort, fallingMilestoneBars).stopSteps.map(step => step.price.toFixed(2)),
    ['100.00', '99.55', '99.20', '99.00', '98.80'], 'Pip milestones tighten a short stop in the opposite price direction')

  const maBars = candles([100, 100, 100, 104, 108, 104, 96, 92, 96, 108].map(close => [close, close, close, close]))
    .map(bar => ({ ...bar, time: bar.time * 60 }))
  const maRule = { first: { mode: 'exponential', length: 2 }, second: { mode: 'simple', length: 3 } }
  const crosses = alignPaperMaCrosses(paperMaCrosses(maBars, maRule), maBars, 'M1', maBars, 'M1', Infinity)
  const maOrder = { ...manualOrder, ...blank, entry: { time: 240, price: 104, frame: completedCandle }, crossover: maRule }
  assert.equal(projectManualTrade(maOrder, maBars, 5, crosses).exit, undefined)
  assert.equal(projectManualTick(maOrder, { bar: maBars[5], frame: 1 }, projectManualTrade(maOrder, maBars, 5, crosses)).exit,
    undefined, 'A forming candle cannot trigger the crossover exit')
  assert.deepEqual(projectManualTrade(maOrder, maBars, maBars.length, crosses).exit,
    { time: 420, chartTime: 360, price: 104, reason: 'ma-crossover' })
  assert.deepEqual(projectManualTrade({ ...maOrder, side: 'short' }, maBars, maBars.length, crosses).exit,
    { time: 600, chartTime: 540, price: 96, reason: 'ma-crossover' })
  const tpBeforeCross = maBars.map(bar => bar.time === 360 ? { ...bar, high: 110 } : bar)
  assert.deepEqual(projectManualTrade({ ...maOrder, takeProfit: 109 }, tpBeforeCross, tpBeforeCross.length, crosses).exit,
    { time: 360, price: 109, reason: 'take-profit' }, 'An earlier price target has priority over a cross at the close')
  const hourly = maBars.slice(0, 6).map((bar, index) => ({ ...bar, time: (index + 1) * 3600 }))
  const higherFrameCross = new Map([[7200, 'down']])
  const higherFrame = [{ ...hourly[1], close: 99 }]
  assert.deepEqual([...alignPaperMaCrosses(higherFrameCross, higherFrame, 'H4', hourly, 'H1', 21599)], [],
    'An H4 cross is hidden until the H4 candle closes')
  assert.deepEqual(alignPaperMaCrosses(higherFrameCross, higherFrame, 'H4', hourly, 'H1', 21600).get(18000),
    [{ time: 21600, price: 99, direction: 'down', range: undefined }])
  const lowerFrameCrosses = new Map([[7200, 'up'], [9000, 'down']])
  const lowerFrame = [{ ...hourly[1], close: 105, high: 106 }, { ...hourly[1], time: 9000, close: 99 }]
  assert.deepEqual([...alignPaperMaCrosses(lowerFrameCrosses, lowerFrame, 'M30', hourly, 'H1', 8999)], [])
  const lowerExits = alignPaperMaCrosses(lowerFrameCrosses, lowerFrame, 'M30', hourly, 'H1', 10800).get(7200)
  assert.deepEqual(lowerExits.map(({ time, direction }) => [time, direction]), [[9000, 'up'], [10800, 'down']])
  const coarse = [{ ...hourly[0], close: 100 }, { ...hourly[1], close: 92, low: 90 }]
  const coarseOrder = { ...maOrder, side: 'short', stop: 110, takeProfit: 95, entry: { time: 3600, price: 100, frame: completedCandle } }
  const beforeClose = alignPaperMaCrosses(lowerFrameCrosses, lowerFrame, 'M30', coarse, 'H1', 9000)
  const expectedMaExit = { time: 9000, chartTime: 7200, price: 105, reason: 'ma-crossover' }
  assert.deepEqual(projectManualTrade(coarseOrder, coarse, 2, beforeClose).exit, expectedMaExit,
    'A price target reached after the M30 exit cannot win based on the full H1 range')
  assert.deepEqual(projectManualTick(coarseOrder, { bar: coarse[1], frame: 4 }, projectManualTrade(coarseOrder, coarse, 1), beforeClose).exit,
    expectedMaExit, 'Tick replay can recognize a confirmed M30 exit before the H1 candle closes')
  const bought = { id: 7, side: 'long', terms: [{ time: 1, price: 99, levels: {} }] }
  const limitBars = candles([[100, 105, 90, 104], [104, 105, 101, 104], [104, 105, 98, 100]])
  assert.equal(findPaperLimitFill(bought, limitBars, 2), undefined, 'The order cannot fill on the placement candle')
  assert.deepEqual(findPaperLimitFill(bought, limitBars, 3).entry, { time: 3, price: 99, frame: completedCandle })
  assert.equal(findPaperLimitFill({ ...bought, cancelledAt: 3 }, limitBars, 3), undefined)
  const amended = { ...bought, terms: [...bought.terms, { time: 2, price: 103, levels: {} }] }
  assert.equal(findPaperLimitFill(amended, limitBars, 2), undefined, 'The amended price cannot fill on its amendment candle')
  const frames = [[0, 104, 104, 104, 1], [100, 104, 99, 99, 1]]
  assert.equal(findPaperLimitFill(bought, limitBars, 2, { bar: limitBars[2], frame: 0, frames }), undefined)
  assert.equal(findPaperLimitFill(bought, limitBars, 2, { bar: limitBars[2], frame: 1, frames }).entry.frame, 1)
  const manualEdit = { ...manualOrder, levelEdits: [{ time: 2, levels: { sl: 103, tp: 0 } }] }
  assert.equal(paperActiveStop(projectManualTrade(manualEdit, manualBars, 1)), 90)
  assert.equal(projectManualTrade(manualEdit, manualBars, 2).exit, undefined, 'Old wicks cannot hit an edited stop')
  assert.equal(paperActiveStop(projectManualTrade(manualEdit, manualBars, 2)), 103)
  const run = (source, start = 19, rules = {}) => runMarketStructureBacktest(candles(source), start, { ...settings, ...rules })

  assert.deepEqual(run(rows.slice(0, -1)), { trades: [], pendingEntry: 19, pendingExit: undefined },
    'An already closed final candle emits a signal but cannot fill it')
  assert.equal(run(rows, 20).trades.length, 0, 'A pre-start entry signal cannot create a position')
  assert.deepEqual(run(rows, 19, { enterBreakout: false }).trades, [], 'Disabling the entry rule prevents new trades')
  const [entry] = run(rows).trades
  assert.equal(entry.side, 'short')
  assert.deepEqual(entry.entry, { signalTime: 19, time: 20, price: 86, reason: 'breakout' })
  const efficiencyRules = { useEfficiencyFilter: true }
  const efficiencyRows = closes => [...closes.map(close => [close, 105, 95, close]), ...rows.slice(14)]
  const efficient = efficiencyRows([96, ...Array(18).fill(100)])
  const atThreshold = efficiencyRows([96, ...Array(18).fill(103)])
  const flatBeforeBreakout = efficiencyRows(Array(19).fill(100))
  assert.deepEqual(run(efficient, 24, efficiencyRules).trades[0].entry,
    { signalTime: 24, time: 25, price: 86, reason: 'breakout' }, 'A qualified breakout still fills at the next open')
  assert.equal(run(atThreshold, 24, efficiencyRules).trades.length, 0, 'Exactly 0.40 does not pass the filter')
  assert.equal(run(atThreshold, 24, { ...efficiencyRules, efficiencyThreshold: 0.39 }).trades.length, 1)
  assert.equal(run(efficient, 24, { ...efficiencyRules, efficiencyLookback: 10 }).trades.length, 0,
    'The configured lookback bounds the window')
  assert.equal(run(flatBeforeBreakout, 24, efficiencyRules).trades.length, 0, 'Qualifying closes cannot raise the pre-breakout ER')
  const decisiveEfficiency = { ...efficiencyRules, confirmationCloses: 1, decisiveClosePercent: 0 }
  assert.equal(run(flatBeforeBreakout, 22, decisiveEfficiency).trades.length, 0, 'A decisive close also uses the prior candles')
  assert.equal(run(efficient, 22, decisiveEfficiency).trades[0].entry.signalTime, 22)
  assert.equal(run(rows, 19, efficiencyRules).trades.length, 0, 'The filter requires the full history window')
  assert.equal(run(atThreshold, 24).trades.length, 1, 'Disabling the filter restores the original breakout entry')
  const internalRows = [
    [10, 5, 7], [10, 5, 7], [10, 5, 7], [10, 5, 7], [20, 5, 10], [12, 5, 9],
    [15, 5, 10], [13, 5, 9], [12, 5, 8], [17, 6, 16], [18, 7, 17],
  ]
  const ohlc = rows => rows.map(([high, low, close]) => [close, high, low, close])
  const internalBreak = ohlc([...internalRows, [19, 8, 18]])
  const breakoutRules = { confirmationCloses: 2, useAtrStop: false }
  const ignoreInternal = { ...breakoutRules, internalBreakAction: 'ignore' }
  assert.equal(run(internalBreak, 11, breakoutRules).trades[0].entry.signalTime, 11)
  assert.equal(run(internalBreak, 11, ignoreInternal).trades.length, 0, 'The filter skips internal breaks into older resistance')
  const internalShort = internalBreak.map(([open, high, low, close]) => [30 - open, 30 - low, 30 - high, 30 - close])
  assert.equal(run(internalShort, 11, ignoreInternal).trades.length, 0, 'The filter mirrors for older support')
  const outerBreak = ohlc([...internalRows, [22, 8, 21], [23, 8, 22], [24, 8, 23]])
  assert.equal(run(outerBreak, 11, { ...ignoreInternal, keepOuterLevels: true }).trades[0].entry.signalTime, 13,
    'An outer breakout remains eligible once it confirms')
  const waitForOlder = { ...breakoutRules, internalBreakAction: 'wait' }
  assert.equal(run(internalBreak, 11, waitForOlder).trades.length, 0)
  assert.equal(run(outerBreak, 11, ignoreInternal).trades.length, 0, 'Ignore leaves retired older levels ineligible for entry')
  const [delayed] = run(outerBreak, 11, waitForOlder).trades
  assert.deepEqual(delayed.entry, { signalTime: 12, time: 13, price: 22, reason: 'breakout' },
    'A close beyond the retired older resistance is enough to queue the next open')
  const delayedShort = outerBreak.map(([open, high, low, close]) => [30 - open, 30 - low, 30 - high, 30 - close])
  assert.deepEqual(run(delayedShort, 11, waitForOlder).trades[0].entry,
    { signalTime: 12, time: 13, price: 8, reason: 'breakout' }, 'The delayed short waits for a close below older support')
  const touchThenClose = ohlc([...internalRows, [22, 8, 20], [23, 8, 21], [24, 8, 22]])
  assert.equal(run(touchThenClose, 11, waitForOlder).trades[0].entry.time, 14, 'Wicks and closes on the edge leave the setup waiting')
  assert.equal(run(touchThenClose.slice(0, -1), 11, waitForOlder).pendingEntry, 13)
  assert.equal(visibleBacktestResult(run(outerBreak, 11, waitForOlder), 12).trades.length, 0,
    'Replay hides the delayed entry until the next open')
  const cancelled = ohlc([...internalRows, [19, 8, 14], [22, 8, 21], [23, 8, 22]])
  assert.equal(run(cancelled, 11, waitForOlder).trades.length, 0, 'Closing back through the internal level cancels the setup')
  const erWait = { ...waitForOlder, useEfficiencyFilter: true, efficiencyLookback: 2, efficiencyThreshold: 0.40 }
  assert.equal(run(outerBreak, 11, erWait).trades[0].entry.time, 13)
  const choppyStart = outerBreak.map(([open, high, low, close], i) => [open, high, low, i === 8 ? 10 : close])
  assert.equal(run(choppyStart, 11, erWait).trades.length, 0, 'The internal breakout must pass the ER filter before it can wait')
  const sweepThenInternal = internalBreak.map(([open, high, low, close], i) => [open, i === 8 ? 16 : high, low, close])
  const [exitsOnInternal] = run(sweepThenInternal, 9, { ...ignoreInternal, enterSweep: true }).trades
  assert.equal(exitsOnInternal.entry.reason, 'sweep')
  assert.equal(exitsOnInternal.exit.reason, 'opposite-break', 'The entry filter leaves opposite-break exits eligible')
  const safeguardRules = { ...breakoutRules, enterBreakout: false, enterSweep: true, sweepSafeguard: true, exitOppositeBreakout: false }
  const guardedResult = run(sweepThenInternal, 9, safeguardRules)
  const [guardedSweep] = guardedResult.trades
  assert.deepEqual([guardedSweep.entry.reason, guardedSweep.exit.reason, guardedSweep.exit.signalTime, guardedSweep.exit.time, guardedSweep.exit.price],
    ['sweep', 'safeguard-internal-break', 11, 12, 18], 'The safeguard uses internal context even with breakout entries disabled')
  assert.equal(run(sweepThenInternal, 9, { ...safeguardRules, exitOppositeBreakout: true }).trades[0].exit.reason,
    'safeguard-internal-break', 'The sweep-specific reason takes priority over a generic opposite breakout')
  assert.equal(run(sweepThenInternal.slice(0, -2), 9, safeguardRules).pendingExit, undefined,
    'A pending break cannot trigger the safeguard')
  assert.deepEqual(run(sweepThenInternal.slice(0, -1), 9, safeguardRules).pendingExit,
    { reason: 'safeguard-internal-break', signalTime: 11 })
  const sameDirection = internalBreak.map(([open, high, low, close], i) => [open, high, i === 6 ? 4 : i === 8 ? 3 : low, close])
  const [guardedLong] = run(sameDirection, 9, safeguardRules).trades
  assert.deepEqual([guardedLong.side, guardedLong.exit.reason], ['long', 'safeguard-internal-break'],
    'The safeguard also exits on a same-direction internal break')
  const sweepThenOuter = [...sweepThenInternal.slice(0, 9), ...ohlc([[22, 6, 21], [23, 7, 22], [24, 8, 23]])]
  assert.equal(run(sweepThenOuter, 9, safeguardRules).trades[0].exit, undefined, 'An outer break does not trigger the safeguard')
  assert.equal(visibleBacktestResult(guardedResult, 11).trades[0].exit, undefined, 'Replay waits for the exit candle')
  assert.equal(visibleBacktestResult(guardedResult, 11, candles(sweepThenInternal).at(-1)).trades[0].exit, guardedSweep.exit)
  const sweepRows = [...rows.slice(0, 16), [100, 104, 88, 95], [94, 102, 92, 96]]
  const sweepOnly = { enterBreakout: false, enterSweep: true }
  assert.equal(run(sweepRows, 17).trades.length, 0, 'Sweeps do not enter by default')
  assert.equal(run(sweepRows.slice(0, -1), 17, sweepOnly).pendingEntry, 17, 'A sweep still waits for the next open')
  const [lowSweep] = run(sweepRows, 17, sweepOnly).trades
  assert.equal(lowSweep.side, 'long')
  assert.deepEqual(lowSweep.entry, { signalTime: 17, time: 18, price: 94, reason: 'sweep' })
  const [highSweep] = run(sweepRows.map(([open, high, low, close]) => [200 - open, 200 - low, 200 - high, 200 - close]), 17, sweepOnly).trades
  assert.equal(highSweep.side, 'short')
  assert.equal(highSweep.entry.reason, 'sweep')
  const overlapBars = [...rows.slice(0, 16), [100, 104, 88, 95], [95, 104, 87, 94], [94, 104, 86, 93], [93, 104, 92, 96]]
  const onePosition = { ...sweepOnly, useAtrStop: false }
  const unlimited = { ...onePosition, allowMultiplePositions: true }
  assert.deepEqual(run(overlapBars, 17, onePosition).trades.map(trade => trade.entry.time), [18])
  assert.deepEqual(run(overlapBars, 17, unlimited).trades.map(trade => [trade.entry.time, trade.exit]),
    [[18, undefined], [19, undefined], [20, undefined]], 'Unlimited admits later entries while earlier positions stay open')
  const withStops = { ...unlimited, useAtrStop: true }
  const [firstStopTrade, secondStopTrade] = run(overlapBars, 17, withStops).trades
  const betweenStops = (firstStopTrade.stop + secondStopTrade.stop) / 2
  const separateStops = run([...overlapBars, [96, 100, betweenStops, 95]], 17, withStops)
  assert.deepEqual(separateStops.trades.map(trade => trade.exit?.price), [firstStopTrade.stop, undefined, undefined],
    'Each overlapping trade uses the ATR stop set at its own entry')
  const bothSides = [
    ...rows.slice(0, 16).map(([open, high, low, close], i) => [open, i === 14 ? 110 : high, low, close]),
    [100, 104, 88, 95], [94, 111, 92, 96], [96, 104, 86, 87], [87, 104, 84, 86], [85, 104, 83, 86],
  ]
  const bothSideRules = { ...unlimited, confirmationCloses: 2 }
  const beforeExit = run(bothSides.slice(0, -1), 17, bothSideRules)
  assert.deepEqual(beforeExit.trades.map(trade => trade.side), ['long', 'short'], 'Unlimited can hold opposite positions')
  assert.deepEqual(beforeExit.pendingExits, { 18: { reason: 'opposite-break', signalTime: 20 } },
    'The pending exit belongs only to the affected trade')
  const bothSideResult = run(bothSides, 17, bothSideRules)
  const [overlappingLong, overlappingShort] = bothSideResult.trades
  assert.equal(overlappingLong.exit.time, 21)
  assert.equal(overlappingShort.exit, undefined)
  assert.deepEqual(visibleBacktestResult(bothSideResult, 20).trades.map(trade => trade.exit), [undefined, undefined])
  assert.deepEqual(visibleBacktestResult(bothSideResult, 20, candles(bothSides).at(-1)).trades.map(trade => trade.exit),
    [overlappingLong.exit, undefined], 'Replay reveals only the position that filled its exit')
  const staggeredFailures = [
    ...bothSides.slice(0, 17), [95, 111, 92, 111], [111, 112, 87, 95],
    [95, 116, 92, 113], [113, 118, 92, 100], [100, 119, 92, 101],
  ]
  assert.deepEqual(run(staggeredFailures, 17, { ...bothSideRules, failedBreakoutLimit: 2 }).trades
    .map(trade => [trade.entry.time, trade.exit?.reason]), [[18, 'failed-breakouts'], [20, undefined]],
  'A later position does not inherit failures counted before its entry')
  const conflictingSweeps = [...sweepRows.slice(0, 16), [100, 106, 88, 100], sweepRows[17]]
  assert.equal(run(conflictingSweeps, 17, sweepOnly).trades.length, 0, 'Opposing sweeps on one candle skip entry')
  const breakoutAndSweep = rows.map(([open, high, low, close], index) => [open, index === 18 ? 106 : high, low, close])
  assert.equal(run(breakoutAndSweep, 19, { enterSweep: true }).trades[0].entry.reason, 'breakout',
    'A confirmed breakout takes precedence when both entry rules fire together')
  assert.equal(run(breakoutAndSweep, 19, { ...efficiencyRules, enterSweep: true }).trades[0].entry.reason, 'sweep',
    'A filtered breakout leaves an independently enabled sweep eligible')
  const entryAtr = createAtrCalculator().sync(candles(rows), 14, 'test').atr[18].value
  assert.equal(entry.stop, 86 + 2 * entryAtr, 'ATR is frozen from the closing signal candle')
  const [customStop] = runMarketStructureBacktest(candles(rows), 19, { ...settings, stopAtrPeriod: 5, stopAtrMultiplier: 3 }).trades
  const shorterAtr = createAtrCalculator().sync(candles(rows), 5, 'test').atr[18].value
  assert.equal(customStop.stop, 86 + 3 * shorterAtr)

  const failures = [...rows, [89, 104, 80, 87], [87, 104, 82, 88],
    [88, 104, 78, 79], [79, 104, 76, 81], [81, 104, 75, 79],
    [79, 104, 74, 81], [81, 104, 73, 79], [79, 104, 72, 81]]
  assert.deepEqual(run(failures).pendingExit, { reason: 'failed-breakouts', signalTime: 28 })
  const [failed] = run([...failures, [82, 104, 80, 89]]).trades
  assert.deepEqual([failed.exit.reason, failed.exit.signalTime, failed.exit.time, failed.exit.price],
    ['failed-breakouts', 28, 29, 82])
  const [twoFailures] = run(failures, 19, { failedBreakoutLimit: 2 }).trades
  assert.ok(twoFailures.exit.signalTime < 28, 'A lower failure count exits sooner on the same signals')
  assert.equal(run(failures, 19, { failedBreakoutLimit: 4 }).pendingExit, undefined)
  assert.equal(run(failures, 19, { exitFailedBreakouts: false }).pendingExit, undefined, 'Failed breaks are ignored when the rule is off')
  const [mirrored] = run([...failures, [82, 104, 80, 89]]
    .map(([open, high, low, close]) => [200 - open, 200 - low, 200 - high, 200 - close])).trades
  assert.equal(mirrored.side, 'long')
  assert.deepEqual([mirrored.exit.reason, mirrored.exit.signalTime, mirrored.exit.time, mirrored.exit.price],
    ['failed-breakouts', 28, 29, 118])
  const cash = { lots: 0.2, usd: { step: 0.5, profit: 10, loss: 20 } }
  assert.equal(backtestProfitUsd(cash, entry, 84), 8, 'An open short uses the replay or final mark price')
  assert.equal(backtestProfitUsd(cash, entry, 88), -16, 'Losses use the saved loss tick value')
  assert.equal(backtestProfitUsd(cash, failed, 300), 16, 'A realized trade always uses the exit fill')
  assert.equal(backtestProfitUsd({}, failed, 84), undefined, 'Runs without saved USD values stay unpriced')

  const zoneRows = [
    ...Array.from({ length: 14 }, () => [95, 100, 90, 95]),
    [103, 110, 96, 103], [99, 104, 94, 99], [103, 106, 98, 103], [101, 104, 95, 101],
    [105, 109, 100, 108], [108, 109.5, 99, 109], [109, 111, 100, 110.5], [110.5, 111, 100, 110.7],
    [110.8, 112, 99, 111],
  ]
  const zoneRules = { useAtrStop: false, confirmationCloses: 2, zoneTolerancePercent: 50 }
  assert.equal(run(zoneRows.slice(0, 20), 15, zoneRules).trades.length, 0, 'Closes inside the zone do not open a trade')
  const [zoneBreakout] = run(zoneRows, 15, zoneRules).trades
  assert.deepEqual(zoneBreakout.entry, { signalTime: 22, time: 23, price: 110.8, reason: 'breakout' })
  const rejectionRows = [...zoneRows.slice(0, 18),
    [101, 105.85, 98, 104], [104, 105, 98, 100], [100, 104, 95, 99]]
  const rejectionRules = { ...zoneRules, enterBreakout: false, enterRejection: true, rejectionMode: 'atr', rejectionWindow: 3 }
  assert.equal(run(rejectionRows.slice(0, -1), 20, rejectionRules).pendingEntry, 20)
  const [rejection] = run(rejectionRows, 20, rejectionRules).trades
  assert.equal(rejection.side, 'short')
  assert.deepEqual(rejection.entry, { signalTime: 20, time: 21, price: 100, reason: 'rejection' })
  assert.equal(run(rejectionRows, 20, { ...rejectionRules, rejectionMode: 'off' }).trades.length, 0)
  const simpleRejectionRows = [...zoneRows.slice(0, 18),
    [101, 106.1, 98, 104], [104, 106, 98, 105.9], [105.9, 106, 95, 99]]
  assert.deepEqual(run(simpleRejectionRows, 20, { ...rejectionRules, rejectionMode: 'simple' }).trades[0].entry,
    { signalTime: 20, time: 21, price: 105.9, reason: 'rejection' })
  const revivedRows = [...zoneRows.slice(0, 22), [112, 116, 111, 115], [115, 115, 108, 111],
    [112, 117, 112, 116], [116, 117, 112, 116]]
  const revivedRules = { ...rejectionRules, rejectionMode: 'simple', reactivateRetestedZones: true }
  assert.deepEqual(run(revivedRows.slice(0, -1), 24, revivedRules).pendingEntry, 25)
  const [revived] = run(revivedRows, 24, revivedRules).trades
  assert.equal(revived.side, 'long')
  assert.deepEqual(revived.entry, { signalTime: 25, time: 26, price: 116, reason: 'rejection' },
    'A retest of broken resistance creates a long signal on confirmation')
  assert.deepEqual(run(revivedRows, 24, { ...revivedRules, reactivateRetestedZones: false }).trades, [])
  const activationRows = [...zoneRows.slice(0, 15), [103, 109, 94, 104], [104, 104, 94, 100], [100, 103, 93, 98]]
  const activationRules = { ...rejectionRules, rejectionMode: 'simple' }
  assert.deepEqual(run(activationRows, 16, activationRules).trades[0].entry,
    { signalTime: 17, time: 18, price: 100, reason: 'rejection' })
  assert.equal(run(activationRows, 16, { ...activationRules, swingStrength: 2 }).trades.length, 0)
  const decisiveRows = [...zoneRows.slice(0, 18), [101, 117, 98, 116], [116, 118, 115, 117]]
  const [decisiveTrade] = run(decisiveRows, 15, { ...zoneRules, confirmationCloses: 1, decisiveClosePercent: 50 }).trades
  assert.deepEqual(decisiveTrade.entry, { signalTime: 19, time: 20, price: 116, reason: 'breakout' })

  const upsideBreak = [...rows, [100, 107, 99, 106], [106, 108, 101, 107], [107, 109, 102, 108], [109, 110, 105, 107]]
  const [opposite] = run(upsideBreak).trades
  assert.deepEqual([opposite.exit.reason, opposite.exit.signalTime, opposite.exit.time, opposite.exit.price],
    ['opposite-break', 23, 24, 109])
  const [efficientWithExit] = run([...efficient, ...upsideBreak.slice(rows.length)], 24, efficiencyRules).trades
  assert.equal(efficientWithExit.exit.reason, 'opposite-break', 'The ER filter does not gate opposite breakout exits')
  assert.equal(run(upsideBreak, 19, { exitOppositeBreakout: false }).trades[0].exit.reason, 'atr-stop',
    'Disabling the opposite breakout exit leaves the independent ATR stop active')
  const [noStop] = run(upsideBreak, 19, { useAtrStop: false, stopAtrPeriod: 1000 }).trades
  assert.equal(noStop.stop, undefined, 'An entry without an ATR stop does not require ATR warmup')
  assert.equal(noStop.exit.reason, 'opposite-break')
  assert.equal(noStop.exit.profitR, undefined, 'A trade without warmed-up ATR has no initial R denominator')
  const [atrReference] = run(upsideBreak, 19, { useAtrStop: false }).trades
  assert.equal(atrReference.stop, undefined)
  assert.equal(atrReference.atrRisk, entryAtr * settings.stopAtrMultiplier)
  assert.equal(atrReference.exit.profitR, (86 - 109) / atrReference.atrRisk, 'A disabled stop still reports R using ATR at entry')
  assert.equal(realizedBacktestR({ ...failed, exit: { ...failed.exit, profitR: undefined } }), failed.exit.profitR,
    'A legacy trade can recover R from its original stop and fills')
  const [intrabar] = run([...rows.slice(0, -1), [86, entry.stop + 1, 84, 88]]).trades
  assert.deepEqual([intrabar.exit.reason, intrabar.exit.time, intrabar.exit.price, intrabar.exit.profitR],
    ['atr-stop', 20, entry.stop, -1])
  const flat = { ...intrabar, exit: { ...intrabar.exit, price: intrabar.entry.price, profitR: 0 } }
  const totalUsd = 16 + backtestProfitUsd(cash, intrabar) + backtestProfitUsd(cash, atrReference)
  assert.deepEqual(summarizeBacktest(cash, [failed, intrabar, flat, atrReference, entry]), {
    wins: 1, losses: 2, flat: 1, closed: 4, open: 1,
    totalR: failed.exit.profitR - 1 + atrReference.exit.profitR, totalUsd, winRate: 0.25,
  }, 'Totals include only closed trades and win rate includes breakevens in the denominator')
  assert.equal(summarizeBacktest(cash, [failed, noStop]).totalR, undefined, 'Missing R never produces a partial run total')
  assert.equal(summarizeBacktest({}, [failed]).totalUsd, undefined, 'USD is unavailable without saved pricing')
  const noRealized = summarizeBacktest(cash, [entry])
  assert.deepEqual([noRealized.totalR, noRealized.totalUsd, noRealized.winRate], [0, 0, undefined])
  const gapOpen = entry.stop + 2
  const [gap] = run([...rows, [gapOpen, gapOpen + 1, 100, 104]]).trades
  assert.equal(gap.exit.price, gapOpen, 'A stop gapped through at the open fills at that open')
  assert.equal(run([...rows, [gapOpen, gapOpen + 1, 100, 104]], 19, { useAtrStop: false }).trades[0].exit, undefined)

  const breakeven = entry.entry.price
  const risk = entry.stop - breakeven
  const oneRStop = breakeven - risk
  const trailingRules = { useAtrStepTrail: true, exitOppositeBreakout: false, exitFailedBreakouts: false }
  const stepCandles = [...rows, [86, 95, oneRStop - 1, 65], [65, 80, breakeven - 2 * risk - 1, 45]]
  const takeProfitRules = { useTakeProfit: true, takeProfitR: 1.5 }
  const target = breakeven - 1.5 * risk
  const targetCandle = [86, 95, target, target + 1]
  const targetRows = [...rows, targetCandle]
  const targetResult = run(targetRows, 19, takeProfitRules)
  const [targetTrade] = targetResult.trades
  assert.deepEqual([targetTrade.takeProfit, targetTrade.exit.reason, targetTrade.exit.price, targetTrade.exit.time],
    [target, 'take-profit', target, 21])
  assert.ok(Math.abs(targetTrade.exit.profitR - 1.5) < 1e-10)
  const [longTarget] = run(targetRows.map(([open, high, low, close]) => [200 - open, 200 - low, 200 - high, 200 - close]), 19, takeProfitRules).trades
  assert.equal(longTarget.side, 'long')
  assert.equal(longTarget.exit.reason, 'take-profit')
  assert.ok(Math.abs(longTarget.exit.profitR - 1.5) < 1e-10)
  const [targetOnly] = run([...rows, [86, 95, target - 1, target + 1]], 19, { ...takeProfitRules, useAtrStop: false }).trades
  assert.equal(targetOnly.stop, undefined)
  assert.equal(targetOnly.exit.reason, 'take-profit', 'TP works with ATR risk alone')
  assert.ok(Math.abs(targetOnly.takeProfit - target) < 1e-10)
  assert.equal(run(targetRows, 19, { ...takeProfitRules, useAtrStop: false, stopAtrPeriod: 1000 }).trades.length, 0,
    'An R target requires an initial risk')
  assert.equal(run(targetRows).trades[0].exit, undefined, 'Take profit is opt-in')
  const [stopAndTarget] = run([...rows, [86, entry.stop + 1, target, target + 1]], 19, takeProfitRules).trades
  assert.equal(stopAndTarget.exit.reason, 'atr-stop', 'The stop wins an ambiguous intrabar collision')
  const [targetGap] = run([...rows, [target - 1, entry.stop + 1, target - 2, target + 1]], 19, takeProfitRules).trades
  assert.deepEqual([targetGap.exit.reason, targetGap.exit.price], ['take-profit', target - 1], 'A gap through TP fills at the open')
  const [trailingTarget] = run(stepCandles, 19, { ...trailingRules, ...takeProfitRules }).trades
  assert.equal(trailingTarget.takeProfit, target, 'Moving the stop keeps the initial R target fixed')
  assert.equal(trailingTarget.exit.reason, 'take-profit')
  assert.deepEqual(trailingTarget.stopSteps, [{ time: 21, price: breakeven }])
  const targetPartial = { ...candles(targetRows).at(-1), low: target + 1 }
  assert.equal(visibleBacktestResult(targetResult, 20, targetPartial).trades[0].exit, undefined,
    'Replay keeps the TP exit hidden until price reaches the target')
  assert.equal(visibleBacktestResult(targetResult, 20, { ...targetPartial, low: target }).trades[0].exit, targetTrade.exit)
  const stepExitCandle = [45, 65, 44, 60]
  const [trailing] = run([...stepCandles, stepExitCandle], 19, trailingRules).trades
  assert.deepEqual(trailing.stopSteps, [{ time: 21, price: breakeven }, { time: 22, price: oneRStop }],
    'The first step reaches breakeven even if its own candle had crossed that price, and the second locks in 1R')
  assert.deepEqual([trailing.exit.time, trailing.exit.price, trailing.exit.profitR], [23, oneRStop, 1])
  const fractionalRules = { ...trailingRules, atrTrailMoveR: 0.25 }
  const firstFractionalStop = breakeven + 0.75 * risk
  const secondFractionalStop = breakeven + 0.50 * risk
  const [fractionalTrail] = run([...stepCandles, [45, secondFractionalStop + 1, 44, 60]], 19, fractionalRules).trades
  assert.deepEqual(fractionalTrail.stopSteps, [{ time: 21, price: firstFractionalStop }, { time: 22, price: secondFractionalStop }],
    'Each additional +1R advances the stop by 0.25R from its original -1R')
  assert.equal(fractionalTrail.exit.price, secondFractionalStop)
  assert.ok(Math.abs(fractionalTrail.exit.profitR + 0.50) < 1e-10)
  const repeatedStep = [...stepCandles.slice(0, -1), [65, 93, breakeven - 1.5 * risk, 65]]
  assert.deepEqual(run(repeatedStep, 19, fractionalRules).trades[0].stopSteps, [{ time: 21, price: firstFractionalStop }],
    'A candle within the same trigger interval cannot move the stop again')
  const [jumpedSteps] = run([...rows, stepCandles.at(-1)], 19, fractionalRules).trades
  assert.deepEqual(jumpedSteps.stopSteps, [{ time: 21, price: secondFractionalStop }],
    'One candle can reach two trigger steps')
  const [fractionalLong] = run(stepCandles.map(([open, high, low, close]) =>
    [200 - open, 200 - low, 200 - high, 200 - close]), 19, fractionalRules).trades
  assert.ok(Math.abs(fractionalLong.stopSteps[0].price - (200 - firstFractionalStop)) < 1e-10)
  assert.equal(visibleBacktestResult({ trades: [fractionalTrail] }, 20, candles(stepCandles)[20]).trades[0].stopSteps.length, 0)
  assert.deepEqual(visibleBacktestResult({ trades: [fractionalTrail] }, 21).trades[0].stopSteps,
    [{ time: 21, price: firstFractionalStop }], 'Replay updates the fractional stop when its candle completes')
  const [widerTrail] = run([
    ...stepCandles.slice(0, -1),
    [65, 80, breakeven - 1.5 * risk, breakeven - 1.4 * risk],
    [breakeven - 2 * risk, breakeven - 0.5 * risk, breakeven - 3 * risk, breakeven - 2 * risk],
    [breakeven - 2 * risk, breakeven - risk, breakeven - 2.5 * risk, breakeven - risk],
  ], 19, { ...trailingRules, atrStepR: 1.5 }).trades
  assert.deepEqual(widerTrail.stopSteps, [{ time: 22, price: breakeven }, { time: 23, price: breakeven - 1.5 * risk }],
    'A 1.5R step waits for +1.5R to reach BE, then locks in +1.5R at +3R')
  assert.ok(Math.abs(widerTrail.exit.profitR - 1.5) < 1e-10)
  const [trailingGap] = run([...stepCandles, [66, 67, 62, 65]], 19, trailingRules).trades
  assert.equal(trailingGap.exit.price, 66, 'The stepped stop fills at the open when price gaps through it')
  const [longTrail] = run([...stepCandles, stepExitCandle].map(([open, high, low, close]) =>
    [200 - open, 200 - low, 200 - high, 200 - close]), 19, trailingRules).trades
  assert.equal(longTrail.side, 'long')
  assert.equal(longTrail.stopSteps[0].price, longTrail.entry.price)
  assert.equal(longTrail.exit.profitR, 1)
  const trailResult = { trades: [trailing] }
  const stillForming = visibleBacktestResult(trailResult, 20, candles(stepCandles)[20]).trades[0]
  assert.equal(stillForming.stopSteps.length, 0, 'Replay hides a new step until the candle closes')
  assert.equal(stillForming.favorableR, undefined, 'Replay cannot inherit the open trade’s final favorable excursion')
  const confirmedStep = visibleBacktestResult(trailResult, 21).trades[0]
  assert.deepEqual(confirmedStep.stopSteps, [{ time: 21, price: breakeven }])
  const trailPartial = { time: 23, open: 45, high: 60, low: 44, close: 60 }
  assert.equal(visibleBacktestResult(trailResult, 22, trailPartial).trades[0].exit, undefined)
  assert.equal(visibleBacktestResult(trailResult, 22, { ...trailPartial, high: 65 }).trades[0].exit, trailing.exit,
    'Replay reveals the exit when the partial candle reaches the latest stepped stop')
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
  const seriesApi = { attachPrimitive() {}, detachPrimitive() {}, priceToCoordinate: price => 300 - price * 2,
    coordinateToPrice: y => (300 - y) / 2 }
  try {
    const long = { ...mirrored, entry: { ...mirrored.entry, time: 22 } }
    function ChartLayerFixture({ short = failed, bars = [], through = 30, replaying = false }) {
      const [entry, setEntry] = React.useState(null)
      return React.createElement(BacktestChartLayer, { chartApi, seriesApi, trades: [short, long], bars, through, replaying, precision: 2,
        expanded: entry === null ? undefined : new Set([entry]),
        onToggle: time => setEntry(current => current === time ? null : time) })
    }
    await React.act(async () => root.render(React.createElement(ChartLayerFixture)))
    const arrow = container.querySelector('[data-side="short"]')
    assert.equal(arrow.getAttribute('transform'), 'translate(100 128) rotate(180)', 'The short arrow points down at the fill')
    assert.equal(container.querySelector('[data-side="long"]').getAttribute('transform'), 'translate(110 72)', 'The long arrow points up at the fill')
    assert.equal(container.querySelector('.backtest-stop'), null)
    await React.act(async () => { arrow.dispatchEvent(new dom.MouseEvent('click', { bubbles: true })) })
    const line = container.querySelector('.backtest-stop')
    assert.equal(arrow.getAttribute('aria-pressed'), 'true')
    assert.equal(line.getAttribute('x1'), '100')
    assert.equal(line.getAttribute('x2'), '145', 'The stop segment ends at the exit candle')
    await React.act(async () => { arrow.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    assert.equal(arrow.getAttribute('aria-pressed'), 'false')
    assert.equal(container.querySelector('.backtest-stop'), null)
    await React.act(async () => root.render(React.createElement(ChartLayerFixture, { short: trailing })))
    await React.act(async () => { arrow.dispatchEvent(new dom.MouseEvent('click', { bubbles: true })) })
    assert.equal(container.querySelectorAll('.backtest-stop').length, 5, 'Two adjustments draw three stop segments and two connectors')
    assert.equal(container.querySelector('.backtest-stop-label').textContent.trim(), `SL ${trailing.stop.toFixed(2)}`)
    const bands = () => [...container.querySelectorAll('.backtest-risk-band')]
    const labels = () => [...container.querySelectorAll('.backtest-risk-label')].map(node => node.textContent)
    assert.deepEqual(labels(), ['+1R', '+2R', 'BE'])
    assert.ok(Number(bands()[0].getAttribute('y')) < Number(bands()[1].getAttribute('y')), 'Short bands stack below entry')
    assert.ok(Number(bands()[0].getAttribute('fill-opacity')) < Number(bands()[1].getAttribute('fill-opacity')))
    const replay = async (completedThrough, through = completedThrough) => {
      const short = visibleBacktestResult(trailResult, completedThrough).trades[0]
      const bars = candles(stepCandles).slice(0, completedThrough)
      await React.act(async () => root.render(React.createElement(ChartLayerFixture, { short, bars, through, replaying: true })))
    }
    await replay(20, 21)
    assert.equal(bands().length, 0)
    assert.deepEqual(labels(), ['+1R', 'BE'])
    assert.ok(container.querySelector('.backtest-risk-next'), 'Replay outlines the next rung before it is reached')
    await replay(21)
    assert.equal(bands().length, 1)
    assert.deepEqual(labels(), ['+1R', '+2R', 'BE'])
  } finally { await React.act(async () => root.unmount()) }
  console.log('✓ MS Backtest: strategy fills, customizable stops, USD P/L, replay visibility, and chart entry toggles')
} finally {
  await server.close()
  await dom.close()
}
