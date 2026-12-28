import { useCallback, useEffect, useInsertionEffect, useMemo, useRef, useState } from 'react'
import type { OhlcBar } from '../contracts/OhlcBar'
import { changedRecentBarStart, recordRecentBarChange } from '../mt5-feed/market-snapshots'
import { candleFrameDelay, readCandleFrames, type CandleFrame, type ReplayInstrument } from './replay-candle-frames'
import { fastForwardInterval, type ChartReplaySpeed } from './replay-speeds'

const initialLookback = 100
type TickProgress = { frames: CandleFrame[]; open: number; frame: number; time: OhlcBar['time'] }
type ReplayPosition = {
  scope: string; time: number; playing: boolean; seekRevision: number; focusRevision: number | null; advanceRevision?: number
  anchor?: number; tick?: TickProgress
}
type CandleLoad = { scope: string; candle: OhlcBar; retry: number; detailed: boolean } & ({ open: number; frames: CandleFrame[] } | { error: string })
type ReplaySnapshot = { scope: string; source: OhlcBar[]; closedBars: OhlcBar[]; bars: OhlcBar[] }

export function useChartReplay(open: boolean, scope: string, source: OhlcBar[], step: number, offset: number,
  suspended: boolean, { ticksAvailable, symbol, timeframe, generation, precision, detailed = false, terminalId }: ReplayInstrument) {
  const [position, setPosition] = useState<ReplayPosition | null>(null)
  const [pickerScope, setPickerScope] = useState<string | null>(null)
  const [speed, setSpeed] = useState<ChartReplaySpeed>({ kind: 'standard', value: 1 })
  const [load, setLoad] = useState<CandleLoad>()
  const [retry, setRetry] = useState(0)
  const [jump, setJump] = useState(1)
  const [timelineHidden, setTimelineHidden] = useState(true)
  const [observed, setObserved] = useState(Date.now)
  const now = observed / 1000 + offset
  const scopedPosition = position?.scope === scope ? position : null
  const cursor = suspended ? null : scopedPosition
  if (position && !scopedPosition) setPosition(null)
  const picking = open && pickerScope === scope
  if (pickerScope && !picking) setPickerScope(null)
  const last = source.at(-1)
  const latest = source.length - (last && last.time + step > now ? 2 : 1)
  const anchor = cursor?.anchor ?? null
  const start = anchor !== null && latest >= 0 ? findCandle(source, anchor, latest) : Math.max(0, latest - initialLookback)
  const closedIndex = cursor && latest >= 0 ? findCandle(source, cursor.time, latest) : latest
  const nextCandle = cursor && closedIndex < latest ? source[closedIndex + 1] : undefined
  const tick = cursor?.tick?.time === nextCandle?.time ? cursor?.tick : undefined
  const index = closedIndex + Number(Boolean(tick))
  const playing = cursor?.playing === true && nextCandle !== undefined
  const partial = useMemo(() => {
    if (!tick) return undefined
    const [at, high, low, close, tickVolume] = tick.frames[tick.frame - 1]
    const bar: OhlcBar = { time: tick.time, open: tick.open, high, low, close, tickVolume }
    return { ...tick, at, bar }
  }, [tick])
  const active = cursor !== null && closedIndex >= 0
  const end = !active ? null : partial ? partial.time + partial.at / 1000 : source[closedIndex].time + step
  const forming = partial?.bar
  const closedBars = useMemo(() => active ? source.slice(0, closedIndex + 1) : source, [active, source, closedIndex])
  const bars = useMemo(() => forming ? [...closedBars, forming] : closedBars, [closedBars, forming])
  const committed = useRef<ReplaySnapshot | null>(null)
  // Register the shared prefix before child chart layout effects apply the new snapshot.
  useInsertionEffect(() => {
    const prior = active && committed.current?.scope === scope ? committed.current : null
    committed.current = active ? { scope, source, closedBars, bars } : null
    const prefix = prior ? (source === prior.source ? source.length : changedRecentBarStart(source, prior.source) ?? 0) : 0
    if (prior && closedBars.length >= prior.closedBars.length && prefix >= prior.closedBars.length) {
      recordRecentBarChange(prior.closedBars, closedBars, prior.closedBars.length)
      if (bars.length >= prior.bars.length) recordRecentBarChange(prior.bars, bars, prior.closedBars.length)
    }
  }, [active, scope, source, closedBars, bars])
  const ticks = speed.kind === 'ticks'
  const page = load && load.scope === scope && load.candle === nextCandle && load.retry === retry && load.detailed === detailed ? load : undefined
  const sample = tick ?? (page && 'frames' in page ? page : undefined)
  const error = ticks && !tick && page && 'error' in page ? page.error : undefined

  const watchClock = open || suspended || cursor !== null
  useEffect(() => {
    if (!watchClock) return
    const timer = window.setInterval(() => setObserved(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [watchClock])

  useEffect(() => {
    if (!ticks || !nextCandle || !ticksAvailable || tick) return
    const request = new AbortController()
    const key = { scope, candle: nextCandle, retry, detailed }
    void readCandleFrames(nextCandle, { symbol, timeframe, generation, precision, detailed, terminalId }, request.signal)
      .then(result => { if (!request.signal.aborted) setLoad({ ...key, ...result }) })
      .catch((reason: unknown) => {
        if (!request.signal.aborted) setLoad({ ...key, error: reason instanceof Error ? reason.message : 'Unable to load ticks' })
      })
    return () => request.abort()
  }, [ticks, nextCandle, ticksAvailable, tick, scope, retry, symbol, timeframe, generation, precision, detailed, terminalId])

  useEffect(() => {
    if (!playing || !cursor || !nextCandle || (speed.kind === 'ticks' && (!ticksAvailable || !sample))) return
    const frame = tick?.frame ?? 0
    const delay = speed.kind === 'ticks' && sample ? candleFrameDelay(sample.frames, frame, step, speed.value)
      : speed.kind === 'fast-forward' ? fastForwardInterval : 1000 / speed.value
    const timer = window.setTimeout(() => {
      setPosition(current => {
        if (current !== cursor) return current
        const revision = current.advanceRevision ?? 0
        if (speed.kind === 'ticks' && sample && frame < sample.frames.length) {
          return { ...current, tick: { time: nextCandle.time, open: sample.open, frames: sample.frames, frame: frame + 1 },
            advanceRevision: revision + Number(frame === 0) }
        }
        const stride = speed.kind === 'fast-forward' ? speed.value * fastForwardInterval / 1000 : 1
        const at = Math.min(latest, closedIndex + stride)
        return { ...current, time: source[at].time, tick: undefined, playing: at < latest,
          advanceRevision: revision + Number(at > index) }
      })
    }, delay)
    return () => window.clearTimeout(timer)
  }, [playing, cursor, nextCandle, speed, ticksAvailable, sample, tick, step, latest, closedIndex, source, index])

  const pause = useCallback(() => {
    setPosition(current => current?.playing ? { ...current, playing: false } : current)
  }, [])

  const cancelPicking = useCallback(() => setPickerScope(null), [])

  function setIndex(target: number, play = false, focus = true) {
    if (latest < 0) return
    const at = Math.max(0, Math.min(latest, target))
    const time = source[at].time
    setPosition(current => {
      const previous = current?.scope === scope ? current : null
      const forwardStep = !focus && previous !== null && time > previous.time
      return { scope, time, playing: play && at < latest,
        anchor: previous?.anchor, seekRevision: (current?.seekRevision ?? 0) + 1,
        focusRevision: focus ? (current?.focusRevision ?? 0) + 1 : current?.focusRevision ?? null,
        advanceRevision: forwardStep ? (previous.advanceRevision ?? 0) + 1 : previous?.advanceRevision }
    })
  }

  const pickAnchor = useCallback((time: number) => {
    if (!picking || latest < 0) return false
    const candle = source[findCandle(source, time, latest)]
    if (candle.time !== time || candle.closeOnly) return false
    cancelPicking()
    setPosition(current => ({ scope, time, anchor: time, playing: false, seekRevision: (current?.seekRevision ?? 0) + 1,
      focusRevision: current?.focusRevision ?? null }))
    return true
  }, [picking, latest, source, scope, cancelPicking])

  return {
    bars, closedBars, partial, end, observedTime: now, seekRevision: cursor?.seekRevision ?? null, index, latest, playing, speed, setSpeed, pause,
    ticksAvailable,
    closeOnlyPlayback: ticks && (sample?.frames.length === 0 || nextCandle?.closeOnly === true),
    tickError: error, retryTicks() { setRetry(value => value + 1) },
    focusRevision: cursor?.focusRevision ?? null, advanceRevision: cursor?.advanceRevision ?? null,
    anchor, picking, pickAnchor, cancelPicking, jump, timelineHidden, setTimelineHidden,
    setJump(value: number) { if (Number.isSafeInteger(value) && value > 0) setJump(value) },
    stepBy(direction: -1 | 1) { cancelPicking(); setIndex((direction > 0 ? closedIndex : index) + direction * jump, false, false) },
    startPicking() { pause(); setPickerScope(scope) },
    seek(target: number) { cancelPicking(); setIndex(target) },
    togglePlay() {
      cancelPicking()
      if (playing) pause()
      else if (cursor && closedIndex < latest) setPosition({ ...cursor, playing: true })
      else setIndex(start, true)
    },
    returnToLive() { cancelPicking(); setPosition(null) },
  }
}

function findCandle(bars: readonly OhlcBar[], time: number, last: number) {
  let left = 0, right = last + 1
  while (left < right) {
    const middle = (left + right) >>> 1
    if (bars[middle].time <= time) left = middle + 1
    else right = middle
  }
  return Math.max(0, left - 1)
}
