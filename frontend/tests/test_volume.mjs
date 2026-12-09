import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { Window } from 'happy-dom'

const dom = new Window({ url: 'http://localhost:5173' })
const server = await createServer({ root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), server: { middlewareMode: true, hmr: false } })
const globals = { window: dom, document: dom.document, navigator: dom.navigator }
const previousGlobals = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`)
const candle = (utc, ticks = 100, high = 2) => ({ time: utc / 1000, open: 1, high, low: 0, close: 1.5, tickVolume: ticks })
try {
  const { createVolumeCalculator } = await server.ssrLoadModule('./src/market-data/indicators/volume/volume-calculation.ts')
  const { defaultVolumePreferences, readVolumePreferences, saveVolumePreferences } = await server.ssrLoadModule('./src/market-data/indicators/volume/volume-preferences.ts')
  const { applyProfileSensitivity, buildTickProfile, calculateProfileValueArea, defaultProfileSensitivity, mergeTickLevels, movingProfileWindow, profileCandleWindow } = await server.ssrLoadModule('./src/market-data/indicators/volume-profile/volume-profile.ts')
  const { defaultVolumeProfilePreferences, readVolumeProfilePreferences, saveVolumeProfilePreferences } = await server.ssrLoadModule('./src/market-data/indicators/volume-profile/volume-profile-preferences.ts')
  const { createVolumeProfileOverlay } = await server.ssrLoadModule('./src/market-data/indicators/volume-profile/volume-profile-overlay.ts')
  const { createVolumeProfileTooltip } = await server.ssrLoadModule('./src/market-data/indicators/volume-profile/volume-profile-tooltip.ts')
  const { crossesProfileBand, profileBandAt, profileLevelContext, readProfileMonitors } = await server.ssrLoadModule('./src/market-data/indicators/volume-profile/volume-profile-alerts.ts')
  const initial = { low: 1.101, high: 1.102, count: 100, node: 'POC' }
  assert.equal(crossesProfileBand(initial, 1.1, 1.1025), true)
  assert.equal(crossesProfileBand(initial, 1.101, 1.1015), false)
  assert.equal(profileBandAt([initial], 1.101), initial)
  assert.equal(profileBandAt([initial], 1.102), undefined)
  const bands = [initial, { low: 1.103, high: 1.1049, count: 40, node: 'HVN' },
    { low: 1.1052, high: 1.1053, count: 3, node: 'LVN' }, { low: 1.106, high: 1.107, count: 2, node: 'LVN' }]
  const nearest = profileLevelContext(bands, 1.105, 5)
  assert.equal(nearest.nearest.label, 'HVN below', 'The closest edge wins even when another band has a closer center')
  assert.equal(nearest.hvn.distance, '0.000100 away')
  assert.equal(nearest.lvn.range, '1.105200–1.105300')
  const inside = profileLevelContext(bands, 1.104, 5)
  assert.equal(inside.inside, 'HVN')
  assert.equal(inside.nearest.label, 'LVN above', 'Nearest level excludes the band containing the bid')
  assert.equal(inside.hvn.distance, 'Inside')
  assert.equal(profileLevelContext(bands, 1.1049, 5).nearest.distance, 'At edge')
  assert.equal(profileLevelContext(bands, undefined, 5), undefined)
  dom.localStorage.setItem('fyodor.volume-profile-alerts.v1', JSON.stringify([
    { id: 'auto', broker: 'Demo', symbol: 'EURUSD', node: 'POC', lookbackMinutes: 1500, trigger: 'both', armed: true, repeat: false, sent: [] },
    { id: 'fixed', broker: 'Demo', symbol: 'GBPUSD', node: 'POC', lookbackMinutes: 1500, trigger: 'touch', armed: true, repeat: false, sent: [], fixed: { from: 1, to: 2 } },
  ]))
  assert.deepEqual(readProfileMonitors(), [{ broker: 'Demo', symbol: 'EURUSD', timeframe: 'H1', lookbackMinutes: 1500, nodes: ['POC'], pocChanges: true }])
  const { replaceRecentBars } = await server.ssrLoadModule('./src/market-data/mt5-feed/market-snapshots.ts')
  const { utcToChartClock } = await server.ssrLoadModule('./src/appearance/time-display/chart-clock.ts')
  const clock = { brokerId: null, brokerOffsetSeconds: 0 }, p = { ...defaultVolumePreferences, lookback: 5, minimumSamples: 3, averageLength: 3 }
  const begin = Date.UTC(2026, 8, 1)
  const dates = Array.from({ length: 30 }, (_, i) => begin + i * 86400000).filter(at => ![0,6].includes(new Date(at).getUTCDay())).slice(0,12)
  const bars = dates.flatMap((at, day) => [candle(at + 8 * 3600000, (day + 1) * 100), candle(at + 9 * 3600000, (day + 1) * 1000)])
  const result = createVolumeCalculator().sync(bars, p, clock, 3600)
  assert.equal(result.rows[4].relative, undefined, 'Insufficient history has no invented value')
  close(result.rows[6].relative, 400 / 200)
  close(result.rows[7].relative, 4000 / 2000)
  close(result.rows[22].relative, 1200 / 900)
  assert.equal(result.rows[22].samples, 5)
  close(result.rows[2].average, (100 + 1000 + 200) / 3)
  const prefix = createVolumeCalculator().sync(bars.slice(0, 9), p, clock, 3600)
  assert.deepEqual(prefix.rows, result.rows.slice(0, 9), 'Future dates never enter historical baselines')
  const zeros = bars.map(bar => ({ ...bar, tickVolume: 0 }))
  assert.equal(createVolumeCalculator().sync(zeros, p, clock, 3600).rows.at(-1).relative, undefined, 'Zero denominator is unavailable, not infinity')
  const missing = bars.map(bar => ({ ...bar, tickVolume: undefined }))
  assert.equal(createVolumeCalculator().sync(missing, p, clock, 3600).rows.at(-1).ticks, undefined)
  assert.equal(createVolumeCalculator().sync(bars, p, { brokerId: 'unknown', brokerOffsetSeconds: 7200 }, 3600).rows.at(-1).relative, undefined, 'Unknown historical clock never borrows today’s offset')
  const { createForexSessionLookup, forexSessions } = await server.ssrLoadModule('./src/market-data/market-watch/forex-sessions.ts')
  const sessionAt = createForexSessionLookup()
  for (const at of [Date.UTC(2026, 0, 6, 1), Date.UTC(2026, 0, 6, 14), Date.UTC(2026, 2, 20, 13), Date.UTC(2026, 9, 26, 13), Date.UTC(2026, 10, 2, 14)]) {
    assert.deepEqual(sessionAt(at).names, forexSessions(at).sessions.filter(session => session.active).map(session => session.name), 'Automatic session names match the header, including both DST mismatch weeks')
  }
  assert.equal(sessionAt(Date.UTC(2026, 0, 6, 1)).key, 'Sydney + Tokyo')
  assert.equal(sessionAt(Date.UTC(2026, 0, 6, 14)).key, 'London + New York')
  assert.equal(sessionAt(Date.UTC(2026, 0, 6, 18)).from, Date.UTC(2026, 0, 6, 17), 'London closing defines the start of NY-only even across the Jakarta date boundary')
  assert.equal(sessionAt(Date.UTC(2026, 9, 31, 12)).key, '', 'Weekend has no active session')
  assert.equal(sessionAt(Date.UTC(2026, 0, 6, 13)).key, 'London + New York', 'Open boundary is inclusive')
  assert.equal(sessionAt(Date.UTC(2026, 0, 6, 17)).key, 'New York', 'Close boundary is exclusive')
  // The same hour into the London/NY overlap follows US and UK DST automatically.
  const utcDates = [Date.UTC(2026, 9, 22, 13), Date.UTC(2026, 9, 23, 13), Date.UTC(2026, 10, 2, 14), Date.UTC(2026, 10, 3, 14)]
  const brokerClock = { brokerId: 'Pepperstone-Demo', brokerOffsetSeconds: 10800 }
  const dstBars = utcDates.map((utc, i) => ({ ...candle(utc, (i + 1) * 100), time: utcToChartClock(utc, brokerClock) / 1000 }))
  const dst = createVolumeCalculator().sync(dstBars, { ...p, minimumSamples: 2 }, brokerClock, 3600)
  close(dst.rows[2].relative, 300 / 150); close(dst.rows[3].relative, 400 / 200)
  assert.ok(dst.rows.every(row => row.session === 'London + New York'))
  assert.notEqual(result.rows[6].session, result.rows[7].session, 'Solo and overlap baselines remain separate')
  const weekend = [candle(Date.UTC(2026, 9, 31, 12), 100)]
  assert.equal(createVolumeCalculator().sync(weekend, p, clock, 3600).rows[0].relative, undefined)
  const spanning = createVolumeCalculator().sync(bars, p, clock, 14400)
  assert.match(spanning.rows[0].session, /→/, 'Multi-hour candles explicitly identify changes of session')
  const daily = createVolumeCalculator().sync(bars.filter((_, i) => i % 2 === 0), p, clock, 86400)
  close(daily.rows.at(-1).relative, 1200 / 900)
  const engine = createVolumeCalculator()
  let live = bars.slice(0, -1)
  engine.sync(live, p, clock, 3600)
  for (let i = 0; i < 5; i++) {
    const next = replaceRecentBars(live, [{ ...live.at(-1), tickVolume: 1000 + i }])
    assert.notEqual(next, live, 'Volume changes retain a new market snapshot even if OHLC is unchanged')
    live = next
    const incremental = engine.sync(live, p, clock, 3600)
    assert.equal(incremental.work, 1)
    assert.deepEqual(incremental.rows, createVolumeCalculator().sync(live, p, clock, 3600).rows)
  }
  live = replaceRecentBars(live, [bars.at(-1)])
  const appended = engine.sync(live, p, clock, 3600)
  assert.equal(appended.work, 2)
  assert.deepEqual(appended.rows, createVolumeCalculator().sync(live, p, clock, 3600).rows)
  assert.equal(engine.sync(live, p, clock, 3600).work, 0)
  const correction = replaceRecentBars(live, live.slice(-6).map((bar, i) => i === 0 ? { ...bar, tickVolume: 777 } : bar))
  assert.equal(engine.sync(correction, p, clock, 3600).rebuilt, true)
  const prepended = [candle(begin - 86400000 + 8 * 3600000, 50), ...correction]
  assert.deepEqual(engine.sync(prepended, p, clock, 3600).rows, createVolumeCalculator().sync(prepended, p, clock, 3600).rows)
  const large = Array.from({ length: 100000 }, (_, i) => candle(begin + i * 60000))
  const big = createVolumeCalculator(); big.sync(large, p, clock, 60)
  const tick = replaceRecentBars(large, [{ ...large.at(-1), tickVolume: 101 }])
  assert.equal(big.sync(tick, p, clock, 60).work, 1, '100,000-bar history still processes one live row')
  saveVolumePreferences({ ...p, enabled: true, mode: 'relative' })
  assert.equal(readVolumePreferences().enabled, true); assert.equal(readVolumePreferences().mode, 'relative')
  dom.localStorage.setItem('fyodor.indicators.volume.v1', JSON.stringify({ lookback: 5, minimumSamples: 50, clock: 'invalid', paneControlsVisible: false, upColor: 'transparent' }))
  const sanitized = readVolumePreferences()
  assert.equal(sanitized.minimumSamples, 5); assert.equal('clock' in sanitized, false, 'Legacy clock choice is ignored without losing other preferences'); assert.equal(sanitized.upColor, defaultVolumePreferences.upColor)
  assert.equal(sanitized.relativeLineVisible, true, 'Existing settings enable the new exact Relative line')
  assert.equal(sanitized.barsVisible, true, 'Existing settings retain volume bars by default')
  assert.equal('paneControlsVisible' in sanitized, false, 'The removed controls preference cannot hide the new visibility buttons')
  assert.equal(sanitized.axisTarget, 'volume', 'Existing preferences default the right axis to raw ticks')
  saveVolumePreferences({ ...p, relativeLineVisible: false, barsVisible: false, relativeLineColor: '#123456' })
  assert.equal(readVolumePreferences().relativeLineVisible, false)
  assert.equal(readVolumePreferences().barsVisible, false)
  assert.equal(readVolumePreferences().relativeLineColor, '#123456')
  saveVolumePreferences({ ...p, axisTarget: 'relative' })
  assert.equal(readVolumePreferences().axisTarget, 'relative', 'The right-axis target survives reloads')
  dom.localStorage.setItem('fyodor.indicators.volume.v1', JSON.stringify({ axisTarget: 'left' }))
  assert.equal(readVolumePreferences().axisTarget, 'volume', 'Unknown axis targets use the default')
  assert.equal(readVolumePreferences().tickDeltaView, 'bars', 'Existing saved volume settings default to tick bars')
  assert.deepEqual(readVolumePreferences().tickDeltaLines, { up: true, down: true, total: false, delta: true })
  assert.equal(readVolumePreferences().tickDeltaAxis, 'delta')
  assert.equal(readVolumePreferences().tickDeltaDotsVisible, true)
  assert.equal(readVolumePreferences().totalTicksDotsVisible, false)
  dom.localStorage.setItem('fyodor.indicators.volume.v1', JSON.stringify({ tickDivergenceColor: '#112233' }))
  assert.equal(readVolumePreferences().redCandleDivergenceColor, '#112233')
  assert.equal(readVolumePreferences().greenCandleDivergenceColor, '#112233')
  saveVolumePreferences({ ...p, tickDeltaView: 'line', tickDeltaLines: { up: false, down: true, total: true, delta: false }, tickDeltaAxis: 'total',
    totalTicksColor: '#123456', tickDeltaColor: '#654321', redCandleDivergenceColor: '#112233', greenCandleDivergenceColor: '#445566',
    tickDeltaDotsVisible: false, totalTicksDotsVisible: true })
  assert.equal(readVolumePreferences().tickDeltaView, 'line', 'The delta line view survives reloads')
  assert.deepEqual(readVolumePreferences().tickDeltaLines, { up: false, down: true, total: true, delta: false })
  assert.equal(readVolumePreferences().tickDeltaAxis, 'total')
  assert.equal(readVolumePreferences().totalTicksColor, '#123456')
  assert.equal(readVolumePreferences().tickDeltaColor, '#654321')
  assert.equal(readVolumePreferences().redCandleDivergenceColor, '#112233')
  assert.equal(readVolumePreferences().greenCandleDivergenceColor, '#445566')
  assert.equal(readVolumePreferences().tickDeltaDotsVisible, false)
  assert.equal(readVolumePreferences().totalTicksDotsVisible, true)
  const profileWindow = profileCandleWindow(bars, 3, 0, 3600)
  assert.deepEqual(profileWindow, { from: bars[0].time, to: bars[3].time + 3600 }, 'Dragging in either direction selects inclusive candles')
  // Pepperstone broker timestamps. Friday 23:00 is Saturday 03:00 WIB.
  const friday = Date.UTC(2026, 9, 16, 16), monday = Date.UTC(2026, 9, 19)
  const weekendBars = [
    ...Array.from({ length: 8 }, (_, i) => candle(friday + i * 3600000)),
    ...Array.from({ length: 3 }, (_, i) => candle(monday + i * 3600000)),
  ]
  const beforeClose = movingProfileWindow(weekendBars, 3600, 360, 7.5)
  const afterOpen = movingProfileWindow(weekendBars, 3600, 360, 8.5)
  assert.deepEqual(beforeClose, { from: weekendBars[2].time, to: weekendBars[7].time + 3600, left: 1.5, right: 7.5 })
  assert.deepEqual(afterOpen, { from: weekendBars[3].time, to: weekendBars[8].time + 3600, left: 2.5, right: 8.5 },
    'Follow Mode keeps six H1 candles across the weekend and includes Friday ticks when anchored on Monday')
  const partial = movingProfileWindow(weekendBars, 3600, 150, 8.5)
  const latestWindow = { from: weekendBars[9].time, to: weekendBars[10].time + 3600, left: 8.5, right: 10.5 }
  assert.deepEqual(movingProfileWindow(weekendBars, 3600, 120), latestWindow, 'Automatic uses the latest candle')
  assert.deepEqual(partial, { from: weekendBars[6].time + 1800, to: weekendBars[8].time + 3600, left: 6, right: 8.5 },
    'A partial candle uses its actual minute boundary across a gap')
  for (const edge of [10.4, 10.6, 11.5, 20]) assert.deepEqual(movingProfileWindow(weekendBars, 3600, 120, edge), latestWindow,
    'The whole candle window stays within the available history when the camera anchor falls past the latest candle')
  assert.deepEqual(movingProfileWindow(weekendBars, 3600, 120, 0.1), {
    from: weekendBars[0].time, to: weekendBars[1].time + 3600, left: -0.5, right: 1.5,
  }, 'The whole candle window stays within the available history at the left boundary')
  assert.equal(profileCandleWindow(bars, bars.length + 2, bars.length + 4, 3600), null, 'Future whitespace has no ticks')
  const profile = buildTickProfile(mergeTickLevels(new Map(), [[15000, 18, 9, 6], [15001, 2], [15002, 10, 7, 3], [15003, 1]]), 2)
  assert.equal(profile.count, 31)
  close((profile.poc.low + profile.poc.high) / 2, 150)
  assert.deepEqual(profile.rows.map(row => row.node), ['POC', 'LVN', 'HVN', undefined])
  const tiedProfile = buildTickProfile(mergeTickLevels(new Map(), [[15002, 10], [15000, 10]]), 2)
  assert.equal(tiedProfile.poc, tiedProfile.rows[0], 'Equal peaks use the lower band consistently')
  assert.deepEqual(calculateProfileValueArea(profile, 70), { VAH: profile.rows[2].high, VAL: profile.poc.low },
    'Value Area reaches the tick target with contiguous whole rows, including a quiet intervening row')
  assert.deepEqual(calculateProfileValueArea(profile, 1), { VAH: profile.poc.high, VAL: profile.poc.low })
  assert.deepEqual(calculateProfileValueArea(tiedProfile, 100), { VAH: tiedProfile.rows[2].high, VAL: tiedProfile.rows[0].low })
  const adjacentPeaks = buildTickProfile(mergeTickLevels(new Map(), [[100, 3, 1, 2], [101, 9, 9, 0], [102, 12, 6, 6], [103, 10, 5, 5]]), 0)
  assert.deepEqual(calculateProfileValueArea(adjacentPeaks, 59), { VAH: adjacentPeaks.rows[3].high, VAL: adjacentPeaks.poc.low },
    'Value Area compares total ticks and favors the busier adjacent bin even when its split is balanced')
  const nodeProfile = buildTickProfile(mergeTickLevels(new Map(), [1, 100, 5, 45, 70, 35, 65, 5, 30, 2]
    .map((ticks, index) => [15000 + index, ticks])), 2)
  assert.equal(applyProfileSensitivity(nodeProfile, defaultProfileSensitivity), nodeProfile)
  assert.equal(nodeProfile.poc.count, 100)
  assert.equal(nodeProfile.rows[5].node, undefined, 'The default skips a shallower dip')
  assert.equal(nodeProfile.rows[8].node, undefined, 'The default skips a small local peak')
  const tuned = applyProfileSensitivity(nodeProfile, { pocRows: 3, hvnRanges: [[25, 100]], lvnRanges: [[0, 60]] })
  assert.equal(tuned.poc, tuned.rows[4], 'Smoothing favors the peak with more nearby volume')
  assert.equal(tuned.peakCount, 100, 'The raw maximum is preserved for bar widths')
  assert.equal(tuned.rows[5].node, 'LVN')
  assert.equal(tuned.rows[8].node, 'HVN')
  assert.equal(tuned.rows.filter(row => row.node === 'POC').length, 1)
  const tickRows = rows => rows.map(({ low, high, count, up, down }) => [low, high, count, up, down])
  assert.deepEqual(tickRows(tuned.rows), tickRows(nodeProfile.rows), 'Retuning never changes the bins or tick counts')
  const restoredNodes = applyProfileSensitivity(tuned, defaultProfileSensitivity)
  assert.deepEqual(restoredNodes.rows.map(row => row.node), nodeProfile.rows.map(row => row.node), 'Defaults restore the original classifications')
  assert.equal(restoredNodes.poc.count, nodeProfile.poc.count)
  assert.deepEqual(calculateProfileValueArea(tuned, 1), { VAH: tuned.poc.high, VAL: tuned.poc.low },
    'Value Area starts at the displayed POC after smoothing')
  const smoothedTie = applyProfileSensitivity(tiedProfile, { ...defaultProfileSensitivity, pocRows: 5 })
  assert.equal(smoothedTie.poc, smoothedTie.rows[0], 'Smoothing stays on a traded peak and breaks equal scores by price')
  const rangeProfile = buildTickProfile(mergeTickLevels(new Map(), [1, 160, 35, 100, 60, 100, 96, 100, 1, 80, 1, 90, 1]
    .map((ticks, index) => [15000 + index, ticks])), 2)
  const filtered = applyProfileSensitivity(rangeProfile, { pocRows: 1, hvnRanges: [[50, 50], [62, 62.5]], lvnRanges: [[34, 35], [96, 97]] })
  const nodeIndices = (node, profile = filtered) => profile.rows.flatMap((row, index) => row.node === node ? [index] : [])
  assert.deepEqual(nodeIndices('HVN'), [3, 5, 7, 9], 'HVN ranges include exact matches and decimal endpoints while omitting the gap')
  assert.deepEqual(nodeIndices('LVN'), [2, 6], 'Separate LVN ranges keep both endpoints and omit the levels between them')
  const withHiddenRanges = applyProfileSensitivity(rangeProfile, {
    pocRows: 1, hvnRanges: [[50, 50, true], [62, 62.5]], lvnRanges: [[34, 35], [96, 97, true]],
  })
  assert.deepEqual(nodeIndices('HVN', withHiddenRanges), [3, 5, 7])
  assert.deepEqual(nodeIndices('LVN', withHiddenRanges), [2])
  assert.deepEqual(applyProfileSensitivity(filtered, { pocRows: 1, hvnRanges: [], lvnRanges: [] }).rows.flatMap(row => row.node ?? []), ['POC'])
  const movedLevels = mergeTickLevels(new Map(), [[15000, 10, 6, 2], [15001, 6, 2, 4], [15100, 1, 0, 1]])
  mergeTickLevels(movedLevels, [[15000, 4, 3, 0]], -1)
  mergeTickLevels(movedLevels, [[15001, 2, 1, 1]])
  const movedPOC = buildTickProfile(movedLevels, 2).poc
  assert.deepEqual([movedPOC.count, movedPOC.up, movedPOC.down], [14, 6, 7], 'Moving windows add and remove directional ticks before grouping price levels')

  const splitLevels = [[19200, 8, 6, 1], [19201, 9, 1, 7], [19202, 7, 5, 2], [19391, 3, 1, 0]]
  const prices = mergeTickLevels(new Map(), splitLevels)
  const coarse = buildTickProfile(prices, 2)
  assert.deepEqual(coarse, buildTickProfile(prices, 2, 48))
  assert.deepEqual([coarse.poc.count, coarse.poc.up, coarse.poc.down], [24, 12, 10])
  const medium = buildTickProfile(prices, 2, 96)
  assert.deepEqual([medium.poc.count, medium.poc.up, medium.poc.down], [17, 7, 8])
  const fine = buildTickProfile(prices, 2, 192)
  assert.deepEqual(fine.rows.filter(row => row.count).map(row => [row.count, row.up, row.down]),
    splitLevels.map(([, ...counts]) => counts), 'Each quoted price keeps its own split tick counts at the finest resolution')
  assert.equal(fine.count, coarse.count)
  close(fine.poc.high - fine.poc.low, 0.01)
  close((fine.poc.low + fine.poc.high) / 2, 192.01)

  assert.equal(readVolumeProfilePreferences().barStyle, 'total')
  assert.equal(readVolumeProfilePreferences().rowResolution, 48)
  assert.equal(readVolumeProfilePreferences().labelSize, 10)
  assert.deepEqual(readVolumeProfilePreferences().rangeBox, { color: '#5e80df', opacity: 8 })
  dom.localStorage.setItem('fyodor.indicators.volume-profile.v1', JSON.stringify({ splitTicks: true }))
  assert.equal(readVolumeProfilePreferences().rowResolution, 48, 'Existing preferences keep the original row resolution')
  assert.equal(readVolumeProfilePreferences().barStyle, 'split', 'The old Split ticks preference survives the new style selector')
  assert.equal(readVolumeProfilePreferences().splitVolumeLabels, 'off')
  assert.deepEqual(readVolumeProfilePreferences().sensitivity, defaultVolumeProfilePreferences.sensitivity, 'Existing profiles use the 70% default')
  for (const legacyOption of ['showNodeTotal', 'showNodeDelta']) {
    dom.localStorage.setItem('fyodor.indicators.volume-profile.v1', JSON.stringify({ [legacyOption]: true }))
    assert.equal(readVolumeProfilePreferences().splitVolumeLabels, 'nodes', 'Previously enabled labels migrate to node labels only')
  }
  saveVolumeProfilePreferences({ ...defaultVolumeProfilePreferences, rowResolution: 192, splitVolumeLabels: 'all', labelSize: 20 })
  assert.equal(readVolumeProfilePreferences().rowResolution, 192)
  assert.equal(readVolumeProfilePreferences().splitVolumeLabels, 'all')
  assert.equal(readVolumeProfilePreferences().labelSize, 20)
  saveVolumeProfilePreferences({ ...defaultVolumeProfilePreferences, labelSize: 25, sensitivity: { pocRows: 2, hvnPercent: -10, lvnPercent: 200, valueAreaPercent: 0 } })
  assert.equal(readVolumeProfilePreferences().labelSize, 10)
  assert.deepEqual(readVolumeProfilePreferences().sensitivity, defaultVolumeProfilePreferences.sensitivity, 'Invalid saved thresholds are replaced with defaults')
  dom.localStorage.setItem('fyodor.indicators.volume-profile.v1', JSON.stringify({ sensitivity: { pocRows: 5, hvnPercent: 60, lvnPercent: 66 } }))
  assert.deepEqual(readVolumeProfilePreferences().sensitivity, { pocRows: 5, hvnRanges: [[60, 100]], lvnRanges: [[0, 66]], valueAreaPercent: 70 },
    'Existing minimum and maximum thresholds migrate to equivalent ranges')
  saveVolumeProfilePreferences({ ...defaultVolumeProfilePreferences, barStyle: 'split',
    rangeBox: { color: '#cc6677', opacity: 0 },
    sensitivity: { pocRows: 5, hvnRanges: [[62.5, 70], [85, 100, true], [95, 90]], lvnRanges: [], valueAreaPercent: 81 },
    colors: { ...defaultVolumeProfilePreferences.colors, up: '#112233', down: '#445566' } })
  const splitStyle = readVolumeProfilePreferences()
  assert.equal(splitStyle.barStyle, 'split')
  assert.deepEqual(splitStyle.sensitivity, { pocRows: 5, hvnRanges: [[62.5, 70], [85, 100, true]], lvnRanges: [], valueAreaPercent: 81 },
    'Range lists and visibility survive reload, and reversed bounds are ignored')
  assert.deepEqual(splitStyle.rangeBox, { color: '#cc6677', opacity: 0 }, 'A fully transparent fill survives reload')
  saveVolumeProfilePreferences({ ...splitStyle, barStyle: 'delta' })
  const deltaStyle = readVolumeProfilePreferences()
  assert.equal(deltaStyle.barStyle, 'delta')
  const fills = [], strokes = [], labels = [], labelParts = [], noop = () => {}
  const host = dom.document.createElement('div')
  dom.document.body.append(host)
  host.style.setProperty('--positive', '#29c99a')
  host.style.setProperty('--negative', '#f16a75')
  const chart = { chartElement: () => host, paneSize: () => ({ width: 1000, height: 300 }),
    options: () => ({ layout: { textColor: '#555555' }, leftPriceScale: { visible: false } }) }
  let renderer, priceToY = price => price
  const overlay = createVolumeProfileOverlay(chart, {
    attachPrimitive(primitive) { renderer = primitive.paneViews()[0].renderer() },
    priceToCoordinate: price => priceToY(price), coordinateToPrice: y => y, detachPrimitive: noop,
  })
  let startX
  const context = { save: noop, restore: noop, setLineDash: noop, beginPath: noop,
    measureText(text) { return { width: text.length * parseFloat(this.font) * .6 } },
    fillText(text, x, y) { labels.push([y, text]); labelParts.push({ text, x, y, color: this.fillStyle, align: this.textAlign, font: this.font }) },
    moveTo(x) { startX = x }, lineTo(x) { strokes.push([startX, x]) }, stroke: noop,
    fillRect(x, y, width) { fills.push([this.fillStyle, x, y, width]) } }
  const draw = (side, style = splitStyle, rows = profile, width = 1000) => {
    fills.length = 0
    strokes.length = 0
    labels.length = 0
    labelParts.length = 0
    overlay.sync(rows, { ...style, side }, null, [], 60)
    renderer.draw({ useMediaCoordinateSpace: paint => paint({ context, mediaSize: { width, height: 300 } }) })
    return fills.filter(([, , y]) => y === rows.poc.low).map(([color, x, , width]) => [color, x, width])
  }
  assert.deepEqual(draw('left'), [['#112233', 4, 84], ['#445566', 88, 56], [splitStyle.colors.bars, 144, 28]])
  assert.deepEqual(draw('right'), [['#112233', 912, 84], ['#445566', 856, 56], [splitStyle.colors.bars, 828, 28]])
  assert.equal(overlay.rowAt(900, 150, 1000, 300).row, profile.poc)
  assert.equal(overlay.rowAt(700, 150, 1000, 300), undefined)
  draw('left', { ...splitStyle, barStyle: 'total' }, tuned)
  assert.equal(fills.find(([, , y]) => y === nodeProfile.poc.low)[3], 168, 'The busiest bar remains within the histogram after POC smoothing')
  const deltas = buildTickProfile(mergeTickLevels(new Map(), [[15000, 18, 9, 6], [15001, 2, 1, 1], [15002, 10, 7, 3], [15003, 9, 2, 6]]), 2)
  for (const [side, zero] of [['left', 88], ['right', 912]]) {
    draw(side, deltaStyle, deltas)
    assert.ok(strokes.some(([from, to]) => from === zero && to === zero), 'Delta bars have a shared zero line')
    assert.deepEqual(fills.map(([color, x, , width]) => [color, x - zero, width]),
      [['#112233', 0, 63], ['#555555', -1, 2], ['#112233', 0, 84], ['#445566', -84, 84]],
      'Both placements use one magnitude scale and keep positive delta to the right')
    assert.equal(overlay.rowAt(zero - 20, 150.03, 1000, 300).row, deltas.rows[3])
    assert.equal(overlay.rowAt(zero + 20, 150.03, 1000, 300), undefined)
    assert.equal(overlay.rowAt(zero, 150.01, 1000, 300).row, deltas.rows[1], 'A balanced row can be hovered at zero')
  }
  const tooltip = createVolumeProfileTooltip(chart, overlay.rowAt)
  const card = host.querySelector('[role="tooltip"]')
  const move = (clientX, clientY) => host.dispatchEvent(new dom.PointerEvent('pointermove', { clientX, clientY, buttons: 0 }))
  move(930, 150)
  assert.equal(card.hidden, false)
  assert.deepEqual([...card.children].map(item => item.textContent), ['150.00', '9 up · 6 down · 3 neutral', 'Tick delta +3'])
  const widerBin = buildTickProfile(mergeTickLevels(new Map(), [[15000, 18, 9, 6], [15100, 9, 2, 6]]), 2)
  overlay.sync(widerBin, deltaStyle, null, [], 60)
  tooltip.refresh()
  assert.equal(card.firstChild.textContent, '150.00–150.02', 'Hover shows the inclusive tick prices in a multi-price bin')
  host.dispatchEvent(new dom.PointerEvent('pointerleave'))
  assert.equal(card.hidden, true)
  tooltip.destroy()
  assert.equal(host.querySelector('[role="tooltip"]'), null)

  const nodeCounts = [10, 60, 0, 70, 0, 100, 0, 65, 0, 55, 10]
  const buildRankedProfile = counts => buildTickProfile(mergeTickLevels(new Map(), counts.map((count, index) => [100 + index, count])), 0)
  const rankedProfile = buildRankedProfile(nodeCounts)
  priceToY = price => (111 - price) * 20
  const expectedLabels = Object.fromEntries([
    [101, 'HVN -2'], [102, 'LVN -2'], [103, 'HVN -1'], [104, 'LVN -1'], [105, 'POC'],
    [106, 'LVN 1'], [107, 'HVN 1'], [108, 'LVN 2'], [109, 'HVN 2'],
  ].map(([price, label]) => [priceToY(price), label]))
  for (const barStyle of ['total', 'split', 'delta']) {
    for (const side of ['left', 'right']) {
      draw(side, { ...splitStyle, barStyle }, rankedProfile)
      assert.deepEqual(Object.fromEntries(labels), expectedLabels, 'Both node types count independently in ascending price around the POC')
    }
  }
  priceToY = price => (111 - price) * 20 + 230
  draw('right', splitStyle, rankedProfile)
  assert.deepEqual(Object.fromEntries(labels), { [priceToY(108)]: 'LVN 2', [priceToY(109)]: 'HVN 2' },
    'Off-screen nodes still count toward the labels')
  priceToY = price => (111 - price) * 20
  draw('right', splitStyle, buildRankedProfile(nodeCounts.map((count, index) => index === 7 ? 120 : count)))
  const movedLabels = Object.fromEntries(labels)
  assert.equal(movedLabels[priceToY(107)], 'POC')
  assert.equal(movedLabels[priceToY(105)], 'HVN -1')
  assert.equal(movedLabels[priceToY(106)], 'LVN -1')
  assert.equal(movedLabels[priceToY(108)], 'LVN 1')
  assert.equal(movedLabels[priceToY(109)], 'HVN 1')

  const directionalNodes = buildTickProfile(mergeTickLevels(new Map(), [
    [100, 10000, 5000, 4800], [101, 22000, 10900, 11100], [102, 1000, 500, 500], [103, 32000, 16337, 15663], [104, 3000, 1200, 1700],
  ]), 0)
  const partsAt = price => labelParts.filter(part => part.y === priceToY(price))
  const textAt = price => partsAt(price).map(part => part.text).join('')
  for (const side of ['left', 'right']) {
    for (const [splitVolumeLabels, expectedPoc, expectedBar] of [
      ['off', 'POC', ''], ['nodes', 'POC | 32,000 | +674 | +2.11%', ''], ['all', 'POC | 32,000 | +674 | +2.11%', '10,000 | +200 | +2.00%'],
    ]) {
      draw(side, { ...splitStyle, splitVolumeLabels }, directionalNodes)
      assert.equal(textAt(103), expectedPoc)
      assert.equal(textAt(100), expectedBar)
      if (splitVolumeLabels === 'off') {
        assert.equal(partsAt(103)[0].x, side === 'left' ? 176 : 824)
      } else {
        const anchor = side === 'left' ? partsAt(101)[0].x - 'HVN -1'.length * 6 : partsAt(103).at(-1).x
        assert.equal(anchor, side === 'left' ? 176 : 824, 'The label columns start beside the POC bar')
        const columns = [2, 4, 6].map(index => partsAt(103)[index].x)
        for (const price of [101, 102, 103]) {
          assert.deepEqual([2, 4, 6].map(index => partsAt(price)[index].x), columns)
          assert.ok([2, 4, 6].every(index => partsAt(price)[index].align === 'right'))
        }
        if (splitVolumeLabels === 'all') {
          for (const price of [100, 104]) assert.deepEqual([0, 2, 4].map(index => partsAt(price)[index].x), columns)
        }
      }
    }
    assert.equal(textAt(101), 'HVN -1 | 22,000 | -200 | -0.91%')
    assert.equal(textAt(102), 'LVN -1 | 1,000 | 0 | 0.00%')
    assert.equal(partsAt(103).find(part => part.text === '+674').color, '#29c99a')
    assert.equal(partsAt(101).find(part => part.text === '-200').color, '#f16a75')
    assert.equal(partsAt(102).find(part => part.text === '0').color, '#555555')
    assert.equal(partsAt(103)[0].color, splitStyle.colors.POC)
    assert.equal(textAt(104), '3,000 | -500 | -16.67%')
    assert.equal(partsAt(104).at(-1).color, '#f16a75')
    draw(side, { ...splitStyle, splitVolumeLabels: 'all' }, directionalNodes, 100)
    assert.equal(textAt(103), 'POC', 'Preserve the node name when the full label does not fit')
    for (const barStyle of ['total', 'delta']) {
      draw(side, { ...splitStyle, barStyle, splitVolumeLabels: 'all' }, directionalNodes)
      assert.equal(textAt(103), 'POC')
      assert.equal(textAt(100), '')
    }
  }
  draw('right', { ...splitStyle, splitVolumeLabels: 'all', labelSize: 20 }, directionalNodes)
  assert.equal(textAt(103), 'POC | 32,000 | +674 | +2.11%')
  assert.equal(partsAt(103)[0].font, '20px sans-serif')
  assert.equal(textAt(102), '', 'A larger font reserves more vertical room for the POC label')
  draw('right', { ...splitStyle, splitVolumeLabels: 'nodes' }, rankedProfile)
  assert.equal(textAt(102), 'LVN -2 | 0 | 0 | —', 'A row with no ticks has an undefined delta percentage')
  priceToY = price => (111 - price) * 10
  draw('right', { ...splitStyle, splitVolumeLabels: 'all' }, directionalNodes)
  assert.equal(textAt(101), 'HVN -1 | 22,000 | -200 | -0.91%')
  assert.equal(textAt(100), '', 'A nearby ordinary row leaves room for the node label')
  priceToY = price => 20 + (price - 150) * 2000
  draw('right', { ...splitStyle, splitVolumeLabels: 'all' }, tuned)
  const deltaAnchors = () => [...new Set(labelParts.filter(part => part.text === '0.00%').map(part => part.x))]
  assert.deepEqual(deltaAnchors(), [824], 'The shared columns clear a wider bar when POC smoothing shortens the POC bar')
  priceToY = price => 20 + (price - 150.03) * 2000
  draw('right', { ...splitStyle, splitVolumeLabels: 'all' }, tuned)
  assert.equal(deltaAnchors().length, 1)
  close(deltaAnchors()[0], 996 - 168 * .7 - 4)
  overlay.destroy()

  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { useVolumeProfile } = await server.ssrLoadModule('./src/market-data/indicators/volume-profile/useVolumeProfile.ts')
  const oldFetch = globalThis.fetch, oldActEnvironment = globalThis.IS_REACT_ACT_ENVIRONMENT
  const profileRoot = createRoot(dom.document.createElement('div'))
  const yesterday = Math.floor(Date.now() / 86_400_000) * 86_400 - 86_400
  const range = { from: yesterday, to: yesterday + 60 }
  const requests = []
  let profileView
  function ProfileHarness({ rowResolution }) {
    const view = useVolumeProfile('EURUSD', 'profile-test', 1, 0, range, false, false, undefined, false, true, rowResolution)
    React.useEffect(() => { profileView = view }, [view])
    return null
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.fetch = async (url, { signal }) => {
    requests.push({ url, signal })
    return new Response(`${JSON.stringify({ digits: 2, levels: splitLevels, source_generation: 1, done: true, incomplete: false, checked: 1, total: 1 })}\n`)
  }
  try {
    await React.act(async () => profileRoot.render(React.createElement(ProfileHarness, { rowResolution: 48 })))
    await React.act(async () => dom.happyDOM.waitUntilComplete())
    assert.deepEqual(profileView.current.profile, coarse)
    assert.match(requests[0].url, /split_ticks=true/)
    await React.act(async () => profileRoot.render(React.createElement(ProfileHarness, { rowResolution: 192 })))
    assert.deepEqual(profileView.current.profile, fine)
    assert.equal(requests.length, 1, 'Changing resolution uses the loaded split ticks')
    assert.equal(requests[0].signal.aborted, false, 'Changing resolution leaves the history request lifecycle intact')
  } finally {
    await React.act(async () => profileRoot.unmount())
    globalThis.fetch = oldFetch
    globalThis.IS_REACT_ACT_ENVIRONMENT = oldActEnvironment
  }
  console.log('✓ Volume: automatic sessions/overlaps/header parity, session-relative ratios, prior-only baselines, DST/historical clocks, missing/zero data, mutable tail, correction/prepend, 100,000-bar live work = 1')
} finally {
  await server.close()
  await dom.happyDOM.close()
  for (const [key, descriptor] of previousGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }
}
