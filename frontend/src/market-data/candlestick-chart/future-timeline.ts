import type { ISeriesApi, Time, UTCTimestamp } from 'lightweight-charts'

export const futureTimelineSeconds = 90 * 86400
type Timeline = readonly { time: number }[]
type TimeSeries = Pick<ISeriesApi<'Line', Time>, 'setData'>
// Lightweight Charts bounds scrolling by the last valued series point, even
// when later whitespace exists. An unpainted anchor opens the whole horizon;
// its inert value is never a candle, quote or calculation input. The chart's
// price-space adapter excludes it from autoscaling on the shared price scale.
const horizonAnchor = (time: number) => ({ time: time as UTCTimestamp, value: 0 })

// Old whitespace slots may remain only where real candles now occupy them.
// Removing/correcting those candle times must not leave invented history slots.
function filledSlotsPresent(bars: Timeline, anchor: number, last: number, step: number) {
  let lo = 0, hi = bars.length
  while (lo < hi) { const mid = (lo + hi) >>> 1; if (bars[mid].time <= anchor) lo = mid + 1; else hi = mid }
  for (let time = anchor + step; time <= last; time += step, lo++) {
    if (bars[lo]?.time !== time) return false
  }
  return true
}

type FutureState = { anchor: number; last: number; step: number; end: UTCTimestamp; limit: UTCTimestamp }

export function createFutureTimeline(series: TimeSeries, initialSlots = Infinity) {
  let state: FutureState | null = null

  function write(next: FutureState) {
    const count = Math.round((next.end - next.anchor) / next.step)
    series.setData(Array.from({ length: count }, (_, i) => i === count - 1 ? horizonAnchor(next.end) :
      ({ time: (next.anchor + (i + 1) * next.step) as UTCTimestamp })))
    state = next
  }

  function ensureAhead(slots: number) {
    if (!state || !Number.isFinite(slots) || slots <= 0) return false
    const requested = Math.min(state.limit, state.last + Math.ceil(slots) * state.step)
    if (requested <= state.end) return false
    // Grow geometrically when a user pans, keeping candle spacing exact for
    // native coordinates and amortizing the series replacement.
    const end = Math.min(state.limit, Math.max(requested, state.end + state.end - state.anchor)) as UTCTimestamp
    write({ ...state, end })
    return true
  }
  return {
    endTime: () => state?.end,
    limitTime: () => state?.limit,
    needsMore: (slots: number) => Boolean(state && state.end < state.limit && state.last + Math.ceil(slots) * state.step > state.end),
    ensureAhead,
    clear() {
      if (state) series.setData([])
      state = null
    },
    sync(bars: Timeline, step: number, reset = false, replaced = false) {
      const last = bars.at(-1)?.time
      if (last === undefined || !Number.isFinite(last) || step <= 0 || !Number.isFinite(step)) return
      if (!state || reset || state.step !== step ||
        (last !== state.last && last - state.last !== step) || Math.floor(last / 86400) !== Math.floor(state.anchor / 86400) ||
        (replaced && !filledSlotsPresent(bars, state.anchor, Math.min(last, state.end), step))) {
        // Include the whole 90th calendar day. Keeping its exclusive midnight
        // boundary fixed avoids a native timeline update on every new candle.
        const end = Math.floor(last / 86400) * 86400 + futureTimelineSeconds + 86400
        const count = Math.ceil((end - last) / step) - 1
        const retained = !reset && state?.step === step ? Math.ceil((state.end - last) / step) : 0
        // Short timelines can keep one fixed anchor for the day.
        const loaded = count <= initialSlots * 2 ? count : Math.min(count, Math.max(initialSlots, retained))
        write({ anchor: last, last, step, end: (last + loaded * step) as UTCTimestamp, limit: (last + count * step) as UTCTimestamp })
        return true
      } else if (last !== state.last) {
        state.last = last
        return ensureAhead(64)
      }
      return false
    },
  }
}
