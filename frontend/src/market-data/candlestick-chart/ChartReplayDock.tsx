import { useId } from 'react'
import { formatChartCrosshairTime } from '../../appearance/time-display/time-display-preference'
import { useDisplayClock } from '../../appearance/time-display/useDisplayClock'
import type { OhlcBar } from '../contracts/OhlcBar'
import type { useChartReplay } from './use-chart-replay'
import type { useManualReplayTrades } from './use-manual-replay-trades'
import { ManualReplayTradeTable } from './ManualReplayTradeTable'
import { ReplaySpeed } from './ReplaySpeed'
import { ReplayStrategy } from './ReplayStrategy'
import './chart-replay.css'

type Props = {
  source: OhlcBar[]
  replay: ReturnType<typeof useChartReplay>
  manual: ReturnType<typeof useManualReplayTrades>
  precision: number
  historyLoading: boolean
  hasEarlier: boolean
  loadEarlier: () => void
  onPickStart: () => void
  onPickTrade: (side: 'long' | 'short') => void
}

export function ChartReplayDock({ source, replay, manual, precision, historyLoading, hasEarlier, loadEarlier, onPickStart, onPickTrade }: Props) {
  const clock = useDisplayClock()
  const timelineId = useId()
  const current = replay.index < 0 ? null : source[replay.index]
  const label = (bar: OhlcBar) => formatChartCrosshairTime(bar.time, clock.preference, clock.scope)
  return <section className="chart-replay" aria-label="Chart replay" onKeyDown={event => {
    if (replay.end === null || replay.picking || manual.picking || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || (event.target as HTMLElement).closest('input, select, textarea, [contenteditable="true"]')) return
    if (event.key === ' ') {
      if ((event.target as HTMLElement).closest('button')) return
      event.preventDefault()
      if (!event.repeat) replay.togglePlay()
      return
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    replay.stepBy(event.key === 'ArrowLeft' ? -1 : 1)
  }}>
    <header className="chart-replay-controls">
      <button type="button" aria-label="Choose replay start on chart" title="Choose replay start on chart"
        aria-pressed={replay.picking} disabled={replay.latest < 0} onClick={replay.picking ? replay.cancelPicking : onPickStart}>⌖</button>
      <button type="button" disabled={!current || !!manual.picking} aria-label="Previous candle" onClick={() => replay.stepBy(-1)}>◀</button>
      <button type="button" disabled={!!manual.picking || replay.latest < 1 || (replay.anchor === current?.time && replay.index === replay.latest)}
        onClick={replay.togglePlay}>{replay.playing ? 'Pause' : 'Play'}</button>
      <button type="button" disabled={!!manual.picking || replay.end === null || (!replay.partial && replay.index >= replay.latest)} aria-label="Next candle"
        onClick={() => replay.stepBy(1)}>▶</button>
      <label>Jump by <input type="number" min="1" step="1" inputMode="numeric" value={replay.jump}
        onChange={event => replay.setJump(event.target.valueAsNumber)} /> candles</label>
      <ReplaySpeed speed={replay.speed} onChange={replay.setSpeed} ticksAvailable={replay.ticksAvailable} closeOnly={replay.closeOnlyPlayback} />
      <output>{replay.picking ? 'Click a completed candle · Esc to cancel' : replay.end !== null && current ? label(current) : 'Live'}</output>
      <div className="replay-settings-actions">
        <button type="button" aria-expanded={!replay.timelineHidden} aria-controls={timelineId}
          onClick={() => replay.setTimelineHidden(!replay.timelineHidden)}>{replay.timelineHidden ? 'Show timeline' : 'Hide timeline'}</button>
        <ReplayStrategy settings={manual.settings} onChange={manual.updateStrategy} entriesUnavailable={manual.strategyEntriesUnavailable} />
        <button type="button" disabled={replay.end === null} onClick={() => { manual.reset(); replay.returnToLive() }}>Return to live</button>
      </div>
      {hasEarlier && <button type="button" disabled={historyLoading} onClick={loadEarlier}>
        {historyLoading ? 'Loading earlier candles…' : 'Load earlier candles'}
      </button>}
    </header>
    {replay.speed.kind === 'ticks' && !replay.ticksAvailable && <small>MT5 historical ticks are unavailable for this instrument.</small>}
    {replay.tickError && <div className="replay-ticks-error" role="status">{replay.tickError} <button type="button" onClick={replay.retryTicks}>Retry</button></div>}
    <div className="chart-replay-ruler" id={timelineId} hidden={replay.timelineHidden}>
      <input type="range" aria-label="Replay playhead" aria-valuetext={current ? label(current) : 'No completed candles loaded'}
        min={0} max={Math.max(1, replay.latest)} value={Math.max(0, replay.index)} disabled={replay.latest < 1}
        onChange={event => { manual.cancelPicking(); replay.seek(event.target.valueAsNumber) }} />
      {replay.latest >= 0 && <div className="chart-replay-endpoints"><span>{label(source[0])}</span><span>{label(source[replay.latest])}</span></div>}
    </div>
    <div className="replay-trade-controls" role="group" aria-label={manual.mode === 'live' ? 'Live paper trade' : 'Manual replay trade'}>
      <button type="button" data-side="long" disabled={!manual.canEnter} aria-pressed={manual.picking === 'long'}
        onClick={() => manual.picking === 'long' ? manual.cancelPicking() : onPickTrade('long')}>Long</button>
      <button type="button" data-side="short" disabled={!manual.canEnter} aria-pressed={manual.picking === 'short'}
        onClick={() => manual.picking === 'short' ? manual.cancelPicking() : onPickTrade('short')}>Short</button>
      <label>Lots <input type="number" min={manual.lotQuote?.volume_min ?? Number.EPSILON} max={manual.lotQuote?.volume_max}
        step={manual.lotQuote?.volume_step ?? 'any'} value={Number.isNaN(manual.lots) ? '' : manual.lots}
        aria-invalid={!manual.validLots} onChange={event => manual.setLots(event.target.valueAsNumber)} /></label>
      {manual.picking && <small role="status">{manual.error ??
        `Click ${manual.mode === 'live' ? 'a completed candle' : 'a candle'} to enter ${manual.picking} · Esc to cancel`}</small>}
    </div>
    <ManualReplayTradeTable mode={manual.mode} trades={manual.trades} markPrice={manual.markPrice} exit={manual.exit}
      deleteClosedTrade={manual.deleteClosedTrade} precision={precision} />
  </section>
}
