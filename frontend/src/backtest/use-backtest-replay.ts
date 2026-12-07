import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { timeframeToSeconds } from '../market-data/chart-drawings/position-drawing-geometry'
import type { OhlcBar } from '../market-data/contracts/OhlcBar'
import { replaceRecentBars } from '../market-data/mt5-feed/market-snapshots'
import { bridgeRequest } from '../system-connectivity/bridge-status/bridge-client'
import { matchingCandleFrames, visibleBacktestResult, type CandleFrame, type CandleReplay } from './backtest-replay-candles'
import type { BacktestRun } from './backtest-run'

type Source = { scope: string; candles: OhlcBar[]; run: BacktestRun; generation: number; focus: number }
type Cursor = {
  source: Source
  bars: OhlcBar[]
  index: number
  frame: number
  playing: boolean
  gaps: number
}
type CandleLoad = { source: Source; index: number; retry: number } & ({ open: number; frames: CandleFrame[] } | { error: string })

export const tickSpeeds = [0.10, 0.25, 0.5, 1, 2, 5, 10, 30] as const
export const fastForwardSpeeds = [20, 60, 120] as const
type Speed = { kind: 'ticks'; value: typeof tickSpeeds[number] } | { kind: 'fast-forward'; value: typeof fastForwardSpeeds[number] }
const fastForwardInterval = 100

export function useBacktestReplay(active: boolean, scope: string, ticksAvailable: boolean, onFinish: (run: BacktestRun) => void) {
  const [cursor, setCursor] = useState<Cursor | null>(null)
  const [speed, setSpeed] = useState<Speed>({ kind: 'ticks', value: 2 })
  const [retry, setRetry] = useState(0)
  const [load, setLoad] = useState<CandleLoad | null>(null)
  const focus = useRef(0)
  const saved = useRef<string | null>(null)
  const pause = useCallback(() => setCursor(previous => previous?.playing ? { ...previous, playing: false } : previous), [])
  const current = active && cursor?.source.scope === scope ? cursor : null
  if (cursor && !current) setCursor(null)
  const source = current?.source
  const index = current?.index ?? -1
  const candle = source?.candles[index]
  const duration = source ? timeframeToSeconds(source.run.timeframe) : 0
  const finished = !!source && !candle
  const fastForward = speed.kind === 'fast-forward'
  const page = load && load.source === source && load.index === index && load.retry === retry ? load : null
  const error = !fastForward && page && 'error' in page ? page.error : undefined
  const sample = page && 'frames' in page ? page : null

  useEffect(() => {
    if (!source || !candle || !ticksAvailable || fastForward) return
    const { symbol, timeframe, precision } = source.run
    const query = new URLSearchParams({ symbol, timeframe, start: String(candle.time), generation: String(source.generation) })
    const request = new AbortController()
    const key = { source, index, retry }
    void bridgeRequest<CandleReplay>(`/candle-replay?${query}`, request.signal)
      .then(response => {
        if (!request.signal.aborted) {
          setLoad({ ...key, open: response.open ?? candle.open, frames: matchingCandleFrames(candle, response, precision) })
        }
      })
      .catch((reason: unknown) => {
        if (!request.signal.aborted) setLoad({ ...key, error: reason instanceof Error ? reason.message : 'Unable to load ticks' })
      })
    return () => request.abort()
  }, [source, candle, index, retry, ticksAvailable, fastForward])

  useEffect(() => {
    if (!current?.playing || !candle) return
    if (speed.kind === 'fast-forward') {
      const timer = window.setTimeout(() => {
        const candles = current.source.candles
        const nextIndex = Math.min(candles.length, current.index + speed.value * fastForwardInterval / 1000)
        setCursor(previous => previous === current
          ? { ...current, index: nextIndex, frame: 0, bars: replaceRecentBars(current.bars, candles.slice(current.index, nextIndex)),
              playing: nextIndex < candles.length }
          : previous)
      }, fastForwardInterval)
      return () => window.clearTimeout(timer)
    }
    if (!sample || !ticksAvailable) return
    const frame = sample.frames[current.frame]
    const previousOffset = sample.frames[current.frame - 1]?.[0] ?? 0
    const delay = ((frame?.[0] ?? duration * 1000) - previousOffset) * speed.value / duration
    const timer = window.setTimeout(() => {
      setCursor(previous => {
        if (previous !== current) return previous
        if (frame) {
          const [, high, low, close, updates] = frame
          const partial = { time: candle.time, open: sample.open, high, low, close, tickVolume: updates }
          return { ...current, frame: current.frame + 1, bars: replaceRecentBars(current.bars, [partial]) }
        }
        return { ...current, index: index + 1, frame: 0, bars: replaceRecentBars(current.bars, [candle]),
          playing: index + 1 < current.source.candles.length, gaps: current.gaps + Number(!sample.frames.length) }
      })
    }, Math.max(0, delay))
    return () => window.clearTimeout(timer)
  }, [current, sample, candle, ticksAvailable, duration, speed, index])

  useEffect(() => {
    if (!finished || !source || saved.current === source.run.id) return
    saved.current = source.run.id
    onFinish(source.run)
  }, [finished, source, onFinish])

  const closedBars = useMemo(() => source?.candles.slice(0, index), [source, index])
  const lastClosedTime = closedBars?.at(-1)?.time
  const partial = current?.frame ? current.bars.at(-1) : undefined
  const view = current && source && {
    run: source.run,
    bars: current.bars,
    closedBars: closedBars!,
    result: finished ? source.run.result : visibleBacktestResult(source.run.result, lastClosedTime ?? -Infinity, partial),
    cutoff: partial ? partial.time + (sample?.frames[current.frame - 1]?.[0] ?? 0) / 1000 :
      lastClosedTime !== undefined ? lastClosedTime + duration : source.run.start,
    time: partial?.time ?? candle?.time ?? lastClosedTime,
    focus: source.focus,
    advance: partial ? index : index - 1,
    finished,
    playing: current.playing,
    loading: !fastForward && !finished && !page && ticksAvailable,
    closeOnly: !fastForward && Boolean(sample && !sample.frames.length),
    gaps: current.gaps,
    error,
  }
  return {
    view, speed, setSpeed, pause,
    reset() { setCursor(null); setLoad(null) },
    start(candles: OhlcBar[], run: BacktestRun, generation: number) {
      const start = candles.findIndex(bar => bar.time === run.start)
      setCursor({ source: { scope, candles, run, generation, focus: --focus.current }, bars: candles.slice(0, start),
        index: start, playing: true, frame: 0, gaps: 0 })
    },
    togglePlaying() {
      if (!finished) setCursor(previous => previous && { ...previous, playing: !previous.playing })
    },
    retry() {
      setRetry(value => value + 1)
    },
  }
}
