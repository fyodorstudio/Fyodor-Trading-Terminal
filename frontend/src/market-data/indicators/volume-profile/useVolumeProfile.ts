import { useEffect, useMemo, useRef, useState } from 'react'
import { useBridgeConnection } from '../../../system-connectivity/bridge-status/bridge-status-context'
import { bridgeRequest, bridgeResponse } from '../../../system-connectivity/bridge-status/bridge-client'
import { buildTickProfile, mergeTickLevels, type ProfileRowResolution, type ProfileWindow, type TickLevel } from './volume-profile'

type TickPage = { digits: number; levels: TickLevel[]; missing_minutes: number | null; source_generation: number }
type HistoryFrame = {
  digits: number | null; levels: TickLevel[]; source_generation: number
  done: boolean; incomplete: boolean; checked: number; total: number
}
type Reading = {
  key: string; scope: string; to: number; splitTicks: boolean
  ticks: { digits: number; levels: ReturnType<typeof mergeTickLevels> } | null
  loading: boolean; incomplete: boolean; failed: boolean; checked: number; total: number
}
const secondsPerDay = 86_400

async function readHistory(query: URLSearchParams, signal: AbortSignal, terminalId: string | null, onFrame: (frame: HistoryFrame) => void) {
  const response = await bridgeResponse(`/volume-profile/range?${query}`, signal, 'application/x-ndjson', 'GET', { terminalId })
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Tick history stream unavailable')
  const decoder = new TextDecoder()
  let pending = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      pending += decoder.decode(value, { stream: !done })
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) if (line.trim()) onFrame(JSON.parse(line) as HistoryFrame)
      if (done) {
        if (pending.trim()) onFrame(JSON.parse(pending) as HistoryFrame)
        break
      }
    }
  } catch (error) {
    if (!signal.aborted) await reader.cancel().catch(() => {})
    throw error
  } finally { reader.releaseLock() }
}

function subtractWindow(window: ProfileWindow, other: ProfileWindow) {
  return [{ from: window.from, to: Math.min(window.to, other.from) },
    { from: Math.max(window.from, other.to), to: window.to }].filter(edge => edge.from < edge.to)
}

