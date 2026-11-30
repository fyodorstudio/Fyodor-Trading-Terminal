import { useEffect, useRef, useState } from 'react'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { drawingTimeToLogical } from '../../chart-drawings/drawing-coordinates'
import { movingProfileWindow, type ProfileRow, type TickProfile } from './volume-profile'
import { bandPrice, crossesProfileBand, profileBandDistance, profileLevelContext, type ProfileMonitor, type ProfileMonitorReading } from './volume-profile-alerts'
import { useVolumeProfile } from './useVolumeProfile'

type Snapshot = { time: number; profile: TickProfile | null; position: string }
type Previous = { time: number; poc: ProfileRow }
type Progress = {
  target: number; start: number; last: Snapshot | null; previous?: Previous
  searchBefore?: number; searchFinished?: boolean
}

export function ReplayProfileAlertMonitor({ monitor, bars, index, step, lookback, generation, offset, precision, onEvents, onReading }: {
  monitor: ProfileMonitor; bars: readonly OhlcBar[]; index: number; step: number; lookback: number
  generation: number; offset: number; precision: number
  onEvents: (symbol: string, events: string[], replay: boolean) => void
  onReading: (key: string, reading: ProfileMonitorReading | null) => void
}) {
  const key = `replay:${monitor.broker}:${monitor.symbol}`
  const scope = `${key}:${generation}:${step}:${lookback}`
  const target = bars[index].time
  const [progress, setProgress] = useState<Progress>(() => ({ start: target, target, last: null }))
  const activeProgress: Progress = target < progress.target ? { start: target, target, last: null }
    : target > progress.target ? { ...progress, target } : progress
  if (activeProgress !== progress) setProgress(activeProgress)
  const { last, previous, start, searchBefore, searchFinished } = activeProgress
  const lastIndex = last ? Math.floor(drawingTimeToLogical(last.time, bars, step) ?? -1) : -1
  const nextIndex = Math.max(0, last ? lastIndex + 1 : Math.ceil(drawingTimeToLogical(start, bars, step) ?? index))
  const pending = bars[nextIndex] && nextIndex <= index ? bars[nextIndex] : null
  const candlesNeeded = Math.ceil(lookback * 60 / step)
  const range = pending && nextIndex + 1 >= candlesNeeded ? movingProfileWindow(bars, step, lookback, nextIndex + 0.5) : null
  const current = useVolumeProfile(monitor.symbol, scope, generation, offset, range, false).current
  const currentPoc = last?.profile ? bandPrice(last.profile.poc, precision) : undefined
  const searchIndex = Math.floor(searchBefore === undefined ? lastIndex : drawingTimeToLogical(searchBefore, bars, step) ?? lastIndex) - 1
  const searching = !pending && !previous && !searchFinished && currentPoc !== undefined && searchIndex + 1 >= candlesNeeded
  const olderRange = searching ? movingProfileWindow(bars, step, lookback, searchIndex + 0.5) : null
  const older = useVolumeProfile(monitor.symbol, `${scope}:previous`, generation, offset, olderRange, false).current
  const processed = useRef<number | null>(null)

  useEffect(() => () => onReading(key, null), [key, onReading])
  useEffect(() => {
    if (!pending) return
    if (!last) processed.current = null
    if ((range && (!current || current.loading)) || processed.current === pending.time) return
    processed.current = pending.time
    const profile = current && !current.incomplete ? current.profile : null
    const nextPoc = profile ? bandPrice(profile.poc, precision) : undefined
    const priorPoc = last?.profile ? bandPrice(last.profile.poc, precision) : undefined
    const events: string[] = []
    let newPrevious = previous
    if (last?.profile && priorPoc !== undefined && nextPoc !== undefined && priorPoc !== nextPoc) {
      newPrevious = { time: last.time, poc: last.profile.poc }
      if (monitor.pocChanges) events.push(`POC changed ${priorPoc} → ${nextPoc}`)
    }
    if (last?.profile && profile && bars[lastIndex]) {
      for (const row of last.profile.rows) {
        if (row.node && monitor.nodes.includes(row.node) && crossesProfileBand(row, bars[lastIndex].close, pending.close))
          events.push(`Price reached ${row.node} at ${bandPrice(row, precision)}`)
      }
    }
    if (events.length) onEvents(monitor.symbol, events, true)
    const position = !range ? 'Not enough candle history' : current?.incomplete ? 'Tick history incomplete' : 'No ticks in this range'
    setProgress(state => ({ ...state, last: { time: pending.time, profile, position }, previous: profile ? newPrevious : undefined,
      searchBefore: profile && last?.profile ? state.searchBefore : undefined,
      searchFinished: profile && last?.profile ? state.searchFinished : undefined }))
  }, [pending, current, range, last, previous, precision, monitor, bars, lastIndex, onEvents])

  if (searching && older && !older.loading) {
    const earlier = older.profile && !older.incomplete ? older.profile.poc : undefined
    const time = bars[searchIndex].time
    setProgress(state => earlier === undefined ? { ...state, searchFinished: true }
      : bandPrice(earlier, precision) === currentPoc ? { ...state, searchBefore: time }
      : { ...state, previous: { time, poc: earlier } })
  }

  useEffect(() => {
    const candle = last && bars[lastIndex]
    const levels = profileLevelContext(last?.profile?.rows ?? [], candle?.close, precision)
    const previousIndex = previous ? drawingTimeToLogical(previous.time, bars, step) : null
    onReading(key, {
      price: candle ? candle.close.toFixed(precision) : undefined, priceLabel: 'Close',
      position: pending ? 'Updating replay profile…' : levels ? '' : last?.position ?? 'Loading replay profile…',
      levels, confirmedPoc: currentPoc, previousPoc: previous ? bandPrice(previous.poc, precision) : undefined,
      pocDistance: profileBandDistance(last?.profile?.poc, candle?.close, precision),
      previousPocDistance: profileBandDistance(previous?.poc, candle?.close, precision),
      previousPocAge: previousIndex !== null && Number.isInteger(previousIndex) && lastIndex > previousIndex ? lastIndex - previousIndex : undefined,
    })
  }, [last, lastIndex, previous, currentPoc, bars, step, precision, pending, key, onReading])
  return null
}
