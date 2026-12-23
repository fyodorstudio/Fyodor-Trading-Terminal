import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { createServer } from 'vite'
import { Window } from 'happy-dom'

const server = await createServer({ root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  server: { middlewareMode: true, hmr: false } })
const dom = new Window({ url: 'http://localhost:5173' })
const keys = ['window', 'document', 'HTMLElement', 'Node', 'navigator', 'localStorage', 'fetch', 'IS_REACT_ACT_ENVIRONMENT']
const previous = new Map(keys.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
for (const key of keys) Object.defineProperty(globalThis, key, { configurable: true, writable: true,
  value: key === 'window' ? dom : key === 'document' ? dom.document : key === 'IS_REACT_ACT_ENVIRONMENT' ? true : dom[key] })
const { createRoot } = await import('react-dom/client')
const container = document.createElement('div'); document.body.appendChild(container)
const root = createRoot(container)
const timers = new Map(), intervals = new Map(); let timerId = 0
dom.setTimeout = (callback, ms) => { timers.set(++timerId, { callback, ms }); return timerId }
dom.clearTimeout = id => timers.delete(id)
dom.setInterval = (callback, ms) => { intervals.set(++timerId, { callback, ms }); return timerId }
dom.clearInterval = id => intervals.delete(id)
const healthRequests = []
globalThis.fetch = (url, { signal } = {}) => String(url).includes('/health') ? new Promise((resolve, reject) => {
  healthRequests.push(resolve)
  signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
}) :
  Promise.resolve({ ok: true, json: async () => ({ events: [], latest_sequence: 0 }) })
const originalFormatter = Intl.DateTimeFormat; let formatterCount = 0, formatCount = 0
Intl.DateTimeFormat = new Proxy(originalFormatter, {
  construct(target, args) {
    // Vite's asynchronous logger also formats timestamps. Count only the
    // application's UTC 24-hour formatter so dependency-scan timing cannot
    // add a spurious formatting operation to this deterministic work count.
    if(args[1]?.timeZone!=='UTC'||args[1]?.hourCycle!=='h23')return Reflect.construct(target,args)
    formatterCount++
    const formatter = Reflect.construct(target, args), format = formatter.format
    Object.defineProperty(formatter, 'format', { value: (...values) => { formatCount++; return format(...values) } })
    return formatter
  },
  apply(target, thisArg, args) { if(args[1]?.timeZone==='UTC'&&args[1]?.hourCycle==='h23')formatterCount++; return Reflect.apply(target, thisArg, args) },
})
const utc = { mode: 'utc', utcOffsetMinutes: 0 }
const at = Date.UTC(2026, 9, 7, 12)
const realNow = Date.now
let now = realNow()
Date.now = () => now
const entries = Array.from({ length: 200 }, (_, i) => ({ id: String(i), occurredAt: at + i * 1000,
  source: 'Application', action: `Entry ${i}`, severity: 'info' }))
const nativeProps = element => element[Object.getOwnPropertyNames(element).find(key => key.startsWith('__reactProps$'))]
const commits = []

try {
  new Intl.DateTimeFormat('en-US',{hour:'numeric',hour12:true}).format(Date.now())
  assert.equal(formatCount,0,'Unrelated logger formatting must not enter the application work count')
  const { ActivityLogProvider } = await server.ssrLoadModule('./src/system-observability/activity-log/activity-log-store.tsx')
  const { useBridgeStatus } = await server.ssrLoadModule('./src/system-connectivity/bridge-status/use-bridge-status.ts')
  const { ActivityLogPanel } = await server.ssrLoadModule('./src/system-observability/activity-log/ActivityLogPanel.tsx')
  const { DataHeartbeatPanel } = await server.ssrLoadModule('./src/system-connectivity/bridge-status/DataHeartbeatPanel.tsx')
  let clears = 0
  function Harness({ rows, timeDisplay }) {
    const bridge = useBridgeStatus()
    return React.createElement(React.Profiler, { id: 'activity', onRender: (_id, _phase, duration) => commits.push(duration) },
      React.createElement(ActivityLogPanel, { entries: rows, timeDisplay, onClear: () => clears++,
        renderHeartbeat: actions => React.createElement(DataHeartbeatPanel, { ...bridge, clockExtra: actions }) }))
  }
  const render = (rows = entries, timeDisplay = utc) => React.act(async () => root.render(
    React.createElement(ActivityLogProvider, null, React.createElement(Harness, { rows, timeDisplay }))))
  const reply = (missingEventIds = []) => React.act(async () => healthRequests.shift()({ ok: true, json: async () => ({
    api_version: '1', bridge: { started_at: 1, now: Date.now() },
    mt5: { connected: true, process_running: true, generation: 1 },
    calendar: { status: 'live', instance_id: 'A', event_count: 4, missing_event_ids: missingEventIds }, operations: {},
  }) }))
  const cardByLabel = label => [...container.querySelectorAll('.heartbeat-card')].find(card => card.textContent.startsWith(label))
  const bridgeCard = () => cardByLabel('Bridge')
  const runTimer = async ms => {
    const timer = [...timers].find(([, value]) => value.ms === ms)
    assert.ok(timer, `Expected a ${ms}ms timer`)
    timers.delete(timer[0])
    await React.act(async () => { void timer[1].callback() })
  }
  const tickHeartbeat = () => React.act(async () => { for (const timer of intervals.values()) timer.callback() })

  await render(); await reply()
  assert.equal(formatCount, 200)
  assert.equal(formatterCount, 1, 'All initial timestamps share one cached formatter')
  assert.equal(container.querySelectorAll('.activity-row').length, 200)
  assert.match(container.querySelector('.activity-row').textContent, /Entry 199/)
  const firstRow = container.querySelector('.activity-row')
  const log = container.querySelector('[role="log"]')
  const before = formatCount
  const timings = []
  for (let i = 0; i < 3; i++) {
    commits.length = 0
    now += 2_000
    await runTimer(2_000)
    assert.match(bridgeCard().textContent, /Running/, 'Routine probes keep the Bridge card steady')
    if (i === 0) {
      now += 550
      await tickHeartbeat()
      assert.match(bridgeCard().textContent, /Checking/, 'Slow probes still show progress')
    }
    assert.equal(formatCount, before, 'Checking must not recreate any existing log timestamp formatter')
    assert.equal(container.querySelector('[role="log"]'), log)
    assert.equal(container.querySelector('.activity-row'), firstRow)
    timings.push(...commits)
    await reply(i === 0 ? ['999070001'] : [])
    assert.match(bridgeCard().textContent, /Running/)
    if (i === 0) {
      assert.match(cardByLabel('Calendar EA').textContent, /Live · partial/)
      assert.match(cardByLabel('Calendar EA').querySelector('small').title, /999070001/)
    } else assert.doesNotMatch(cardByLabel('Calendar EA').textContent, /partial/)
    assert.equal(formatCount, before, 'The health reply must also retain unchanged rows')
  }
  now += 2_000
  await runTimer(2_000)
  now += 5_000
  await React.act(async () => {
    const timeout = [...timers].filter(([, value]) => value.ms === 5_000).at(-1)
    timers.delete(timeout[0]); timeout[1].callback()
  })
  healthRequests.shift()
  assert.match(bridgeCard().textContent, /Unreachable/)
  now += 2_000
  await runTimer(2_000)
  await reply()
  assert.match(bridgeCard().textContent, /Running/)
  await tickHeartbeat()
  assert.equal(formatCount, before, 'Heartbeat age updates must not rebuild the log')
  await render(entries, { ...utc })
  assert.equal(formatCount, before, 'An equivalent display preference must retain row formatting')

  const next = [...entries.slice(1), { id: 'new', occurredAt: at + 200_000, source: 'Application', action: 'Newest', severity: 'success' }]
  await render(next)
  assert.equal(formatCount, before + 1, 'Appending one entry should format just one new timestamp')
  assert.equal(container.querySelectorAll('.activity-row').length, 200)
  assert.match(container.querySelector('.activity-row').textContent, /Newest/)
  assert.ok(container.querySelector('.activity-row').classList.contains('success'))
  const updated = next.map(entry => entry.id === 'new' ? { ...entry, detail: 'Updated detail' } : entry)
  await render(updated)
  assert.equal(formatCount, before + 1, 'A detail-only edit should preserve its timestamp')
  assert.match(container.querySelector('.activity-row').textContent, /Updated detail/)

  await render(updated, { mode: 'fixed-offset', utcOffsetMinutes: 420 })
  assert.equal(formatCount, before + 201, 'A real timezone change must update all visible timestamps')
  assert.equal(formatterCount, 1, 'UTC and fixed-offset displays share the UTC formatter after shifting the date')
  assert.match(container.querySelector('time').textContent, /19:03:20/)
  assert.equal(container.querySelector('time').dateTime, new Date(at + 200_000).toISOString())
  const applicationToggle = [...container.querySelectorAll('.activity-source-filter label')].find(label => label.textContent === 'Application').querySelector('input')
  await React.act(async () => nativeProps(applicationToggle).onChange())
  assert.equal(container.querySelectorAll('.activity-row').length, 0)
  assert.match(container.querySelector('[role="log"]').textContent, /No activity matches/)
  assert.ok(JSON.parse(localStorage.getItem('fyodor.activity-visible-sources.v2')).every(source => source !== 'Application'))
  await React.act(async () => nativeProps(applicationToggle).onChange())
  assert.equal(container.querySelectorAll('.activity-row').length, 200)
  await React.act(async () => [...container.querySelectorAll('button')].find(button => button.textContent === 'Clear').click())
  assert.equal(clears, 1)
  await render([])
  assert.equal(container.querySelectorAll('.activity-row').length, 0)
  assert.ok([...container.querySelectorAll('button')].find(button => button.textContent === 'Clear').disabled)
  console.log(`Activity: health probes retain 200 row timestamps; one appended row formats once. Probe render samples: ${timings.map(value => value.toFixed(2)).join(', ')} ms (headless, no timing assertion).`)
  console.log('✓ Real health transitions, timer cleanup, heartbeat ages, append/detail updates, timezone changes, source filters, persistence and Clear')
} finally {
  await React.act(async () => root.unmount())
  assert.equal(timers.size, 0); assert.equal(intervals.size, 0)
  Intl.DateTimeFormat = originalFormatter
  Date.now = realNow
  await server.close(); await dom.happyDOM.abort(); dom.close()
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }
}
