import { bridgeRequest } from '../../system-connectivity/bridge-status/bridge-client'
import type { OhlcBar } from '../contracts/OhlcBar'

export type CandleFrame = [offsetMs: number, high: number, low: number, close: number, updates: number, intervalHigh?: number, intervalLow?: number]
type CandleReplay = { open?: number; frames: CandleFrame[]; ranges?: [high: number, low: number][] }
export type ReplayInstrument = { symbol: string; timeframe: string; generation: number; precision: number; ticksAvailable: boolean
  detailed?: boolean; terminalId?: string | null }

export function matchingCandleFrames(recorded: OhlcBar, sample: CandleReplay, precision: number): CandleFrame[] {
  const last = sample.frames.at(-1)
  if (!last || sample.open === undefined) return []
  const samePrice = (a: number, b: number) => Math.abs(a - b) <= 0.5 * 10 ** -precision
  return samePrice(recorded.open, sample.open) && samePrice(recorded.high, last[1]) &&
    samePrice(recorded.low, last[2]) && samePrice(recorded.close, last[3]) ? sample.frames : []
}

export async function readCandleFrames(candle: OhlcBar, { symbol, timeframe, generation, precision, detailed, terminalId }: Omit<ReplayInstrument, 'ticksAvailable'>,
  signal: AbortSignal) {
  const query = new URLSearchParams({ symbol, timeframe, start: String(candle.time), generation: String(generation) })
  if (detailed) query.set('detailed', 'true')
  const sample = await bridgeRequest<CandleReplay>(`/candle-replay?${query}`, signal, 'GET', { terminalId })
  const matching = matchingCandleFrames(candle, sample, precision)
  const frames = matching.map<CandleFrame>(([offset, high, low, close, updates], index) => {
    const range = sample.ranges?.[index]
    return range ? [offset, high, low, close, updates, ...range] : [offset, high, low, close, updates]
  })
  return { open: sample.open ?? candle.open, frames }
}

export function candleFrameDelay(frames: CandleFrame[], frameCount: number, duration: number, secondsPerCandle: number) {
  const offset = frames[frameCount]?.[0] ?? duration * 1000
  const previous = frames[frameCount - 1]?.[0] ?? 0
  return Math.max(0, (offset - previous) * secondsPerCandle / duration)
}