export function useVolumeProfile(symbol: string, scope: string, generation: number, offset: number, range: ProfileWindow | null,
  refreshLive = true, moving = false, refreshInterval = 20_000, keepPrevious = false, splitTicks = false, rowResolution?: ProfileRowResolution) {
  const { terminalId } = useBridgeConnection()
  const [reading, setReading] = useState<Reading | null>(null)
  const [retry, setRetry] = useState({ window: '', version: 0 })
  const [rollover, setRollover] = useState(0)
  const desiredFrom = range?.from, desiredTo = range?.to
  const [sample, setSample] = useState<{ scope: string; from: number; to: number } | null>(null)
  const desired = useRef(sample)
  const sampleTimer = useRef<number | null>(null)
  const movingRequest = useRef(false)
  const aggregate = useRef<{ scope: string; splitTicks: boolean; from: number; to: number; digits: number; levels: ReturnType<typeof mergeTickLevels> } | null>(null)
  useEffect(() => {
    if (!moving || desiredFrom === undefined || desiredTo === undefined) return
    desired.current = { scope, from: desiredFrom, to: desiredTo }
    function sampleViewport() {
      if (movingRequest.current) { sampleTimer.current = window.setTimeout(sampleViewport, 90); return }
      sampleTimer.current = null
      setSample(desired.current)
    }
    if (sampleTimer.current === null) sampleTimer.current = window.setTimeout(sampleViewport, 90)
  }, [moving, scope, desiredFrom, desiredTo])
  useEffect(() => () => { if (sampleTimer.current !== null) window.clearTimeout(sampleTimer.current); sampleTimer.current = null }, [])
  const sampled = moving && sample?.scope === scope && desiredFrom !== undefined && desiredTo !== undefined && (refreshLive || sample.to <= desiredTo) ? sample : range
  const from = sampled?.from, to = sampled?.to
  const windowKey = sampled ? `${scope}:${from}:${to}:${splitTicks}` : ''
  const attempt = windowKey === retry.window ? retry.version : 0
  const key = windowKey ? `${windowKey}:${attempt}:${rollover}` : ''

  useEffect(() => {
    if (from === undefined || to === undefined) return
    const requestedEnd = to
    const controller = new AbortController()
    const { signal } = controller
    const chartNow = () => Date.now() / 1000 + offset
    const startOfDay = () => Math.floor(chartNow() / secondsPerDay) * secondsPerDay
    const today = startOfDay()
    const historyEnd = Math.min(to, today)
    const liveFrom = Math.max(from, today)
    const liveEnd = Math.min(to, today + secondsPerDay)
    let history: HistoryFrame | undefined
    let live: TickPage | undefined
    let historyLoading = from < historyEnd
    let liveLoading = liveFrom < liveEnd && liveFrom < chartNow()
    let historyFailed = false, liveFailed = false
    let retryLive = attempt > 0
    let timer = 0

    function windowQuery(start: number, end: number) {
      const query = new URLSearchParams({ symbol, start: String(start), end: String(end), broker_offset: String(offset) })
      if (splitTicks) query.set('split_ticks', 'true')
      return query
    }

    function publish() {
      if (signal.aborted) return
      const digits = history?.digits ?? live?.digits
      const historicalLevels = mergeTickLevels(new Map(), history?.levels ?? [])
      const differentPrecision = !!live && live.digits !== digits
      const levels = live && !differentPrecision ? mergeTickLevels(new Map(historicalLevels), live.levels) : historicalLevels
      const next: Reading = {
        key, scope, to: requestedEnd, splitTicks,
        ticks: digits === undefined || !levels.size ? null : { digits, levels },
        loading: historyLoading || liveLoading,
        failed: historyFailed || liveFailed,
        incomplete: historyFailed || liveFailed || Boolean(history?.incomplete) || differentPrecision || (!!live && live.missing_minutes !== 0),
        checked: history?.checked ?? 0, total: history?.total ?? 0,
      }
      if (moving && history?.done && !history.incomplete && history.digits !== null)
        aggregate.current = { scope, splitTicks, from: from!, to: historyEnd, digits: history.digits, levels: historicalLevels }
      setReading(previous => next.loading && previous?.scope === scope && previous.splitTicks === splitTicks &&
        (keepPrevious ? Boolean(previous.ticks) : refreshLive ? !next.ticks : previous.to <= next.to)
        ? { ...next, ticks: previous.ticks, to: previous.to } : next)
    }
    async function loadHistory() {
      if (!historyLoading) return
      const query = windowQuery(from!, historyEnd)
      if (attempt) query.set('retry', 'true')
      try {
        await readHistory(query, signal, terminalId, frame => {
          if (signal.aborted || frame.source_generation !== generation) return
          history = frame
          historyLoading = !frame.done
          publish()
        })
        historyFailed = !history?.done
      } catch { historyFailed = true }
      historyLoading = false
      publish()
    }
    async function loadLive() {
      if (liveFrom >= liveEnd || liveFrom >= chartNow()) return
      try {
        const query = windowQuery(liveFrom, liveEnd)
        if (retryLive) query.set('retry', 'true')
        retryLive = false
        const page = await bridgeRequest<TickPage>(`/volume-profile?${query}`, signal, 'GET', { terminalId })
        liveFailed = page.source_generation !== generation
        if (!liveFailed) live = page
      } catch { liveFailed = true }
      liveLoading = false
      publish()
    }
    async function refresh() {
      if (startOfDay() !== today) {
        setRollover(value => value + 1)
        return
      }
      await loadLive()
      if (!signal.aborted) timer = window.setTimeout(refresh, refreshInterval)
    }
    async function loadMovingHistory() {
      const previous = aggregate.current
      if (moving && historyLoading && !attempt && previous?.scope === scope && previous.splitTicks === splitTicks && from! < previous.to && previous.from < historyEnd) {
        const next = { from: from!, to: historyEnd }
        const edges = [...subtractWindow(previous, next).map(edge => ({ ...edge, sign: -1 })),
          ...subtractWindow(next, previous).map(edge => ({ ...edge, sign: 1 }))]
        try {
          const levels = new Map(previous.levels)
          for (const edge of edges) {
            let result: HistoryFrame | undefined
            await readHistory(windowQuery(edge.from, edge.to), signal, terminalId,
              frame => { if (frame.done && frame.source_generation === generation) result = frame })
            if (!result || result.incomplete || (result.digits !== null && result.digits !== previous.digits)) throw new Error('Incomplete tick slice')
            mergeTickLevels(levels, result.levels, edge.sign)
          }
          history = { digits: previous.digits, levels: [...levels].map(([price, counts]) => [price, ...counts]),
            checked: 0, total: 0, done: true, incomplete: false, source_generation: generation }
          historyLoading = false
          publish()
          return
        } catch { if (signal.aborted) return }
      }
      await loadHistory()
    }
    async function load() {
      if (moving) movingRequest.current = true
      try { await Promise.all([loadMovingHistory(), loadLive()]) }
      finally { if (moving && !signal.aborted) movingRequest.current = false }
      if (signal.aborted) return
      publish()
      if (refreshLive && liveFrom < liveEnd) timer = window.setTimeout(refresh, refreshInterval)
    }
    timer = window.setTimeout(load, moving ? 0 : 175)
    return () => { controller.abort(); window.clearTimeout(timer); if (moving) movingRequest.current = false }
  }, [key, scope, from, to, symbol, generation, offset, attempt, refreshLive, moving, refreshInterval, keepPrevious, splitTicks, terminalId])

  const ticks = reading?.ticks
  const profile = useMemo(() => ticks ? buildTickProfile(ticks.levels, ticks.digits, rowResolution) : null, [ticks, rowResolution])
  const currentReading = key && reading?.key === key && from === desiredFrom && to === desiredTo ? reading : null
  const current = useMemo(() => currentReading && { ...currentReading, profile }, [currentReading, profile])
  return { current,
    profile: reading?.scope === scope && reading.splitTicks === splitTicks &&
      (refreshLive || (to !== undefined && (keepPrevious || reading.to <= to))) ? profile : null,
    retry: () => setRetry({ window: windowKey, version: attempt + 1 }) }
}
