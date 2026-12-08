import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { Window } from 'happy-dom'
import { createServer } from 'vite'

const dom = new Window({ url: 'http://localhost:5173' })
globalThis.window = dom
const server = await createServer({
  root: fileURLToPath(new URL('..', import.meta.url)),
  server: { middlewareMode: true, hmr: false },
})

try {
  const root = './src/market-data/indicators/market-structure'
  const { calculateMarketStructure } = await server.ssrLoadModule(`${root}/market-structure-calculation.ts`)
  const { calculateTrendlines } = await server.ssrLoadModule(`${root}/market-structure-trendlines.ts`)
  const { createMarketStructureOverlay } = await server.ssrLoadModule(`${root}/market-structure-overlay.ts`)
  const { marketStructureSegments } = await server.ssrLoadModule(`${root}/market-structure-display.ts`)
  const { defaultMarketStructurePreferences: defaults, readMarketStructurePreferences, saveMarketStructurePreferences } =
    await server.ssrLoadModule(`${root}/market-structure-preferences.ts`)

  const bars = [
    [10, 5, 7], [15, 6, 10], [12, 7, 10], [16, 8, 14], [17, 4, 16],
    [13, 6, 10], [12, 3, 5], [11, 2, 3], [10, 5, 6],
  ].map(([high, low, close], index) => ({ time: index + 1, open: close, high, low, close }))
  const highBreak = { side: 'high', price: 15, start: 2, end: 5 }
  const settings = { ...defaults, enabled: true, swingStrength: 1, showUnbroken: true, zoneTolerancePercent: 0, rejectionMode: 'off' }
  assert.deepEqual(calculateMarketStructure(bars.slice(0, 3), settings), {
    broken: [], replacedTestedLevels: [], signals: [], trendlines: [], historicalTrendlines: [],
    pending: [], activeTestedLevels: [], activeZoneSegments: [], high: undefined, low: undefined,
    replacedUntouchedLevels: [], outerLevels: [], reactivatedLevels: [], levelTiming: new Map(), retestHistory: undefined, zoneMerges: new Map(),
  }, 'Forming candles cannot confirm a swing')
  const plateau = bars.slice(0, 5).map((bar, index) => ({ ...bar, high: [10, 15, 15, 12, 11][index] }))
  assert.deepEqual(calculateMarketStructure(plateau, settings).high, { side: 'high', price: 15, start: 3 })

  const fixture = rows => rows.map(([high, low, close], index) => ({ time: index + 1, open: close, high, low, close }))
  const sequence = fixture([[10, 5, 7], [15, 6, 10], [12, 7, 10], [16, 8, 14], [17, 9, 16], [16, 10, 15.5], [14, 11, 13]])
  const withoutBuffer = { ...settings, atrBufferPercent: 0 }
  const events = (result, side = 'high') => result.signals.filter(signal => signal.side === side)
    .map(({ kind, time, start }) => [kind, time, start])
  const expected = [['sweep', 4, 2], ['pending', 5, 2], ['confirmed', 6, 2]]
  const confirmed = calculateMarketStructure(sequence, withoutBuffer)
  assert.deepEqual(events(confirmed), expected)
  assert.deepEqual(confirmed.broken, [{ ...highBreak, end: 6 }], 'A solid segment ends at the confirming candle')
  assert.deepEqual(confirmed.replacedTestedLevels, [], 'A confirmed breakout has only its solid line')
  const pending = calculateMarketStructure(sequence.slice(0, -1), withoutBuffer)
  assert.deepEqual(events(pending), expected.slice(0, -1), 'The forming candle cannot confirm the candidate')
  assert.equal(pending.pending[0].price, 15)
  assert.deepEqual(pending.broken, [], 'The sweep and pending close leave the line active')
  const mirror = rows => rows.map(bar => ({ ...bar, high: 30 - bar.low, low: 30 - bar.high, close: 30 - bar.close, open: 30 - bar.open }))
  assert.deepEqual(events(calculateMarketStructure(mirror(sequence), withoutBuffer), 'low'), expected, 'Low-side breaks mirror high-side breaks')
  const failed = sequence.map(bar => bar.time === 6 ? { ...bar, close: 14 } : bar)
  assert.deepEqual(events(calculateMarketStructure(failed, withoutBuffer)), [...expected.slice(0, 2), ['failed', 6, 2]])
  const sweptAndReplaced = failed.map(bar => bar.time === 5 ? { ...bar, close: 14.5 } : bar)
  const archivedHigh = { ...highBreak, end: 6 }
  assert.deepEqual(calculateMarketStructure(sweptAndReplaced, withoutBuffer).replacedTestedLevels, [archivedHigh])
  assert.deepEqual(calculateMarketStructure(mirror(sweptAndReplaced), withoutBuffer).replacedTestedLevels, [
    { ...archivedHigh, side: 'low' },
  ], 'Swept lows are retained when replaced too')
  const untouched = fixture([[10, 5, 7], [15, 6, 10], [12, 7, 10], [14, 8, 13], [14.8, 9, 14], [14.7, 10, 14], [14, 11, 13]])
  assert.deepEqual(calculateMarketStructure(untouched, withoutBuffer).replacedTestedLevels, [], 'Untouched replaced levels drop off')
  const multiClose = calculateMarketStructure(sequence, { ...withoutBuffer, confirmationCloses: 3 })
  assert.deepEqual(events(multiClose), expected.slice(0, 2))
  assert.equal(multiClose.pending[0].start, 2, 'A newer swing cannot replace a pending breakout')

  const next = (time, close) => ({ time, open: close, high: Math.max(close, 16), low: Math.min(13, close), close })
  const rapidFailure = [...sequence, next(8, 13)]
  assert.deepEqual(calculateMarketStructure(rapidFailure, { ...withoutBuffer, confirmationCloses: 3 }).replacedTestedLevels, [
    { ...highBreak, end: 7 },
  ], 'A queued swing replaces a swept level only when the pending attempt resolves')
  const invalidated = [...expected, ['invalidated', 7, 2]]
  assert.deepEqual(events(calculateMarketStructure(rapidFailure, withoutBuffer)), invalidated,
    'A closed candle back through the old level invalidates a confirmed breakout')
  assert.deepEqual(events(calculateMarketStructure(mirror(rapidFailure), withoutBuffer), 'low'), invalidated)
  assert.deepEqual(events(calculateMarketStructure(rapidFailure, { ...withoutBuffer, failureWindow: 0 })), expected)
  const holding = [...sequence.slice(0, 6), next(7, 15), next(8, 15.5)]
  assert.deepEqual(events(calculateMarketStructure([...holding, next(9, 14), next(10, 14)], withoutBuffer)),
    [...expected, ['invalidated', 9, 2]], 'The last candle in the failure window counts; an exact touch does not fail it')
  assert.deepEqual(events(calculateMarketStructure([...holding, next(9, 15.5), next(10, 14), next(11, 14)], withoutBuffer)),
    expected, 'Later pullbacks leave the breakout label intact')

  const atrFixture = [
    ...Array.from({ length: 14 }, () => [11, 9, 10]), [12, 10, 10], [11, 9, 10],
  ]
  const qualifying = fixture([...atrFixture, [100, 9, 12.2], [13, 11, 12.1], [12, 10, 11]])
  assert.deepEqual(events(calculateMarketStructure(qualifying, settings)), [['pending', 17, 15], ['confirmed', 18, 15]],
    'The exact threshold uses the previous ATR, and later closes only need to hold the swing')
  const marginal = fixture([...atrFixture, [13, 9, 12.1], [12, 11, 11.9], [12, 10, 11]])
  assert.deepEqual(events(calculateMarketStructure(marginal, settings)), [['reclaim', 18, 15]])

  const zoned = { ...withoutBuffer, zoneTolerancePercent: 50 }
  const zoneRows = [
    ...Array.from({ length: 14 }, () => [100, 90, 95]),
    [110, 96, 103], [104, 94, 99], [106, 98, 103], [104, 95, 101],
  ]
  const zoneBars = fixture(zoneRows)
  const zones = (rows, prefs = zoned) => calculateMarketStructure(fixture(rows), prefs, { allBarsClosed: true })
  assert.equal(zones(zoneRows.slice(0, 15)).high, undefined, 'The wick alone cannot activate the zone')
  const singleSwing = zones(zoneRows.slice(0, 16)).high
  assert.equal(singleSwing.zone.from, 15, 'A confirmed zone draws back to the swing wick')
  assert.ok(singleSwing.zone.lower > 106 && singleSwing.zone.lower < 110, 'A single wick creates an inward band')
  const merged = zones(zoneRows)
  assert.deepEqual(merged.high, { side: 'high', price: 110, start: 15, zone: { lower: 106, upper: 110, from: 18 } })
  assert.deepEqual(merged.activeZoneSegments.filter(segment => segment.side === 'high'), [{ ...singleSwing, end: 18 }],
    'A newly confirmed wick widens only the future part of the zone')
  const mirroredZone = calculateMarketStructure(mirror(zoneBars), zoned, { allBarsClosed: true }).low
  assert.deepEqual(mirroredZone.zone, { lower: -80, upper: -76, from: 18 }, 'Support zones mirror resistance')
  const beyond = zones([...zoneRows, [103, 96, 100], [104.5, 94, 97], [102, 93, 99]])
  assert.equal(beyond.high.price, 104.5, 'A third wick cannot chain past the original ATR tolerance')
  assert.deepEqual(beyond.replacedTestedLevels, [], 'Untouched replaced zones keep the existing retention policy')

  const widerZoneRows = [...zoneRows.slice(0, 15), [96, 87, 92], [97, 89, 95], [95, 88, 93]]
  assert.equal(zones(widerZoneRows, { ...zoned, zoneTolerancePercent: 100 }).high.price, 97)
  assert.deepEqual(zones(widerZoneRows, { ...zoned, zoneTolerancePercent: 150 }).high.zone,
    { lower: 97, upper: 110, from: 18 }, 'Tolerance above 100% can group wicks more than one ATR apart')

  const crossingRows = [...zoneRows, [110.8, 100, 109], [111, 100, 110.5], [110.8, 99, 110.5]]
  const crossing = zones(crossingRows)
  assert.deepEqual(events(crossing), [['sweep', 19, 15], ['pending', 20, 15], ['confirmed', 21, 15]])
  assert.equal(crossing.broken[0].price, 110, 'A breakout is measured at the outer edge')
  assert.deepEqual(events(zones(crossingRows.map((row, i) => i === 18 ? [109.5, 100, 109] : row))),
    [['pending', 20, 15], ['confirmed', 21, 15]], 'Candles that remain inside a band produce no crossing')
  const threeCloses = { ...zoned, confirmationCloses: 3 }
  assert.deepEqual(zones(crossingRows, threeCloses).pending[0].zone, merged.high.zone,
    'A pivot confirmed during a pending breakout cannot move its edge')
  const fizzled = zones([...crossingRows, [110.7, 100, 109.5]], threeCloses)
  assert.deepEqual(events(fizzled).at(-1), ['failed', 22, 15], 'The failure is recorded at the frozen edge')
  assert.deepEqual(fizzled.high.zone, { lower: 106, upper: 111, from: 22 }, 'A compatible queued pivot merges after the attempt resolves')

  const rejectionSettings = { ...zoned, rejectionMode: 'atr', rejectionWindow: 3 }
  const rejectionRows = [...zoneRows, [105.85, 98, 104], [105, 98, 100]]
  assert.deepEqual(events(zones(rejectionRows, rejectionSettings)), [['rejection', 20, 15]], 'An inside touch needs a later close away')
  assert.deepEqual(events(calculateMarketStructure(fixture(rejectionRows), rejectionSettings)), [],
    'A reversal on the forming candle is hidden until close')
  assert.deepEqual(events(calculateMarketStructure(mirror(fixture(rejectionRows)), rejectionSettings, { allBarsClosed: true }), 'low'),
    [['rejection', 20, 15]], 'The rejection rule mirrors for support')
  assert.deepEqual(events(zones([...rejectionRows.slice(0, -1), [110.2, 98, 100]], rejectionSettings)), [['sweep', 20, 15]],
    'A wick outside the zone cancels the rejection even if the candle reverses')
  assert.deepEqual(events(zones([...rejectionRows.slice(0, -1), [105, 98, 104], [104.5, 97, 99]],
    { ...rejectionSettings, rejectionWindow: 1 })), [], 'A late reversal cannot confirm an expired touch')
  const simple = { ...rejectionSettings, rejectionMode: 'simple' }
  assert.deepEqual(events(zones(rejectionRows, simple)), [], 'Simple mode needs an actual touch rather than an ATR near miss')
  const touchRows = [...zoneRows, [106.1, 98, 104], [106, 98, 105.9]]
  assert.deepEqual(events(zones(touchRows, simple)), [['rejection', 20, 15]], 'Any next close away qualifies after a touch')
  assert.deepEqual(events(zones(touchRows, rejectionSettings)), [], 'The same close is too near for the optional ATR filter')

  const reactivationSettings = { ...simple, reactivateRetestedZones: true }
  const revisitRows = [...crossingRows, [116, 112, 115], [115, 110, 111], [117, 112, 116], [117, 112, 116]]
  const revivedSupport = { side: 'low', price: 106, start: 15, zone: { lower: 106, upper: 110, from: 21 }, reactivatedAt: 24 }
  assert.deepEqual(zones(revisitRows.slice(0, 23), reactivationSettings).reactivatedLevels, [], 'A touch alone leaves an older band retired')
  assert.deepEqual(calculateMarketStructure(fixture(revisitRows.slice(0, 24)), reactivationSettings).reactivatedLevels, [],
    'A forming bounce cannot reactivate the band')
  const revived = zones(revisitRows, reactivationSettings)
  assert.deepEqual(revived.reactivatedLevels, [revivedSupport])
  assert.deepEqual(revived.signals.filter(signal => signal.kind === 'rejection' && signal.time === 24),
    [{ ...revivedSupport, kind: 'rejection', time: 24 }], 'The bounce creates one support rejection on the old bounds')
  assert.deepEqual(revived.broken[0], crossing.broken[0], 'Reactivation preserves the original break')
  assert.deepEqual(marketStructureSegments(revived, reactivationSettings, 25).filter(segment => segment.level.reactivatedAt === 24)
    .map(({ start, end, band }) => [start, end, band]), [[21, 25, revivedSupport.zone]],
  'The active extension begins where the retired band ended and keeps its exact bounds even with grouping')
  assert.equal(marketStructureSegments(revived, { ...reactivationSettings, groupNearbyZones: false }, 25)
    .find(segment => segment.level === revived.broken[0]).end, 21, 'The original resistance keeps its breakout endpoint')
  assert.deepEqual(zones(revisitRows).reactivatedLevels, [], 'Reactivation is opt-in')
  assert.deepEqual(zones(revisitRows, { ...reactivationSettings, rejectionMode: 'off' }).reactivatedLevels, [])
  const nearRevisitRows = [...revisitRows.slice(0, 22), [115, 110.2, 112], [117, 112, 116]]
  assert.deepEqual(zones(nearRevisitRows, reactivationSettings).reactivatedLevels, [])
  assert.deepEqual(zones(nearRevisitRows, { ...reactivationSettings, rejectionMode: 'atr' }).reactivatedLevels, [revivedSupport],
    'ATR mode can confirm a retest just outside the band')
  assert.deepEqual(zones([...revisitRows.slice(0, 22), [115, 105, 105.5], [117, 112, 116]], reactivationSettings).reactivatedLevels, [],
    'A candle that goes through the opposite edge cannot arm the retest')
  const revivedResistance = calculateMarketStructure(mirror(fixture(revisitRows)), reactivationSettings, { allBarsClosed: true })
  assert.deepEqual(revivedResistance.reactivatedLevels, [{ ...revivedSupport, side: 'high', price: -76,
    zone: { lower: -80, upper: -76, from: 21 } }], 'Broken support mirrors into active resistance')
  const revivedBreak = zones([...revisitRows, [116, 105, 105.5], [115, 102, 104]], reactivationSettings)
  assert.deepEqual(revivedBreak.reactivatedLevels, [])
  assert.deepEqual(revivedBreak.signals.filter(signal => signal.reactivatedAt === 24).map(({ kind, time }) => [kind, time]),
    [['rejection', 24], ['pending', 26], ['confirmed', 27]], 'Reactivated zones participate in normal breakout detection')
  const overlappingRows = [...touchRows, [103, 96, 100], [104.5, 94, 97], [102, 93, 99], [109, 97, 104], [105, 98, 101],
    [112, 98, 105], [109, 98, 104], [111.6, 98, 111], [111.7, 98, 111], [113, 98, 112.5], [113.3, 98, 113]]
  const timeGap = 2 * 86400
  const gappedBars = fixture(overlappingRows).map(bar => bar.time > 23 ? { ...bar, time: bar.time + timeGap } : bar)
  const gappedThrough = (length, options = { allBarsClosed: true }) =>
    calculateMarketStructure(gappedBars.slice(0, length), reactivationSettings, options)
  assert.equal(gappedThrough(25, { allBarsClosed: false }).zoneMerges.size, 0, 'A forming candle cannot merge the bands')
  const contained = gappedThrough(25)
  const firstJoin = contained.zoneMerges.get('high:15')
  assert.deepEqual([firstJoin.level.side, firstJoin.level.zone.lower, firstJoin.level.zone.upper], ['high', 106, 110],
    'An overlap entirely within an older resistance becomes part of that resistance')
  assert.equal(firstJoin, contained.zoneMerges.get(`high:${timeGap + 24}`), 'The newly confirmed swing shares its history')
  const beforeWidening = gappedThrough(27, { allBarsClosed: false })
  assert.equal(beforeWidening.reactivatedLevels.find(level => level.side === 'high').price, 110,
    'The old edge stays in force until the wider swing is confirmed')
  const widened = gappedThrough(29)
  const join = widened.zoneMerges.get('high:15')
  const groupedResistance = marketStructureSegments(widened, reactivationSettings, timeGap + 29)
    .filter(segment => segment.level.side === 'high' && segment.band?.upper >= 110)
  assert.deepEqual(groupedResistance.map(({ start, end, band, merged }) => [start, end, band.lower, band.upper, merged]),
    [[15, timeGap + 29, 106, 112, true]], 'The merged band spans the two-day gap once, at the union of the prices')
  assert.deepEqual(widened.signals.filter(signal => signal.side === 'high' && signal.start === 15).map(({ kind, time, price }) => [kind, time, price]),
    [['rejection', 20, 110], ['rejection', timeGap + 25, 110], ['sweep', timeGap + 26, 110]],
    'Original markers retain their time and price, and closes inside the widened band leave it active')
  assert.equal(join.mergedAt, timeGap + 27)
  assert.deepEqual(gappedThrough(31).signals.filter(signal => signal.side === 'high' && signal.start === 15).slice(-2)
    .map(({ kind, time, price }) => [kind, time, price]), [['pending', timeGap + 30, 112], ['confirmed', timeGap + 31, 112]],
  'The merged band has one breakout, measured at the combined outer edge')
  const pendingMergeRows = [...overlappingRows.slice(0, 25), [112, 98, 110.5], [109, 98, 105]]
  assert.ok(zones(pendingMergeRows.slice(0, -1), reactivationSettings).pending.some(level => level.reactivatedAt === 25 && level.price === 110))
  const afterAttempt = zones(pendingMergeRows, reactivationSettings)
  assert.ok(afterAttempt.signals.some(signal => signal.kind === 'failed' && signal.reactivatedAt === 25 && signal.price === 110))
  assert.equal(afterAttempt.zoneMerges.get('high:15').level.price, 112, 'A confirmed overlap can widen the band after a pending break resolves')
  const alreadyActive = zones([...touchRows, [112, 96, 103], [105, 95, 100], [109.9, 96, 104], [105, 96, 101]], reactivationSettings)
  assert.equal(alreadyActive.high, undefined, 'Reactivation absorbs the overlapping resistance that was already active')
  assert.equal(alreadyActive.zoneMerges.get('high:21'), alreadyActive.zoneMerges.get('high:15'))
  assert.deepEqual(alreadyActive.signals.filter(signal => signal.side === 'high' && signal.time === 24 && signal.kind === 'rejection')
    .map(signal => signal.price), [112, 110], 'Both distinct rejection markers survive even on the same candle')
  assert.deepEqual(events(zones([...touchRows.slice(0, -1), [106.05, 98, 106], [105.9, 97, 99]], simple)), [],
    'A close on the edge does not qualify, and a later close cannot use the expired touch')
  assert.deepEqual(events(zones([[10, 5, 7], [15, 6, 10], [12, 7, 10], [15, 8, 14], [14.5, 8, 14]],
    { ...withoutBuffer, rejectionMode: 'simple' })), [['rejection', 5, 2]], 'Simple rejection works before ATR is available')

  const activationRows = [...zoneRows.slice(0, 15), [109, 94, 104], [104, 94, 100], [103, 93, 98]]
  assert.deepEqual(events(zones(activationRows.slice(0, 16), simple)), [], 'The activating candle can only arm a rejection')
  assert.deepEqual(events(zones(activationRows, simple)), [['rejection', 17, 15]])
  assert.deepEqual(events(zones(activationRows, rejectionSettings)), [['rejection', 17, 15]])
  assert.deepEqual(events(calculateMarketStructure(mirror(fixture(activationRows)), simple, { allBarsClosed: true }), 'low'),
    [['rejection', 17, 15]], 'A support touch can also arm a rejection at activation')
  assert.deepEqual(events(zones(activationRows, { ...simple, swingStrength: 2 })), [],
    'A touch before the swing confirmation candle cannot arm a rejection')

  const pressureSettings = { ...withoutBuffer, swingStrength: 5, zoneTolerancePercent: 30 }
  const retestRows = [
    ...Array.from({ length: 24 }, (_, i) => [105, i === 14 ? 90 : 95, 100]),
    [100, 89, 91.7], [100, 89, 91.6], [100, 93, 94], [100, 92.5, 93],
    [100, 88, 91.7], [100, 93, 94], [100, 93, 94], [100, 93, 94],
    [100, 87, 91.7], [105, 93, 101], [104, 93, 100], [103, 93, 99],
  ]
  const retestBars = fixture(retestRows)
  const pressureOptions = { allBarsClosed: true, includeRetestPressure: true }
  const retestResult = calculateMarketStructure(retestBars, pressureSettings, pressureOptions)
  const pressureHistory = retestResult.retestHistory.get('low:15')
  assert.deepEqual(pressureHistory.map(({ time, visits, weakRetests }) => [time, visits, weakRetests]), [
    [25, 1, 0], [28, 1, 1], [29, 2, 1], [32, 2, 2], [33, 3, 2], [36, 3, 0],
  ], 'Adjacent sweep candles are one visit. Two weak visits build pressure and a strong bounce clears it')
  assert.deepEqual(calculateMarketStructure(mirror(retestBars), pressureSettings, pressureOptions).retestHistory.get('high:15'),
    pressureHistory, 'Pressure mirrors for resistance')
  assert.deepEqual(calculateMarketStructure(retestBars.slice(0, 32), pressureSettings,
    { ...pressureOptions, allBarsClosed: false }).retestHistory.get('low:15'), pressureHistory.slice(0, 3),
  'The forming third response candle cannot add pressure')
  const breakDuringRetest = fixture([...retestRows.slice(0, 29), [100, 86, 88], [100, 85, 88], [100, 84, 88]])
  assert.deepEqual(calculateMarketStructure(breakDuringRetest, pressureSettings, pressureOptions).retestHistory.get('low:15'),
    pressureHistory.slice(0, 3), 'A confirmed breakout ends the unfinished bounce check')
  assert.deepEqual(retestResult.signals, calculateMarketStructure(retestBars, pressureSettings, { allBarsClosed: true }).signals,
    'Retest pressure leaves the event stream intact')

  const oneClose = { ...zoned, confirmationCloses: 1, decisiveClosePercent: 50 }
  assert.deepEqual(events(zones([...zoneRows, [111, 100, 110.5]], oneClose)), [],
    'One close barely beyond the zone is insufficient')
  assert.deepEqual(events(zones([...zoneRows, [117, 100, 116]], oneClose)), [['confirmed', 19, 15]],
    'A decisive close confirms on that candle without a pending event')
  assert.deepEqual(events(zones([...zoneRows, [117, 100, 116]], { ...oneClose, atrBufferPercent: 100 })), [],
    'The regular buffer can set a higher threshold than the decisive close')

  const outerRows = [[10, 5, 7], [10, 5, 7], [10, 5, 7], [10, 5, 7], [20, 5, 10],
    [12, 5, 9], [15, 5, 10], [13, 5, 9], [12, 5, 8]]
  const retainOuter = { ...withoutBuffer, keepOuterLevels: true }
  assert.equal(zones(outerRows, retainOuter).high.price, 15)
  assert.deepEqual(zones(outerRows, retainOuter).outerLevels.map(level => level.price), [20])
  const slower = { ...withoutBuffer, secondarySwingStrength: 4 }
  assert.equal(zones(outerRows.slice(0, -1), slower).outerLevels.length, 0)
  assert.equal(zones(outerRows, slower).outerLevels[0]?.price, 20, 'The secondary wick waits for its longer confirmation window')
  assert.equal(zones(outerRows, { ...slower, keepOuterLevels: true }).outerLevels.length, 1, 'A shared wick does not duplicate the outer level')
  const outerBreak = zones([...outerRows, [22, 6, 21], [23, 7, 22]], retainOuter)
  assert.deepEqual(outerBreak.broken.map(level => level.price), [15, 20], 'Local and older outer levels can each emit a breakout')
  const original = zones(outerRows, withoutBuffer)
  assert.ok(original.replacedUntouchedLevels.some(level => level.price === 20))
  assert.ok(!marketStructureSegments(original, withoutBuffer, 9).some(segment => segment.level.price === 20))
  assert.ok(marketStructureSegments(original, { ...withoutBuffer, levelHistory: 'all' }, 9).some(segment => segment.level.price === 20 && segment.faint))
  assert.ok(!marketStructureSegments(outerBreak, { ...retainOuter, levelHistory: 'active' }, 11)
    .some(segment => segment.level.price === 15 || segment.level.price === 20))

  const internalRows = [...outerRows, [21, 6, 16], [19, 7, 17]]
  const breakoutAt = (bars, time, prefs = withoutBuffer, side = 'high', price = 15) => calculateMarketStructure(bars, prefs,
    { allBarsClosed: true, includeBreakoutContext: true }).signals.find(event =>
    event.kind === 'confirmed' && event.time === time && event.side === side && event.price === price)
  const internal = { kind: 'internal', olderLevel: { side: 'high', start: 5, price: 20 } }
  assert.deepEqual(breakoutAt(fixture(internalRows), 11).breakoutContext, internal,
    'An intact retired level supplies context even when older levels are hidden')
  assert.deepEqual(breakoutAt(fixture(internalRows), 11, retainOuter).breakoutContext, internal,
    'A wick through the active older level leaves it eligible if the candle closes back inside')
  assert.deepEqual(breakoutAt(mirror(fixture(internalRows)), 11, withoutBuffer, 'low').breakoutContext,
    { kind: 'internal', olderLevel: { side: 'low', start: 5, price: 10 } })
  const anotherOlder = internalRows.map((row, index) => index === 1 ? [24, 5, 10] : row)
  assert.deepEqual(breakoutAt(fixture(anotherOlder), 11).breakoutContext, internal,
    'The closest separate older level is used when several remain')
  assert.deepEqual(breakoutAt(fixture([...internalRows, [23, 8, 22]]), 11).breakoutContext, internal,
    'A later close through the older level does not rewrite earlier context')
  const bothCrossed = fixture([...outerRows, [22, 6, 21], [23, 7, 22]])
  assert.equal(breakoutAt(bothCrossed, 11, retainOuter).breakoutContext, undefined,
    'A close beyond both levels is no longer heading into intact older resistance')
  assert.deepEqual(breakoutAt(bothCrossed, 11, retainOuter, 'high', 20).breakoutContext, { kind: 'outer' })
  const retestAfterCross = fixture([...outerRows, [22, 6, 21], [17, 7, 14], [18, 5, 16], [17, 5, 16], [20, 5, 19], [20, 5, 19]])
  assert.equal(breakoutAt(retestAfterCross, 15, withoutBuffer, 'high', 18).breakoutContext.olderLevel.price, 22,
    'A retired zone does not come back after a close beyond its edge')

  const successiveRows = [...zoneRows, [111, 100, 110.25], [112, 100, 110.5], [110, 100, 108], [110, 99, 105]]
  const successive = zones(successiveRows)
  const group = marketStructureSegments(successive, zoned, 22)
  const ungrouped = marketStructureSegments(successive, { ...zoned, groupNearbyZones: false }, 22)
  const resistanceBands = group.filter(segment => segment.level.side === 'high' && segment.band)
  assert.equal(resistanceBands.length, 1, 'Nearby episodes and their earlier steps draw as a single rectangle')
  assert.deepEqual([resistanceBands[0].start, resistanceBands[0].end, resistanceBands[0].band], [15, 22, { lower: 106, upper: 112 }])
  assert.ok(!ungrouped.some(segment => segment.band?.lower === 106 && segment.band.upper === 112))
  assert.deepEqual(events(successive), [['pending', 19, 15], ['confirmed', 20, 15], ['invalidated', 21, 15]],
    'Grouping leaves the earlier confirmed event on its original level and candle')

  const trendlineSettings = { ...withoutBuffer, showAutoTrendlines: true }
  const trendBars = fixture([
    [20, 5, 10], [20, 2, 10], [20, 6, 10], [20, 4, 10], [20, 8, 10],
    [20, 6, 10], [20, 6.5, 11], [20, 7, 7], [20, 8, 8], [20, 10, 11],
  ])
  const support = { side: 'low', startIndex: 1, startPrice: 2, endIndex: 8, endPrice: 9, broken: false }
  const brokenSupport = { ...support, broken: true }
  assert.deepEqual(calculateMarketStructure(trendBars, withoutBuffer).trendlines, [], 'Trendlines are opt-in')
  assert.deepEqual(calculateMarketStructure(trendBars.slice(0, 5), trendlineSettings).trendlines, [],
    'A second pivot confirmed only by the live candle cannot anchor a trendline')
  assert.deepEqual(calculateMarketStructure(trendBars.slice(0, 9), trendlineSettings).trendlines, [support],
    'The first crossing and a live second crossing keep the trendline active')
  assert.deepEqual(calculateMarketStructure(trendBars, trendlineSettings).trendlines, [brokenSupport],
    'A confirmed break pins the endpoint to the confirming candle')
  assert.deepEqual(calculateMarketStructure(mirror(trendBars), trendlineSettings).trendlines, [
    { ...brokenSupport, side: 'high', startPrice: 28, endPrice: 21 },
  ], 'Falling resistance mirrors rising support')
  const crossedAnchors = fixture([
    [20, 5, 10], [20, 2, 10], [20, 3.5, 3.5], [20, 11, 12], [20, 12, 13],
    [20, 10, 13], [20, 13, 14], [20, 14, 15],
  ])
  assert.deepEqual(calculateMarketStructure(crossedAnchors, trendlineSettings).trendlines, [],
    'A line that cuts through a close between its anchors is rejected')
  const competingSupport = [
    ...trendBars.slice(0, 6), ...fixture([[20, 10, 11], [20, 7, 11], [20, 10, 11], [20, 10, 11]])
      .map((bar, index) => ({ ...bar, time: 7 + index })),
  ]
  assert.deepEqual(calculateMarketStructure(competingSupport, trendlineSettings).trendlines, [
    { ...support, endIndex: 9, endPrice: 10 },
  ], 'A third confirmed touch outranks a wider two-touch line, even after a wick sweep')
  const historySettings = { ...trendlineSettings, showHistoricalTrendlines: true }
  const afterBreak = calculateMarketStructure(trendBars, historySettings)
  assert.deepEqual(afterBreak.trendlines, [], 'A broken line is not drawn again as a current line')
  assert.deepEqual(afterBreak.historicalTrendlines, [brokenSupport], 'Collinear anchors share one historical trendline')
  assert.deepEqual(calculateMarketStructure(trendBars.slice(0, 9), historySettings).historicalTrendlines, [],
    'A live close cannot retire an active trendline')
  const oldTrendBars = [...trendBars, ...Array.from({ length: 520 }, (_, index) => ({
    ...trendBars.at(-1), time: trendBars.length + index + 1,
  }))]
  assert.deepEqual(calculateMarketStructure(oldTrendBars, trendlineSettings).trendlines, [],
    'The current window excludes old trendlines')
  assert.deepEqual(calculateMarketStructure(oldTrendBars, historySettings).historicalTrendlines, [brokenSupport],
    'Replay retains lines older than the current detection window')
  assert.deepEqual(calculateMarketStructure(oldTrendBars, { ...historySettings, showAutoTrendlines: false }).historicalTrendlines, [],
    'Historical trendlines require Auto Trendlines')
  const replacedTrend = fixture([
    [20, 5, 10], [20, 2, 10], [20, 6, 10], [20, 4, 10], [20, 8, 10],
    [20, 5, 10], [20, 9, 11], [20, 6, 11], [20, 10, 11], [20, 10, 11],
  ])
  const afterReplacement = calculateMarketStructure(replacedTrend, historySettings)
  assert.deepEqual(afterReplacement.historicalTrendlines, [
    { ...support, endIndex: 6, endPrice: 7 },
    { ...support, endIndex: 8, endPrice: 7.25 },
  ], 'Superseded lines end at the candle that confirmed their replacement')
  assert.deepEqual(afterReplacement.trendlines, calculateMarketStructure(replacedTrend, trendlineSettings).trendlines,
    'Replay and the current-only calculation select the same active line')

  const majorSettings = { ...historySettings, showMinorTrendlines: false }
  assert.deepEqual(calculateMarketStructure(trendBars, majorSettings).historicalTrendlines, [],
    'Clustered touches do not form a major line')
  const majorBars = fixture(Array.from({ length: 17 }, (_, index) => {
    const low = { 1: 10, 5: 12, 9: 14, 14: 15.5, 15: 15.75 }[index] ?? 25
    return [40, low, index === 14 || index === 15 ? low : 30]
  }))
  assert.deepEqual(calculateMarketStructure(majorBars.slice(0, 11), majorSettings).trendlines, [],
    'The third touch must be confirmed by a closed candle')
  assert.deepEqual(calculateMarketStructure(majorBars, majorSettings).historicalTrendlines, [
    { side: 'low', startIndex: 1, startPrice: 10, endIndex: 15, endPrice: 17, broken: true },
  ], 'A retired major line ends at its confirmed break')
  const wideSwings = fixture(Array.from({ length: 1312 }, (_, index) => [40, { 210: 10, 610: 12, 1010: 14 }[index] ?? 25, 30]))
  const wideStrength = { ...majorSettings, swingStrength: 200, showHistoricalTrendlines: false }
  const liveSwings = wideSwings.slice(0, 1212)
  assert.deepEqual(calculateMarketStructure(liveSwings, wideStrength).trendlines, [], 'The default window expires the first anchor before confirmation')
  const extendedLookback = { ...wideStrength, trendlineLookback: 1100 }
  const wideMajor = calculateMarketStructure(liveSwings, extendedLookback).trendlines
  assert.deepEqual(wideMajor, [
    { side: 'low', startIndex: 210, startPrice: 10, endIndex: 1211, endPrice: 10 + (2 / 400) * 1001, broken: false },
  ], 'A longer window confirms a major line at swing strength 200')
  const minorHistory = calculateMarketStructure(majorBars, { ...historySettings, showMajorTrendlines: false }).historicalTrendlines
  assert.ok(minorHistory.length > 0)
  assert.ok(!minorHistory.some(line => line.broken && line.endIndex === 15 && line.endPrice === 17),
    'Minor history excludes the same major break when a later anchor pair describes it')
  const challengerPivots = [[1, 10], [5, 12], [9, 14], [13, 28], [21, 40], [25, 46]]
    .map(([index, price]) => ({ index, confirmedAt: index + 1, price }))
  const challenge = length => calculateTrendlines(
    Array.from({ length }, () => ({ close: 100 })), 'low',
    challengerPivots.filter(pivot => pivot.confirmedAt < length - 1), 2, () => 0, () => 0,
    { includeHistory: true, showMajor: true, showMinor: false, touchSpacing: 4, lookback: 500 },
  )
  assert.equal(challenge(25).current.endPrice, 21.5, 'A wider equally confirmed major line cannot displace the active line')
  assert.equal(challenge(28).current.endPrice, 49, 'A challenger with more spaced touches replaces the active line')
  assert.deepEqual(challenge(28).history.map(line => line.endIndex), [26], 'The old major retires on the qualifying close')

  assert.deepEqual(readMarketStructurePreferences(), defaults)
  const legacyKey = 'fyodor.indicators.market-structure.v1'
  const currentKey = 'fyodor.indicators.market-structure.v2'
  dom.localStorage.setItem(legacyKey, '{"breakBy":"close","enabled":true,"swingStrength":12}')
  assert.deepEqual(readMarketStructurePreferences(), { ...defaults, enabled: true, swingStrength: 12 })
  dom.localStorage.setItem(currentKey, '{"breakBy":"wick","enabled":true,"confirmationCloses":3}')
  assert.deepEqual(readMarketStructurePreferences(), { ...defaults, enabled: true, confirmationCloses: 3 })
  dom.localStorage.setItem(currentKey, '{"rejectionTouchPercent":15,"rejectionMovePercent":70,"rejectionWindow":2}')
  assert.deepEqual(readMarketStructurePreferences(), {
    ...defaults, rejectionMode: 'atr', rejectionTouchPercent: 15, rejectionMovePercent: 70, rejectionWindow: 2,
  }, 'Custom ATR rejection settings select the ATR mode during migration')
  dom.localStorage.setItem(currentKey, '{"showLabels":false,"markerColors":{"sweep":"#123456","confirmed":"bad"}}')
  assert.deepEqual(readMarketStructurePreferences(), {
    ...defaults, showMarkers: false, markerColors: { ...defaults.markerColors, sweep: '#123456' },
  })
  assert.equal(defaults.showUnbroken, true)
  dom.localStorage.setItem(currentKey, '{"extendLines":true}')
  assert.equal(readMarketStructurePreferences().reactivateRetestedZones, false, 'The old display toggle cannot silently enable signals')
  const savedSettings = { ...extendedLookback, failureWindow: 0, showUnbroken: false, reactivateRetestedZones: true, showDashedLines: false, showSolidLines: false,
    confirmationCloses: 1, decisiveClosePercent: 60, rejectionMode: 'atr', rejectionWindow: 2, secondarySwingStrength: 70, keepOuterLevels: true,
    levelHistory: 'all', groupNearbyZones: false, zoneTolerancePercent: 300,
  }
  saveMarketStructurePreferences(savedSettings)
  assert.deepEqual(readMarketStructurePreferences(), savedSettings)
  dom.localStorage.setItem(currentKey, '{"swingStrength":201,"trendlineLookback":20100,"highColor":"red","lineWidth":0,"atrBufferPercent":101,"zoneTolerancePercent":301,"confirmationCloses":0,"failureWindow":6}')
  assert.deepEqual(readMarketStructurePreferences(), defaults)

  let attached
  let updates = 0
  let hover
  const container = dom.document.createElement('div')
  let visibleRange = { from: 3, to: 8 }
  let candleSpacing = 10
  const scale = { getVisibleRange: () => visibleRange, timeToCoordinate: time => time * candleSpacing }
  const chart = {
    timeScale: () => scale,
    chartElement: () => container,
    options: () => ({ localization: { timeFormatter: time => `Candle ${time}` } }),
    priceScale: () => ({ width: () => 0 }),
    paneSize: () => ({ height: 200 }),
    subscribeCrosshairMove(callback) { hover = callback },
    unsubscribeCrosshairMove(callback) { assert.equal(hover, callback); hover = undefined },
  }
  let priceOrigin = 100
  const series = {
    attachPrimitive(primitive) {
      attached = primitive
      primitive.attached({ requestUpdate: () => { updates++ } })
    },
    detachPrimitive(primitive) {
      assert.equal(primitive, attached)
      attached = undefined
    },
    priceToCoordinate: price => priceOrigin - price,
    priceFormatter: () => ({ format: price => String(price) }),
  }
  const overlay = createMarketStructureOverlay(chart, series)
  overlay.sync(sequence, withoutBuffer)
  assert.equal(updates, 1)
  let dash = []
  const strokes = []
  const dots = []
  const fills = []
  const outlines = []
  const colors = defaults.markerColors
  const context = {
    save() {}, restore() {}, beginPath() {},
    moveTo(x, y) { this.start = [x, y] },
    lineTo(x, y) { this.end = [x, y] },
    setLineDash(next) { dash = next },
    stroke() { strokes.push([this.start, this.end, this.strokeStyle, dash]) },
    fillRect(...rect) { fills.push([...rect, this.fillStyle, this.globalAlpha]) },
    strokeRect(...rect) { outlines.push([...rect, this.strokeStyle, dash]) },
    arc(x, y) { this.center = [x, y] },
    fill() { dots.push([...this.center, this.fillStyle]) },
  }
  const drawOverlay = (width = 200) => {
    dots.length = 0
    attached.paneViews()[0].renderer().draw({
      useMediaCoordinateSpace: draw => draw({ context, mediaSize: { width, height: 200 } }),
    })
  }
  drawOverlay()
  assert.deepEqual(strokes, [
    [[50, 83], [70, 83], settings.highColor, [4, 3]],
    [[20, 85], [60, 85], settings.highColor, []],
  ])
  const breakoutDots = [[40, 85, colors.sweep], [50, 85, colors.pending], [60, 85, colors.confirmed]]
  assert.deepEqual(dots, breakoutDots, 'Each event retains its own marker, candle, and color')
  const replayPrefix = sequence.slice(0, -1)
  overlay.sync(replayPrefix, withoutBuffer)
  drawOverlay()
  assert.deepEqual(dots, [[40, 85, colors.sweep], [50, 85, colors.pending]])
  overlay.sync(replayPrefix, withoutBuffer, true)
  drawOverlay()
  assert.deepEqual(dots, breakoutDots, 'A completed Replay candle confirms immediately and keeps earlier events')
  overlay.sync(sequence, withoutBuffer)
  strokes.length = 0
  overlay.sync(sequence, { ...withoutBuffer, showDashedLines: false })
  drawOverlay()
  assert.deepEqual(strokes, [[[20, 85], [60, 85], settings.highColor, []]], 'Hiding dashed lines keeps confirmed lines')
  assert.deepEqual(dots, breakoutDots, 'Line visibility is independent of markers')
  strokes.length = 0
  overlay.sync(sequence, { ...withoutBuffer, showSolidLines: false })
  drawOverlay()
  assert.deepEqual(strokes, [[[50, 83], [70, 83], settings.highColor, [4, 3]]], 'Hiding solid lines keeps dashed levels')
  strokes.length = 0
  overlay.sync(sequence, { ...withoutBuffer, markerColors: { ...colors, sweep: '#123456' } })
  drawOverlay()
  assert.deepEqual(strokes.at(-1), [[20, 85], [60, 85], settings.highColor, []], 'A marker color change preserves the historical endpoint')
  assert.deepEqual(dots, [[40, 85, '#123456'], ...breakoutDots.slice(1)])
  overlay.sync(rapidFailure, withoutBuffer)
  drawOverlay()
  assert.deepEqual(dots, [...breakoutDots, [70, 85, colors.failed]], 'Quick failure gets its own marker on the failure candle')
  const tooltip = container.querySelector('[role="tooltip"]')
  hover({ paneIndex: 0, point: { x: 70, y: 85 } })
  assert.equal(tooltip.querySelector('[aria-current="true"]').textContent, 'Candle 7 · Failed breakout')
  assert.deepEqual([...tooltip.querySelectorAll('li')].slice(-2).map(row => row.textContent), [
    'Candle 6 · Breakout confirmed', 'Candle 7 · Failed breakout',
  ])
  strokes.length = 0
  overlay.sync(sequence.slice(0, 4), withoutBuffer)
  drawOverlay()
  assert.deepEqual(strokes, [[[20, 85], [40, 85], settings.highColor, [4, 3]]], 'An active level is dashed before its first test')
  const hideUntouched = { ...withoutBuffer, showUnbroken: false }
  strokes.length = 0
  overlay.sync(sequence.slice(0, 4), hideUntouched)
  drawOverlay()
  assert.deepEqual(strokes, [], 'Untouched levels can be hidden')
  overlay.sync(sequence.slice(0, 5), hideUntouched)
  drawOverlay()
  assert.deepEqual(strokes, [[[20, 85], [50, 85], settings.highColor, [4, 3]]], 'A sweep leaves the active dashed line in place')
  strokes.length = 0
  overlay.sync(sweptAndReplaced, hideUntouched)
  drawOverlay()
  assert.deepEqual(strokes, [[[20, 85], [60, 85], settings.highColor, [4, 3]]], 'A retired swept line ends at replacement')
  assert.deepEqual(dots, [[40, 85, colors.sweep], [50, 85, colors.sweep], [60, 85, colors.sweep]],
    'Repeated sweeps have one marker per event candle')
  strokes.length = 0
  overlay.sync(sweptAndReplaced, { ...hideUntouched, reactivateRetestedZones: true })
  drawOverlay()
  assert.deepEqual(strokes, [[[20, 85], [60, 85], settings.highColor, [4, 3]]], 'Reactivation does not extend a retired line without a retest')
  strokes.length = 0
  const repeated = fixture([[10, 5, 7], [15, 6, 10], [12, 7, 10], [16, 8, 14], [17, 8.5, 14.5], [18, 9, 16], [17, 10, 15.5], [14, 11, 13]])
  overlay.sync(repeated.slice(0, -1), hideUntouched)
  drawOverlay()
  assert.deepEqual(strokes, [[[20, 85], [70, 85], settings.highColor, [4, 3]]], 'A pending level is visible even with unbroken levels hidden')
  assert.deepEqual(dots, [[40, 85, colors.sweep], [50, 85, colors.sweep], [60, 85, colors.pending]])
  hover({ paneIndex: 0, point: { x: 40, y: 85 } })
  assert.equal(tooltip.hidden, false)
  assert.match(tooltip.textContent, /2 sweeps/)
  assert.deepEqual([...tooltip.querySelectorAll('li')].map(row => row.textContent), [
    'Candle 4 · Sweep', 'Candle 5 · Sweep', 'Candle 6 · Pending',
  ])
  hover({ paneIndex: 1, point: { x: 40, y: 85 } })
  assert.equal(tooltip.hidden, true)
  overlay.sync(failed, withoutBuffer)
  drawOverlay()
  assert.deepEqual(dots, [[40, 85, colors.sweep], [50, 85, colors.pending], [60, 85, colors.failed]])
  hover({ paneIndex: 0, point: { x: 40, y: 85 } })
  assert.match(tooltip.textContent, /Candle 6 · Failed breakout/)
  strokes.length = 0
  const failedWithoutSweep = fixture([[10, 5, 7], [15, 6, 10], [12, 7, 10], [16, 8, 15.5], [12, 9, 14], [11, 10, 10]])
  overlay.sync(failedWithoutSweep, hideUntouched)
  drawOverlay()
  assert.deepEqual(dots, [[40, 85, colors.pending], [50, 85, colors.failed]])
  assert.deepEqual(strokes, [[[20, 85], [50, 85], settings.highColor, [4, 3]]], 'A failed attempt keeps its level line even without a sweep')
  hover({ paneIndex: 0, point: { x: 50, y: 85 } })
  assert.equal(tooltip.hidden, false)
  assert.match(tooltip.textContent, /Candle 5 · Failed breakout/)
  strokes.length = 0
  overlay.sync(sequence, { ...withoutBuffer, showMarkers: false })
  drawOverlay()
  assert.deepEqual(dots, [])
  assert.equal(strokes.length, 2, 'The marker toggle preserves level lines')
  assert.match(tooltip.textContent, /1 sweep visit/, 'The tested level keeps its tooltip when markers are hidden')
  assert.equal(tooltip.querySelector('ul'), null, 'The line hover shows level context without marker history')
  const trendlineOnly = { ...trendlineSettings, showDashedLines: false, showSolidLines: false }
  const activeTrendBars = trendBars.slice(0, 9)
  strokes.length = 0
  overlay.sync(activeTrendBars, { ...trendlineOnly, showAutoTrendlines: false })
  drawOverlay()
  assert.deepEqual(strokes, [])
  overlay.sync(activeTrendBars, trendlineOnly)
  drawOverlay()
  assert.deepEqual(strokes, [[[20, 98], [90, 91], settings.lowColor, [8, 4]]], 'Toggling on draws the active diagonal immediately')
  strokes.length = 0
  overlay.sync(trendBars, trendlineOnly)
  drawOverlay()
  assert.deepEqual(strokes, [[[20, 98], [90, 91], settings.lowColor, []]], 'Broken trendlines stop extending')
  strokes.length = 0
  overlay.sync(oldTrendBars, trendlineOnly)
  drawOverlay()
  assert.deepEqual(strokes, [])
  overlay.sync(oldTrendBars, { ...trendlineOnly, showHistoricalTrendlines: true })
  drawOverlay()
  assert.deepEqual(strokes, [[[20, 98], [90, 91], settings.lowColor, []]], 'Toggling history draws old segments immediately')
  strokes.length = 0
  overlay.sync(oldTrendBars, { ...trendlineOnly, showHistoricalTrendlines: true, showMinorTrendlines: false })
  drawOverlay()
  assert.deepEqual(strokes, [], 'Turning Minor off removes clustered historical lines on the same candle snapshot')
  overlay.sync(oldTrendBars, { ...trendlineOnly, showHistoricalTrendlines: true })
  visibleRange = { from: 510, to: 520 }
  drawOverlay()
  assert.deepEqual(strokes, [], 'The current viewport skips expired historical segments')
  visibleRange = { from: 3, to: 8 }
  overlay.sync(oldTrendBars, trendlineOnly)
  drawOverlay()
  assert.deepEqual(strokes, [], 'Turning history back off hides old segments')
  visibleRange = { from: 211, to: 250 }
  const wideHistory = { ...trendlineOnly, ...wideStrength, showDashedLines: false, showSolidLines: false, showMarkers: false, showHistoricalTrendlines: true }
  overlay.sync(wideSwings, wideHistory)
  drawOverlay()
  assert.deepEqual(strokes, [])
  overlay.sync(wideSwings, { ...wideHistory, trendlineLookback: 1100 })
  drawOverlay()
  assert.deepEqual(strokes, [[[2110, 90], [13110, 84.5], settings.lowColor, [8, 4]]],
    'Changing only the lookback redraws the visible start of a long historical line')
  visibleRange = { from: 15, to: 21 }
  priceOrigin = 150
  const outlineBars = fixture(crossingRows)
  overlay.sync(outlineBars, { ...zoned, groupNearbyZones: false }, true)
  drawOverlay()
  assert.deepEqual(fills.find(fill => fill[0] === 180 && fill[1] === 40), [180, 40, 30, 4, settings.highColor, 0.18])
  assert.deepEqual(outlines.find(outline => outline[0] === 180 && outline[1] === 40), [180, 40, 30, 4, settings.highColor, []])
  assert.ok(fills.some(fill => fill[0] === 150 && fill[2] === 10 && fill[5] === 0.04),
    'The faint band connects the wick to activation')
  assert.ok(outlines.some(outline => outline[0] === 160 && outline[2] === 20),
    'The active part ends when it resizes')
  hover({ paneIndex: 0, point: { x: 190, y: 40 } })
  assert.match(tooltip.textContent, /Resistance zone · 106–110/)
  fills.length = 0
  outlines.length = 0
  overlay.sync(outlineBars, zoned, true)
  drawOverlay()
  assert.deepEqual(outlines.filter(outline => outline[4] === settings.highColor), [
    [150, 40, 10, 110 - singleSwing.zone.lower, settings.highColor, [4, 3]],
    [160, 39, 50, 5, settings.highColor, [4, 3]],
  ])
  assert.deepEqual(dots.filter(dot => dot[2] === colors.sweep && dot[1] === 40), [[190, 40, colors.sweep]],
    'Grouping does not move the sweep marker')
  overlay.sync(marginal, settings)
  drawOverlay()
  assert.ok(dots.some(([x, y, color]) => x === 180 && y === 138 && color === colors.reclaim), 'Reclaim appears on its own candle')
  overlay.sync(fixture(rejectionRows), rejectionSettings, true)
  drawOverlay()
  assert.ok(dots.some(([x, y, color]) => x === 200 && y === 40 && color === colors.rejection), 'Rejection appears on its confirmation candle')

  visibleRange = { from: 15, to: 25 }
  const revisitBars = fixture(revisitRows)
  overlay.sync(revisitBars, { ...reactivationSettings, levelHistory: 'active', reactivateRetestedZones: false }, true)
  drawOverlay(250)
  assert.ok(!dots.some(([x, y, color]) => x === 240 && y === 44 && color === colors.rejection))
  overlay.sync(revisitBars, { ...reactivationSettings, levelHistory: 'active' }, true)
  drawOverlay(250)
  assert.ok(dots.some(([x, y, color]) => x === 240 && y === 44 && color === colors.rejection),
    'The reactivated level marker is visible with active-only history')
  hover({ paneIndex: 0, point: { x: 240, y: 44 } })
  assert.match(tooltip.textContent, /Support zone · 106–110.*Reactivated Candle 24/)
  visibleRange = { from: 15, to: 29 }
  outlines.length = 0
  overlay.sync(fixture(overlappingRows.slice(0, 29)), { ...reactivationSettings, levelHistory: 'active' }, true)
  drawOverlay(300)
  assert.deepEqual(outlines.filter(outline => outline[4] === settings.highColor),
    [[150, 38, 140, 6, settings.highColor, [4, 3]]], 'An active merged zone renders as one continuous band')
  assert.deepEqual(dots.filter(([x, , color]) => color === colors.rejection && [200, 250].includes(x)),
    [[200, 40, colors.rejection], [250, 40, colors.rejection]], 'Older markers count as part of the active merged band')
  hover({ paneIndex: 0, point: { x: 200, y: 40 } })
  assert.match(tooltip.textContent, /Resistance zone · 106–112.*Merged Candle 27/)
  assert.deepEqual([...tooltip.querySelectorAll('li')].map(row => row.textContent),
    ['Candle 20 · Level rejection · 106–110', 'Candle 25 · Level rejection · 106–110', 'Candle 26 · Sweep · 106–110'])
  assert.match(tooltip.querySelector('[aria-current]').textContent, /Candle 20/)
  hover({ paneIndex: 0, point: { x: 250, y: 40 } })
  assert.match(tooltip.querySelector('[aria-current]').textContent, /Candle 25/)
  hover({ paneIndex: 0, point: { x: 220, y: 41 } })
  assert.equal(tooltip.querySelectorAll('li').length, 3, 'Hovering between the markers shows the shared history')
  visibleRange = { from: 15, to: 21 }

  const activationBars = fixture(activationRows)
  overlay.sync(activationBars, { ...simple, swingStrength: 2 }, true)
  drawOverlay()
  const hoverActivation = time => hover({ paneIndex: 0, time, point: { x: time * candleSpacing, y: 41 },
    seriesData: new Map([[series, activationBars[time - 1]]]) })
  hoverActivation(16)
  assert.match(tooltip.textContent, /Confirmed Candle 17.*Touch before zone activation/)
  hoverActivation(17)
  assert.doesNotMatch(tooltip.textContent, /before zone activation/)

  priceOrigin = 100
  visibleRange = { from: 4, to: 16 }
  const longHistory = fixture([[10, 5, 7], [15, 6, 10], [12, 7, 10],
    ...Array.from({ length: 13 }, (_, index) => [16, 8, index % 2 === 0 ? 15.5 : 14])])
  overlay.sync(longHistory, withoutBuffer, true)
  drawOverlay()
  assert.deepEqual(dots, Array.from({ length: 13 }, (_, index) => [
    (index + 4) * 10, 85, index % 2 === 0 ? colors.pending : colors.failed,
  ]), 'Every event stays visible even when the tooltip history needs truncation')
  hover({ paneIndex: 0, point: { x: 40, y: 85 } })
  assert.equal(tooltip.querySelector('[aria-current="true"]').textContent, 'Candle 4 · Pending')
  assert.match(tooltip.textContent, /3 later events/)
  hover({ paneIndex: 0, point: { x: 160, y: 85 } })
  assert.equal(tooltip.querySelector('[aria-current="true"]').textContent, 'Candle 16 · Pending')
  assert.match(tooltip.textContent, /3 earlier events/)

  candleSpacing = 4
  strokes.length = 0
  drawOverlay()
  assert.deepEqual(dots.map(dot => dot[0]), Array.from({ length: 13 }, (_, index) => (index + 4) * 4),
    'Crowded dots keep their exact candle coordinates')
  assert.deepEqual(dots[1], [20, 77, colors.failed])
  assert.ok(strokes.some(([start, end]) => start[0] === 20 && start[1] === 85 && end[0] === 20 && end[1] === 77),
    'A vertically offset marker remains connected to its level')
  hover({ paneIndex: 0, point: { x: 20, y: 77 } })
  assert.equal(tooltip.querySelector('[aria-current="true"]').textContent, 'Candle 5 · Failed breakout')

  candleSpacing = 8
  visibleRange = { from: 4, to: 12 }
  overlay.sync(mirror(fixture(internalRows)), withoutBuffer, true)
  drawOverlay()
  hover({ paneIndex: 0, point: { x: 88, y: 85 } })
  assert.equal(tooltip.querySelector('[aria-current="true"]').textContent, 'Candle 11 · Internal break · Older support below 10')
  visibleRange = { from: 15, to: 21 }
  const internalZoneRows = [...Array.from({ length: 14 }, () => [10, 5, 7]), ...internalRows.slice(4)]
  const internalZoneBars = fixture(internalZoneRows)
  const olderBand = breakoutAt(internalZoneBars, 21, zoned).breakoutContext.olderLevel.zone
  overlay.sync(internalZoneBars, zoned, true)
  drawOverlay()
  hover({ paneIndex: 0, point: { x: 168, y: 85 } })
  assert.equal(tooltip.querySelector('[aria-current="true"]').textContent,
    `Candle 21 · Internal break · Older resistance above ${olderBand.lower}–${olderBand.upper}`)

  candleSpacing = 4
  visibleRange = { from: 20, to: 36 }
  overlay.sync(retestBars, { ...pressureSettings, showMarkers: false, groupNearbyZones: false }, true)
  drawOverlay()
  const retestedSupport = retestResult.low
  const supportY = priceOrigin - (retestedSupport.zone.lower + retestedSupport.zone.upper) / 2
  const hoverRetest = (time, y = supportY) => hover({ paneIndex: 0, time, point: { x: time * candleSpacing, y } })
  hoverRetest(31)
  assert.match(tooltip.textContent, /2 sweep visits · 1 weak retest/)
  assert.doesNotMatch(tooltip.textContent, /Under pressure/)
  hoverRetest(32)
  assert.match(tooltip.textContent, /Under pressure · 2 weak retests/)
  hoverRetest(36)
  assert.match(tooltip.textContent, /3 sweep visits/)
  assert.doesNotMatch(tooltip.textContent, /Under pressure/)
  overlay.sync(retestBars, pressureSettings, true)
  drawOverlay()
  const firstSweepDot = dots.find(([x, , color]) => x === 25 * candleSpacing && color === colors.sweep)
  hoverRetest(25, firstSweepDot[1])
  assert.match(tooltip.textContent, /1 sweep visit/)
  assert.doesNotMatch(tooltip.textContent, /weak retest/)
  overlay.sync(retestBars, { ...pressureSettings, showMarkers: false, zoneTolerancePercent: 0 }, true)
  drawOverlay()
  hoverRetest(32, priceOrigin - retestedSupport.price)
  assert.match(tooltip.textContent, /Under pressure · 2 weak retests/, 'The single-price level also has a retest tooltip')

  overlay.destroy()
  assert.equal(attached, undefined)
  assert.equal(hover, undefined)
  assert.equal(container.childElementCount, 0)
  console.log('✓ Market Structure: level lines, configurable color markers, hover history and settings migration')
} finally {
  await server.close()
  await dom.happyDOM.close()
  delete globalThis.window
}
