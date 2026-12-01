import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true, hmr: false } })
const time = date => Date.parse(date) / 1000
const bar = (date, close) => ({ time: time(date), close })

try {
  const { profileCandleStrip, alignProfileCandles } = await server.ssrLoadModule('./src/currency-profile/profile-candles.ts')
  const noon = time('2026-10-27T12:00Z')
  const bars = Array.from({ length: 10 }, (_, index) => ({ time: noon - (9 - index) * 900, close: 100 + index }))
  const live = profileCandleStrip(bars, 'M15', noon + 600)
  assert.deepEqual(live.live, { time: noon, value: 1 / 108 })
  assert.equal(live.previousClose, 108)
  assert.deepEqual(live.closed.map(candle => candle.time), bars.slice(1, -1).reverse().map(candle => candle.time))
  assert.equal(profileCandleStrip(bars, 'M15', noon + 900).live, null, 'Never reuse a closed candle as the live candle')
  assert.equal(profileCandleStrip(bars, 'M15', noon + 900).closed[0].time, noon)

  const daily = [bar('2026-10-16', 100), bar('2026-10-19', 95), bar('2026-10-23', 90),
    bar('2026-10-26', 105), bar('2026-10-27', 108)]
  const weekly = profileCandleStrip(daily, 'W1', noon)
  assert.deepEqual(weekly.live, { time: time('2026-10-26'), value: 0.2 })
  assert.deepEqual(weekly.closed[0], { time: time('2026-10-19'), value: -0.1 })
  assert.equal(profileCandleStrip(daily, 'W1', time('2026-11-02')).live, null)
  assert.equal(profileCandleStrip([bar('2026-10-26', 0), daily.at(-1)], 'D1', noon).live.value, null)

  const newest = { time: time('2026-10-26'), value: .02 }
  const older = { time: time('2026-10-23'), value: -.01 }
  assert.deepEqual(alignProfileCandles([newest, older], [older], 'D1'),
    [[newest, older], [{ time: newest.time, value: null }, older]], 'A missing candle keeps its column in Compare')
  assert.deepEqual(alignProfileCandles([], live.closed, 'M15')[0], live.closed.map(({ time }) => ({ time, value: null })))

  const { ProfileDock } = await server.ssrLoadModule('./src/currency-profile/ProfileDock.tsx')
  const profile = renderToStaticMarkup(React.createElement(ProfileDock, { brokerId: null, generation: 0, connected: false, quotes: [] }))
  assert.equal(profile.match(/<svg /g).length, 8)
  assert.equal(profile.match(/data-live="true"/g).length, 8)
  assert.equal(profile.match(/class="profile-candle"/g).length, 8 * 9)
  assert.match(profile, /aria-label="Profile view".*?aria-pressed="true">Profiles<\/button>.*?aria-pressed="false">Compare<\/button>.*?aria-label="Profile timeframe"/)
  assert.match(profile, /aria-pressed="true">D1<\/button>/)
  assert.match(profile, /<strong id="profile-CHF">CHF — The Silent Banker\.<\/strong> Conservative, discreet/)
  assert.equal(profile.match(/The Silent Banker/g).length, 1)
  assert.doesNotMatch(profile, /Compare preset/)

  console.log('Currency Profile dock, inline copy, flags, candle order, comparison alignment, and weekly aggregation passed.')
} finally {
  await server.close()
}
