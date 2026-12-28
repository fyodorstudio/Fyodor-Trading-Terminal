import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { createServer } from 'vite'
import { Window } from 'happy-dom'
import fs from 'node:fs'

// Terminal contracts: production hooks/dialog/data; no browser or visual audit.
const dom = new Window({ url: 'http://localhost:5173' })
const globals = { window: dom, document: dom.document, navigator: dom.navigator, IS_REACT_ACT_ENVIRONMENT: true }
const previous = new Map([...Object.keys(globals), 'fetch'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
const timers = new Map(), requests = []; let timerId = 0
dom.setTimeout = fn => { timers.set(++timerId, fn); return timerId }
dom.clearTimeout = id => timers.delete(id)
globalThis.fetch = (url, options) => String(url) === '/storage-api/fed-forecasts'
  ? Promise.resolve({ ok: true, json: async () => ({ schema: 1, meetings: [] }) })
  : new Promise(resolve => requests.push({ url: String(url), signal: options.signal, resolve }))
const server = await createServer({ root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), server: { middlewareMode: true, hmr: false } })
const { createRoot } = await import('react-dom/client')
const host = document.createElement('div'); document.body.append(host)
const root = createRoot(host)
const at = Date.UTC(2026, 0, 1), start = at / 1000
const event = (overrides = {}) => ({ value_id: 'one', event_id: '840050014', currency: 'USD', country_code: 'US',
  server_time_seconds: start + 10800, period_seconds: start - 30 * 86400,
  time_mode: 0, unit: 1, multiplier: 0, actual: 4.5, forecast: 9, previous: 8, revised_previous: 7,
  release_at: at, chart_time_seconds: start, availability: 'observed', revision: 0, ...overrides })
const reply = (request, body) => React.act(async () => request.resolve({ ok: true, json: async () => body }))
try {
  const { macroHistory, macroMissing, macroUpcoming, macroPlot, macroNumberLabels, macroDeltaColor, supportsMacro, macroMetrics, macroValue } = await server.ssrLoadModule('./src/market-data/indicators/macro/macro-data.ts')
  const { macroCatalog } = await server.ssrLoadModule('./src/market-data/indicators/macro/macro-catalog.ts')
  const keyForId = id => Object.keys(macroCatalog).find(key => macroCatalog[key].eventId === id)
  const claimsKey = keyForId('840140001')
  const claims = (days, period, actual, extra = {}) => event({ event_id: '840140001', value_id: String(days), unit: 0, multiplier: 1,
    period_seconds: start + period * 86400, release_at: at + days * 86400000, chart_time_seconds: start + days * 86400,
    actual, previous: null, ...extra })
  const verified = { actual_override_source: 'https://oui.doleta.gov/press/2026/111926.pdf' }
  const claimsHistory = macroHistory([
    claims(1, -14, 194), claims(2, -7, 189, { ...verified, previous: 194 }),
    claims(3, -7, 191), claims(4, 0, 200, verified), claims(5, 7, 203),
  ], at + 5 * 86400000, 'actual', [claimsKey])[claimsKey]
  assert.deepEqual(claimsHistory.map(row => row.previous), [null, 194, null, 191, null], 'An official correction can fill Previous from the preceding period while explicit values win')
  assert.equal(claimsHistory[3].previousFromHistory, true)
  assert.equal(macroDeltaColor(claimsHistory[1], '#123456', true), '#16a34a')
  assert.equal(macroDeltaColor(claimsHistory[3], '#123456', true), '#dc2626')
  const { createMacroTooltip } = await server.ssrLoadModule('./src/market-data/indicators/macro/macro-tooltip.ts')
  const { sameCalendarRows } = await server.ssrLoadModule('./src/economic-calendar/storage/calendar-snapshot-identity.ts')
  const kofKey = keyForId('756050001')
  const kof = event({ event_id: '756050001', country_code: 'CH', currency: 'CHF', unit: 0, multiplier: 0, digits: 1,
    actual: 106.1, forecast: 104, previous: 107.6, forecast_comparison: { name: 'Survey', value: 107.9, url: 'https://example.com/survey' } })
  const nextKof = event({ ...kof, actual: null, forecast: 107.1, release_at: at + 86400000, chart_time_seconds: start + 86400,
    forecast_comparison: { name: 'Survey', value: 105.6 } })
  assert.ok(sameCalendarRows([kof], [structuredClone(kof)]), 'Unchanged comparisons do not refresh the calendar snapshot')
  assert.ok(!sameCalendarRows([kof], [{ ...kof, forecast_comparison: { ...kof.forecast_comparison, value: 108 } }]))
  const kofReading = macroHistory([kof], at, 'actual', [kofKey])[kofKey][0]
  const [kofSchedule] = macroUpcoming([nextKof], at, [kofKey])
  const kofTooltip = createMacroTooltip(host)
  kofTooltip.show(kofKey, kofReading, kofReading.forecast, timestamp => new Date(timestamp).toISOString(), true, {
    key: kofKey, releasedAt: kofSchedule.releasedAt, forecast: kofSchedule.forecasts[kofKey],
    forecastComparison: kofSchedule.forecastComparisons[kofKey], format: kofSchedule.formats[kofKey],
  })
  assert.equal(kofTooltip.element.querySelector('[data-macro-tooltip-field="forecast"]').textContent, '104 pts')
  assert.equal(kofTooltip.element.querySelector('[data-macro-tooltip-field="delta"]').textContent, '−1.5 pts')
  const [mt5, survey, upcomingMt5, upcomingSurvey] = kofTooltip.element.querySelectorAll('.macro-tooltip-forecast-row')
  assert.equal(mt5.textContent, 'Forecast · MT5 104 pts +2.1 pts surprise')
  assert.equal(survey.textContent, 'Forecast · Survey 107.9 pts −1.8 pts surprise')
  assert.equal(survey.title, kof.forecast_comparison.url)
  assert.equal(upcomingMt5.textContent, 'Upcoming forecast · MT5 107.1 pts')
  assert.equal(upcomingSurvey.textContent, 'Forecast · Survey 105.6 pts')
  kofTooltip.destroy()

  for (const [eventId, currency, country, actual] of [['392060022', 'JPY', 'JP', 1.3], ['554050001', 'NZD', 'NZ', -2.4]]) {
    const key = keyForId(eventId), row = event({ event_id: eventId, currency, country_code: country, time_mode: 3, actual })
    const published = macroHistory([row], at, 'actual', [key])[key]
    assert.equal(published.length, 1, `${eventId}: published tentative readings appear in MFDI`)
    assert.equal(published[0].value, actual)
    assert.equal(macroPlot([{ time: start }], published, 86400, true).dots[0].value, actual, 'Published readings reach D1 release boxes')
    assert.equal(macroHistory([row], at, 'forecast', [key])[key][0].value, row.forecast)
    for (const patch of [{ actual: null }, { server_time_seconds: Math.floor(start / 86400) * 86400 }, { release_at: null }, { chart_time_seconds: null }, { release_at: at + 1 }])
      assert.deepEqual(macroHistory([{ ...row, ...patch }], at, 'actual', [key])[key], [], 'Pending or unplaced tentative rows stay out of numerical history')
    assert.equal(macroUpcoming([{ ...row, actual: null, release_at: at + 86400000 }], at, [key]).length, 0, 'An unconfirmed BOJ schedule does not acquire an exact forecast position')
  }
  const pceKey = keyForId('840010004'), pcePublication = Date.parse('2019-04-29T12:30:00Z')
  const marchPce = event({ event_id: '840010004', value_id: '61934', actual: 1.5, forecast: 1.7,
    release_at: pcePublication, chart_time_seconds: 1556551800, period_seconds: Date.UTC(2019, 2, 1) / 1000 })
  const februaryPce = { ...marchPce, value_id: '96505', actual: 1.3, forecast: 1.1, period_seconds: Date.UTC(2019, 1, 1) / 1000, revision: 9 }
  for (const rows of [[marchPce, februaryPce], [februaryPce, marchPce]]) {
    const actuals = macroHistory(rows, at, 'actual', [pceKey])[pceKey]
    assert.equal(actuals[0].id, '61934', 'Latest reference period wins before revision or value ID')
    assert.equal(actuals[0].value, 1.5)
    assert.equal(macroHistory(rows, at, 'forecast', [pceKey])[pceKey][0].value, 1.7)
    const scheduled = rows.map(row => ({ ...row, actual: null, release_at: at + 86400000, chart_time_seconds: start + 86400 }))
    assert.equal(macroUpcoming(scheduled, at, [pceKey])[0].forecasts[pceKey], 1.7, 'Upcoming forecasts use the same reference-period selection')
  }
  assert.deepEqual(macroHistory([februaryPce, { ...marchPce, actual: null }], at, 'actual', [pceKey])[pceKey], [], 'A blank latest period does not fall back to an older month')
  assert.deepEqual(macroHistory([februaryPce, { ...marchPce, forecast: null }], at, 'forecast', [pceKey])[pceKey], [])
  const numericIds = [event({ value_id: '99999', actual: 1 }), event({ value_id: '100000', actual: 2 })]
  assert.equal(macroHistory(numericIds, at).rate[0].value, 2, 'Numeric value IDs break same-period ties without string ordering')
  const rba = JSON.parse(fs.readFileSync(new URL('../../config/calendar-overrides/AUD-RBA-rate.json', import.meta.url), 'utf8'))
  const latestRba = rba.releases[0], rbaAt = Date.parse(latestRba.set.released_at), rbaChart = rbaAt / 1000 + 7200
  const rbaKey = 'AUD:AU:36030008'
  const correctedRba = event({ event_id: rba.event_id, value_id: latestRba.value_id, currency: 'AUD', country_code: 'AU',
    time_mode: 0, actual: latestRba.set.actual, forecast: latestRba.set.forecast, release_at: rbaAt, chart_time_seconds: rbaChart })
  const rbaHistory = macroHistory([correctedRba], rbaAt, 'actual', [rbaKey])[rbaKey]
  assert.deepEqual(macroPlot([{ time: rbaChart }], rbaHistory, 3600, true).dots, [{ time: rbaChart, value: 4.85 }], 'Corrected RBA releases produce MFDI dots')
  assert.equal(macroHistory([correctedRba], rbaAt, 'forecast', [rbaKey])[rbaKey][0].value, 4.85)
  assert.deepEqual(macroHistory([{ ...correctedRba, time_mode: 1, release_at: null, chart_time_seconds: null }], rbaAt, 'actual', [rbaKey])[rbaKey], [], 'Uncorrected date-only rows still need timing')
  const macroEventIds = Object.values(macroMetrics).map(metric => metric.eventId)
  const { defaultMacroPreferences, readMacroPreferences, saveMacroPreferences, macroAxis, selectMacroMetric, toggleMacroMetric, toggleMacroForecast, toggleMacroNumbers } = await server.ssrLoadModule('./src/market-data/indicators/macro/macro-preferences.ts')
  assert.ok(supportsMacro('USDX')); assert.ok(supportsMacro('USDX.a'))
  for (const symbol of ['EURUSD', 'USDJPY', 'EURX', 'JPYX', 'USDX-PERP', 'USDXFAKE']) assert.equal(supportsMacro(symbol), true)
  const invalid = [
    { event_id: '840050015' }, { country_code: 'CA' }, { currency: 'CAD' }, { unit: 0 }, { multiplier: 2 },
    { actual: null }, { actual: NaN }, { release_at: null }, { release_at: at + 100000 },
    { time_mode: 2 }, { chart_time_seconds: null }, { availability: 'not-returned-by-latest-query' },
  ].map((overrides, i) => event({ value_id: `invalid-${i}`, ...overrides }))
  assert.ok(Object.values(macroHistory(invalid, at)).every(rows => !rows.length), 'Other series, forecasts, future releases and unverifiable clocks never plot')
  const history = macroHistory([event({ value_id: 'old' }), ...invalid,
    event({ value_id: 'new', revision: 1, actual: 0 }),
    event({ value_id: 'next', chart_time_seconds: start + 3800, release_at: at + 3800000, actual: 0.25 }),
    ...Object.entries(macroMetrics).filter(([key]) => key !== 'rate').map(([key, metric]) => event({ value_id: key,
      event_id: metric.eventId, unit: metric.unit, multiplier: metric.multiplier, actual: key === 'payrolls' ? -120 : -0.1 })),
  ], at + 4000000)
  assert.deepEqual(history.rate.map(row => row.value), [0, 0.25], 'Corrections win and zero remains a valid actual')
  assert.equal(history.payrolls[0].value, -120, 'Payrolls preserve the stored thousands, including negative changes')
  assert.equal(history.coreCpi[0].value, -0.1, 'Monthly deflation is preserved')
  assert.equal(macroValue('payrolls', -120), '-120k'); assert.equal(macroValue('coreCpi', 0.1), '0.10%')
  const labelHistory = values => values.map((value, time) => ({ id: String(time), time, releasedAt: time * 1000, value }))
  assert.deepEqual([...macroNumberLabels('rate', labelHistory([4.4, 4.3, 4.4, 4.4])).values()],
    ['4.40%', '↓4.30%', '↑4.40%', '4.40%'], 'Arrows compare consecutive available releases; first and equal values have no arrow')
  assert.deepEqual([...macroNumberLabels('payrolls', labelHistory([-120, 0, -10])).values()],
    ['-120k', '↑0k', '↓-10k'], 'Negative and zero actuals compare numerically')
  const preceding = labelHistory([4.4, 4.3, 4.2])
  const latestDot = macroPlot([{ time: 2 }], preceding, 1, false)
  assert.equal(macroNumberLabels('rate', preceding).get(latestDot.readings.get(2).time), '↓4.20%', 'A predecessor outside loaded candles still determines the arrow')
  const forecastHistory = macroHistory([
    ...Object.entries(macroMetrics).map(([key, metric]) => event({ value_id: key, event_id: metric.eventId,
      unit: metric.unit, multiplier: metric.multiplier, actual: null, forecast: key === 'payrolls' ? -120 : 0 })),
    event({ value_id: 'old-consensus', forecast: 4 }), event({ value_id: 'removed-consensus', revision: 1, forecast: null }),
    event({ event_id: macroMetrics.payrolls.eventId, unit: 4, multiplier: 1, forecast: 999, release_at: at + 1000 }),
    event({ event_id: macroMetrics.payrolls.eventId, unit: 4, multiplier: 1, forecast: 999, chart_time_seconds: null }),
  ], at, 'forecast')
  assert.deepEqual(forecastHistory.rate, [], 'A latest blank forecast never borrows the older consensus')
  assert.equal(forecastHistory.payrolls[0].value, -120, 'Forecasts retain payroll units, negatives and verified historical clocks without requiring an actual')
  assert.equal(forecastHistory.coreCpi[0].value, 0, 'Zero is a valid forecast')
  const bars = [-1, 0, 1, 2, 3].map(i => ({ time: start + i * 3600 }))
  const plot = macroPlot(bars, history.rate, 3600, true)
  assert.deepEqual(plot.line.map(point => point.value), [0, 0.25, 0.25, 0.25])
  assert.deepEqual(plot.dots.map(point => point.time), [start, start + 3600])
  assert.ok(plot.line.every(point => bars.some(bar => bar.time === point.time)), 'No new shared-axis timestamps')
  assert.equal(plot.readings.has(start - 3600), false, 'Nothing is inferred before the first actual')
  const monthly = macroPlot(bars, history.rate, 3600, false)
  assert.deepEqual(monthly.line, plot.dots, 'Monthly lines contain released points only')
  const carried = macroPlot(bars.slice(3), history.rate, 3600, false)
  assert.equal(carried.line.length, 0); assert.equal(carried.readings.get(bars[3].time).value, 0.25)
  assert.deepEqual(macroPlot([], history.rate, 3600, true).line, [])
  assert.deepEqual(macroPlot([{ time: start }], history.rate, 86400, true).dots, [{ time: start, value: 0.25 }])
  const deltaReadings = [
    { id: 'up', time: start, releasedAt: at, value: .3, previous: .2 },
    { id: 'down', time: start + 7200, releasedAt: at + 7200000, value: -.1, previous: 0 },
    { id: 'equal', time: start + 14400, releasedAt: at + 14400000, value: 0, previous: 0 },
  ]
  const deltaColor = reading => macroDeltaColor(reading, '#123456')
  assert.deepEqual(deltaReadings.map(deltaColor), ['#16a34a', '#dc2626', '#6b7280'])
  for (const previous of [null, undefined, NaN, Infinity]) assert.equal(deltaColor({ ...deltaReadings[0], previous }), '#123456')
  assert.equal(deltaColor({ value: 4.1, previous: 4.2 }), '#dc2626', 'Lower values are red with inversion disabled')
  assert.equal(deltaColor({ value: 0, previous: -.1 }), '#16a34a')
  assert.deepEqual(deltaReadings.map(reading => macroDeltaColor(reading, '#123456', true)), ['#dc2626', '#16a34a', '#6b7280'])
  const deltaBars = Array.from({ length: 6 }, (_, i) => ({ time: start + i * 3600 }))
  const deltaPlot = macroPlot(deltaBars, deltaReadings, 3600, true, deltaColor)
  assert.deepEqual(deltaPlot.line.map(point => point.color), ['#16a34a', '#16a34a', '#dc2626', '#dc2626', '#6b7280', '#6b7280'], 'The most recent release colors the following line')
  assert.deepEqual(deltaPlot.dots.map(point => point.color), deltaReadings.map(deltaColor))
  const scrolled = macroPlot(deltaBars.slice(1), deltaReadings, 3600, false, deltaColor)
  assert.equal(scrolled.segments[0].reading.id, 'up', 'Offscreen releases still color the beginning of a lane')
  assert.equal(scrolled.segments[0].time, deltaBars[1].time)
  assert.deepEqual([...macroNumberLabels('coreCpi', deltaReadings, 'ap-delta').values()], ['↑0.30%', '↓-0.10%', '0.00%'])
  assert.equal(macroNumberLabels('coreCpi', [{ ...deltaReadings[1], previous: -.2 }], 'ap-delta').get(start + 7200), '↑-0.10%', 'A-P arrows use reported Previous, even without a preceding box')
  const scheduledEvent = (key, days = 1, patch = {}) => event({ value_id: `next-${key}`, event_id: macroMetrics[key].eventId,
    unit: macroMetrics[key].unit, multiplier: macroMetrics[key].multiplier, actual: null,
    release_at: at + days * 86400000, chart_time_seconds: start + days * 86400, ...patch })
  const upcoming = macroUpcoming([scheduledEvent('coreCpi'), scheduledEvent('headlineCpi'), scheduledEvent('coreCpi'),
    scheduledEvent('payrolls', 2, { previous: 0 }), scheduledEvent('unemployment', 2, { previous: 4.1 }), event(),
    scheduledEvent('rate', 3, { chart_time_seconds: null }), scheduledEvent('rate', 4, { time_mode: 2 }),
    scheduledEvent('rate', 5, { availability: 'not-returned-by-latest-query' }), scheduledEvent('rate', 6, { currency: 'CAD' }),
  ], at)
  assert.equal(upcoming.length, 2, 'Upcoming CPI and jobs companions share one publication marker each')
  assert.deepEqual(upcoming[0].metrics, ['coreCpi', 'headlineCpi'])
  assert.deepEqual(upcoming[1].metrics, ['payrolls', 'unemployment'])
  assert.deepEqual(upcoming[1].forecasts, { payrolls: 9, unemployment: 9 }, 'Companion forecasts retain their individual series')
  assert.deepEqual(upcoming[1].previousValues, { payrolls: 0, unemployment: 4.1 }, 'Each forecast has its own reported comparison, including zero')
  assert.equal(upcoming[1].formats.payrolls.unit, 4); assert.equal(upcoming[1].formats.payrolls.multiplier, 1)
  const revisedUpcoming = macroUpcoming([
    scheduledEvent('payrolls', 1, { forecast: 100 }),
    scheduledEvent('payrolls', 1, { revision: 1, forecast: null, previous: null }),
    scheduledEvent('unemployment', 1, { forecast: 0 }),
    scheduledEvent('coreCpi', 2, { forecast: NaN }),
  ], at)
  assert.deepEqual(revisedUpcoming[0].forecasts, { unemployment: 0 }, 'Latest blank/zero forecasts preserve their distinct meanings')
  assert.deepEqual(revisedUpcoming[0].previousValues, { unemployment: 8 }, 'Missing Previous is not taken from an older schedule')
  assert.deepEqual(revisedUpcoming[1].forecasts, {}, 'Nonnumeric upcoming values remain schedule only')
  assert.equal(macroUpcoming([scheduledEvent('coreCpi')], at + 86400000).length, 0, 'Elapsed schedules never remain upcoming')

  const { createMacroReleaseMarkers } = await server.ssrLoadModule('./src/market-data/indicators/macro/macro-release-markers.ts')
  const markerState = createMacroReleaseMarkers(), markerAt = at + 1000
  const markerIndicator = { enabled: true, status: '', preferences: defaultMacroPreferences, history: {}, upcoming: [
    { time: start, releasedAt: markerAt, metrics: ['payrolls'], forecasts: { payrolls: 0 }, previousValues: { payrolls: -10 } },
  ] }
  const archived = scheduledEvent('coreCpi', -1, { availability: 'not-returned-by-latest-query' })
  const missing = macroMissing([archived, { ...archived, value_id: '42' }, scheduledEvent('coreCpi')], at, ['coreCpi'], {})
  assert.equal(missing.length, 1, 'A dropped historical schedule survives reopening without duplicate markers')
  assert.equal(missing[0].lastKnown, true)
  assert.deepEqual(macroHistory([archived], at, 'actual', ['coreCpi']).coreCpi, [])
  const official = { ...archived, actual: .3, actual_override_source: 'https://www.bls.gov/' }
  const officialHistory = macroHistory([archived, official], at, 'actual', ['coreCpi'])
  assert.equal(officialHistory.coreCpi[0].value, .3)
  assert.deepEqual(macroMissing([archived, official], at, ['coreCpi'], officialHistory), [])
  markerState.sync({ ...markerIndicator, upcoming: [], missing }, at)
  assert.equal(markerState.all()[0].missing, missing[0])
  markerState.sync({ ...markerIndicator, upcoming: [], history: officialHistory }, at)
  assert.equal(markerState.all()[0].actual, officialHistory.coreCpi[0])
  markerState.clear()
  markerState.sync(markerIndicator, at)
  assert.equal(markerState.all()[0].forecast, 0)
  markerState.sync({ ...markerIndicator, upcoming: [] }, markerAt + 1)
  assert.equal(markerState.all()[0].forecast, 0, 'A due release keeps its last captured forecast while the actual is pending')
  assert.equal(markerState.all()[0].previous, -10, 'The forecast keeps its comparison until the actual arrives')
  assert.equal(markerState.all()[0].actual, undefined, 'Reaching the scheduled time never fabricates an actual')
  const publishedReading = { time: start, releasedAt: markerAt, id: 'published', value: 125 }
  markerState.sync({ ...markerIndicator, upcoming: [], history: { payrolls: [publishedReading] } }, markerAt + 1)
  assert.equal(markerState.all().length, 1, 'Publication replaces the forecast marker rather than adding a duplicate')
  assert.equal(markerState.all()[0].actual, publishedReading)
  assert.equal(markerState.hasActual('payrolls', markerAt), true)
  markerState.clear(); assert.deepEqual(markerState.all(), [])
  markerState.sync(markerIndicator, at)
  markerState.sync({ ...markerIndicator, upcoming: [{ ...markerIndicator.upcoming[0], forecasts: {} }] }, at)
  assert.equal(markerState.all()[0].forecast, undefined, 'A revised blank forecast does not borrow an older value')
  markerState.sync({ ...markerIndicator, upcoming: [] }, at)
  assert.deepEqual(markerState.all(), [], 'Cancelled future releases disappear')
  dom.localStorage.setItem('fyodor.indicators.fed-rate.v1', 'true')
  assert.equal(readMacroPreferences().enabled, true, 'The original Fed visibility migrates')
  assert.equal(dom.localStorage.getItem('fyodor.indicators.fed-rate.v1'), 'true', 'Migration preserves the old preference')
  dom.localStorage.removeItem('fyodor.indicators.macro.v2')
  dom.localStorage.setItem('fyodor.indicators.macro.v1', JSON.stringify({ enabled: false, view: 'bad', labourAxis: 'bad',
    series: { coreCpi: { color: 'invalid', lineWidth: 9, visible: false } } }))
  const sanitized = readMacroPreferences()
  assert.equal(sanitized.enabled, false); assert.equal(sanitized.axisTarget, 'rate')
  assert.ok(Object.values(sanitized.series).filter(style => style.visible).length === 4)
  assert.equal(sanitized.series.coreCpi.visible, false); assert.equal(sanitized.series.coreCpi.color, defaultMacroPreferences.series.coreCpi.color)
  dom.localStorage.removeItem('fyodor.indicators.macro.v2')
  dom.localStorage.setItem('fyodor.indicators.macro.v1', JSON.stringify({ enabled: true, view: 'labour', labourAxis: 'unemployment',
    series: { payrolls: { visible: false, color: '#123456', lineWidth: 3 } } }))
  const migrated = readMacroPreferences()
  assert.equal(migrated.axisTarget, 'unemployment')
  assert.equal(migrated.series.payrolls.visible, false); assert.equal(migrated.series.payrolls.color, '#123456')
  assert.equal(migrated.series.payrolls.forecastVisible, true, 'Existing settings adopt payroll forecasts without changing visibility or style')
  assert.equal(migrated.series.rate.forecastVisible, false, 'Other forecast layers start hidden')
  const forecastToggled = toggleMacroForecast(migrated, 'payrolls')
  assert.equal(forecastToggled.series.payrolls.forecastVisible, false)
  assert.equal(forecastToggled.series.payrolls.visible, false, 'F never changes the actual-series eye')
  assert.equal(migrated.series.payrolls.forecastVisible, true, 'F does not mutate the old preference')
  saveMacroPreferences(forecastToggled)
  assert.deepEqual(readMacroPreferences(), forecastToggled, 'Forecast off choices persist')
  assert.ok(Object.values(migrated.series).every(style => !style.numbersVisible), 'Existing settings default to hidden numbers')
  const numbered = toggleMacroNumbers(forecastToggled, 'payrolls')
  assert.equal(numbered.series.payrolls.numbersVisible, true)
  assert.equal(numbered.series.payrolls.visible, false, 'N preserves the series eye')
  assert.equal(numbered.series.payrolls.forecastVisible, false, 'N preserves the forecast choice')
  assert.equal(forecastToggled.series.payrolls.numbersVisible, false, 'N never mutates previous settings')
  saveMacroPreferences(numbered)
  assert.deepEqual(readMacroPreferences(), numbered, 'Number choices survive reload')
  assert.equal(numbered.colorMode, 'custom', 'Existing settings default to Custom Color')
  saveMacroPreferences({ ...numbered, colorMode: 'ap-delta' })
  assert.equal(readMacroPreferences('EURUSD').colorMode, 'ap-delta', 'The mode persists across instruments')
  assert.deepEqual(readMacroPreferences().series, numbered.series, 'Delta mode keeps saved custom colors')
  dom.localStorage.removeItem('fyodor.indicators.macro.v2')
  dom.localStorage.setItem('fyodor.indicators.macro.v1', JSON.stringify({ ...defaultMacroPreferences, groups: { policy: true, labour: false, inflation: false } }))
  const flattened = readMacroPreferences()
  assert.equal(flattened.series.rate.visible, true)
  assert.ok(['payrolls', 'unemployment', 'coreCpi', 'headlineCpi'].every(key => !flattened.series[key].visible), 'Legacy category hides migrate to the individual eyes')
  const revealed = selectMacroMetric(flattened, 'headlineCpi')
  assert.equal(revealed.series.headlineCpi.visible, true); assert.equal(revealed.series.coreCpi.visible, false)
  assert.equal(revealed.series.payrolls.visible, false)
  assert.equal(macroAxis(revealed), 'headlineCpi')
  assert.equal(flattened.series.headlineCpi.visible, false, 'Selection never mutates old settings')
  const toggled = toggleMacroMetric(revealed, 'headlineCpi')
  assert.equal(toggled.series.headlineCpi.visible, false); assert.equal(toggled.series.rate.visible, true)
  saveMacroPreferences(toggled)
  assert.deepEqual(readMacroPreferences(), toggled, 'Per-line visibility round-trips without a hidden category master')
  saveMacroPreferences(defaultMacroPreferences)
  assert.equal(macroAxis({ ...defaultMacroPreferences, axisTarget: 'payrolls', series: Object.fromEntries(Object.entries(defaultMacroPreferences.series).map(([key, style]) => [key, { ...style, visible: key === 'unemployment' }])) }), 'unemployment')
  dom.localStorage.removeItem('fyodor.indicators.macro.v2')
  dom.localStorage.setItem('fyodor.indicators.macro.v1', JSON.stringify({ ...defaultMacroPreferences, axisTarget: 'inflation' }))
  assert.equal(readMacroPreferences().axisTarget, 'coreCpi', 'The former shared CPI axis migrates to Core')
  const onlyHeadline = selectMacroMetric(revealed, 'headlineCpi')
  assert.equal(onlyHeadline.series.coreCpi.visible, false, 'Settings axis selection preserves an independently hidden CPI sibling')

  const { ChartWorkspaceHeader } = await server.ssrLoadModule('./src/terminal-shell/ChartWorkspaceHeader.tsx')
  const header = symbol => React.act(async () => root.render(React.createElement(ChartWorkspaceHeader, { symbol, quote: null, timeframe: 'H1', onSelectTimeframe() {}, onToggleMacro() {}, onOpenMacroSettings() {} })))
  await header('USDX')
  assert.ok(host.querySelector('[aria-label="Show MFDI"]'))
  assert.equal(host.querySelector('[aria-label="MFDI settings"]').getAttribute('aria-haspopup'), 'dialog')
  await header('EURUSD'); assert.ok(host.querySelector('[aria-label="MFDI settings"]'))
  await React.act(async () => root.render(null))

  saveMacroPreferences({...readMacroPreferences(), essentialsVersion:2, workspaceVersion:2, showEventRow:false})
  const { useMacroIndicator } = await server.ssrLoadModule('./src/market-data/indicators/macro/useMacroIndicator.ts')
  let view
  function Harness({ symbol = 'USDX', broker = 'A' }) {
    const next = useMacroIndicator(symbol, broker)
    React.useLayoutEffect(() => { view = next }, [next])
    return null
  }
  const render = props => React.act(async () => root.render(React.createElement(Harness, props)))
  await render({}); assert.equal(requests.length, 0)
  await React.act(async () => view.toggleMacro())
  assert.equal(view.macro.enabled, true); assert.match(view.macro.status, /Loading/)
  await reply(requests[0], { revision: 1, sources: [{ id: 'A', coverage: {} }], collector_error: null })
  const params = new URL(requests[1].url, 'http://localhost').searchParams
  assert.equal(params.get('event_ids'), macroEventIds.slice().sort().join(',')); assert.equal(params.get('currencies'), 'USD')
  assert.equal(params.get('time_basis'), 'chart'); assert.equal(params.get('from_server_seconds'), '0')
  await reply(requests[1], { source_id: 'A', revision: 1, timestamp_convention: 'trade_server_time', time_basis: 'chart',
    event_ids: macroEventIds, events: [event(), scheduledEvent('coreCpi', 1, { release_at: Date.now() + 86400000 })], coverage: {}, next_cursor: null })
  assert.equal(view.macro.history.rate.length, 1)
  assert.equal(view.macro.forecastHistory.rate[0].value, 9, 'Forecast curves reuse the same captured calendar snapshot')
  assert.equal(view.macro.upcoming.length, 1)
  const count = requests.length
  await React.act(async () => view.changeMacro(toggleMacroMetric(selectMacroMetric(view.macroPreferences, 'headlineCpi'), 'rate')))
  await React.act(async () => view.changeMacro(toggleMacroForecast(view.macroPreferences, 'headlineCpi')))
  assert.equal(requests.length, count, 'Individual eyes and axis labels reuse the same five-series snapshot')
  const pairPreferences = view.macroPreferences, pairHistory = view.macro.history, pairRequestCount = requests.length
  await render({ symbol: 'EURUSD' }); assert.equal(view.macro.enabled, true)
  assert.equal(view.macroPreferences, pairPreferences); assert.equal(view.macro.history, pairHistory); assert.equal(requests.length, pairRequestCount, 'Changing pairs reuses the shared MFDI data and settings')
  await render({ symbol: 'USDX', broker: 'B' })
  assert.ok(Object.values(view.macro.history).every(rows => !rows.length), 'Broker changes cannot show old-source data')
  const obsolete = requests.at(-1)
  await React.act(async () => view.toggleMacro()); assert.equal(obsolete.signal.aborted, true)
  await reply(obsolete, { revision: 1, sources: [{ id: 'B' }], collector_error: null })
  assert.equal(requests.at(-1), obsolete)
  await React.act(async () => view.toggleMacro())
  await React.act(async () => root.render(null)); await render({})
  assert.equal(view.macro.enabled, true); assert.equal(view.macroPreferences.axisTarget, 'headlineCpi')
  assert.equal(view.macroPreferences.series.rate.visible, false)
  await React.act(async () => root.render(null))

  const { MacroSettingsDialog } = await server.ssrLoadModule('./src/market-data/indicators/macro/MacroSettingsDialog.tsx')
  const trigger = document.createElement('button'); document.body.append(trigger); trigger.focus()
  let saved = null, closes = 0
  const preferences = { ...defaultMacroPreferences, enabled: true, numberPlacement: 'inside', showReadout: false }
  const open = () => React.act(async () => root.render(React.createElement(MacroSettingsDialog, { preferences, onSave: next => { saved = next }, onClose: () => closes++ })))
  const input = label => host.querySelector(`[aria-label="${label}"]`)
  await open()
  assert.equal(host.querySelector('[role="tab"]'), null)
  assert.equal(host.querySelector('input[type="file"]'), null)
  assert.equal(host.querySelector('[aria-label="Show USD events"]'), null)
  assert.equal(host.querySelector('[aria-label="MFDI currency setup"]'), null)
  await React.act(async () => { const node = input('MFDI value markers'); node.value = 'above'; node.dispatchEvent(new dom.Event('change', { bubbles: true })) })
  await React.act(async () => input('Show MFDI value readout').click())
  const inverse = [...host.querySelectorAll('label')].find(label => label.textContent.includes('Invert unemployment')).querySelector('input')
  assert.equal(inverse.checked, true)
  await React.act(async () => inverse.click())
  await React.act(async () => { const node = input('MFDI line width'); node.value = '3'; node.dispatchEvent(new dom.Event('change', { bubbles: true })) })
  assert.equal(saved, null, 'Appearance edits remain drafts until OK')
  const ok = host.querySelector('button[type="submit"]'); ok.focus()
  await React.act(async () => dom.dispatchEvent(new dom.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })))
  assert.equal(document.activeElement, input('Close MFDI settings'))
  await React.act(async () => host.querySelector('form').dispatchEvent(new dom.Event('submit', { bubbles: true, cancelable: true })))
  assert.equal(saved.numberPlacement, 'above'); assert.equal(saved.showReadout, true)
  assert.equal(saved.invertUnemployment, false)
  assert.equal(saveMacroPreferences(saved), true)
  assert.equal(readMacroPreferences('EURUSD').invertUnemployment, false, 'The setting survives reload and is shared across currencies')
  assert.ok(Object.values(saved.series).every(style => style.lineWidth === 3))
  assert.equal(saved.axisTarget, preferences.axisTarget)
  assert.equal(preferences.series.rate.lineWidth, 2)
  await React.act(async () => root.render(null)); assert.equal(document.activeElement, trigger)
  saved = null; await open()
  await React.act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Reset appearance · all currencies').click())
  await React.act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Cancel').click())
  assert.equal(saved, null); assert.ok(closes >= 2)
  console.log('✓ MFDI: five exact series/units, corrections/clocks, policy/monthly plots, USDX scope, overlay migration, saved individual eyes/five axes, hidden-axis reveal, shared reads, cancellation and appearance draft/save/cancel without duplicate series controls')
} finally {
  await React.act(async () => root.unmount()); await server.close(); await dom.happyDOM.close()
  assert.equal(timers.size, 0)
  for (const [key, descriptor] of previous) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key] }
}
