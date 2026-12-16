import { useId, useState } from 'react'
import type { UTCTimestamp } from 'lightweight-charts'
import { formatChartCrosshairTime } from '../../appearance/time-display/time-display-preference'
import { useDisplayClock } from '../../appearance/time-display/useDisplayClock'
import type { OhlcBar } from '../contracts/OhlcBar'
import type { useChartReplay } from './use-chart-replay'
import type { useManualReplayTrades } from './use-manual-replay-trades'
import type { TradeChartDraft } from '../../entry-trade/contracts/entry-trade-types'
import type { ManualReplayTrade } from './manual-replay-trades'
import { PaperTradeControls } from './PaperTradeControls'
import { ReplaySpeed } from './ReplaySpeed'
import { PaperStrategyForm } from './PaperStrategyForm'
import { ReplayPopover } from './ReplayPopover'
import './chart-replay.css'

type Props = {
  scope: string
  source: OhlcBar[]
  replay: ReturnType<typeof useChartReplay>
  manual: ReturnType<typeof useManualReplayTrades>
  precision: number
  historyLoading: boolean
  hasEarlier: boolean
  loadEarlier: () => void
  onPickStart: () => void
  onPickTrade: (side: 'long' | 'short', comment: string) => void
  onChartDraft: (draft: TradeChartDraft | null) => void
  onShowEntry: (trade: ManualReplayTrade) => boolean
  onSelectLevels: (id: number, show: boolean) => void
  onEditStart: () => void
}

export function ChartReplayDock({ scope, source, replay, manual, precision, historyLoading, hasEarlier, loadEarlier,
  onPickStart, onPickTrade, onChartDraft, onShowEntry, onSelectLevels, onEditStart }: Props) {
  const clock = useDisplayClock()
  const timelineId = useId()
  const [strategySelection, setStrategySelection] = useState<{ scope: string; target: 'session' | number; levels?: ReadonlySet<number> }>()
  const strategyScope = `${scope}:${manual.mode}`
  const strategyTarget = strategySelection?.scope === strategyScope ? strategySelection.target : undefined
  if (typeof strategyTarget === 'number' && strategySelection?.levels !== manual.expanded) setStrategySelection(undefined)
  const selectedTrade = typeof strategyTarget === 'number' && strategySelection?.levels === manual.expanded &&
    manual.trades.some(trade => trade.id === strategyTarget && !trade.exit)
    ? strategyTarget : undefined
  const selectStrategy = (target?: 'session' | number) => setStrategySelection(target === undefined ? undefined
    : { scope: strategyScope, target, levels: manual.expanded })
  const current = replay.index < 0 ? null : source[replay.index]
  const label = (bar: OhlcBar) => formatChartCrosshairTime(bar.time, clock.preference, clock.scope)
  return <section className="chart-replay" aria-label="Paper Trade" onKeyDown={event => {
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
      <label className="replay-jump">Jump by <input type="number" min="1" step="1" inputMode="numeric" value={replay.jump}
        onChange={event => replay.setJump(event.target.valueAsNumber)} /> candles</label>
      <ReplaySpeed speed={replay.speed} onChange={replay.setSpeed} ticksAvailable={replay.ticksAvailable} closeOnly={replay.closeOnlyPlayback} />
      <output>{replay.picking ? 'Click a completed candle · Esc to cancel' : replay.end !== null && current ? label(current) : 'Live'}</output>
      <div className="replay-settings-actions">
        <button type="button" aria-expanded={!replay.timelineHidden} aria-controls={timelineId}
          onClick={() => replay.setTimelineHidden(!replay.timelineHidden)}>{replay.timelineHidden ? 'Show timeline' : 'Hide timeline'}</button>
        <ReplayPopover label="Strategy" width={760} doneOnly movable expanded={strategyTarget === 'session'}
          onOpenChange={open => selectStrategy(open ? 'session' : undefined)}>{close => <PaperStrategyForm settings={manual.settings}
          onChange={manual.updateStrategy} entriesUnavailable={manual.strategyEntriesUnavailable}
          cashAvailable={!!manual.usd} close={close} chartTimeframe={manual.timeframe} />}</ReplayPopover>
        <button type="button" disabled={replay.end === null} onClick={() => { manual.reset(); replay.returnToLive() }}>Return to live</button>
      </div>
      {hasEarlier && <button type="button" disabled={historyLoading} onClick={loadEarlier}>
        {historyLoading ? 'Loading earlier candles…' : 'Load earlier candles'}
      </button>}
    </header>
    {replay.speed.kind === 'ticks' && !replay.ticksAvailable && <small>MT5 historical ticks are unavailable for this instrument.</small>}
    {replay.tickError && <div className="replay-ticks-error" role="status">{replay.tickError} <button type="button" onClick={replay.retryTicks}>Retry</button></div>}
    {manual.maHistoryStatus && <small role="status">{manual.maHistoryStatus === 'loading' ? 'Loading MA exit candles…' :
      'MA exit candle history is unavailable. Retrying…'}</small>}
    <div className="chart-replay-ruler" id={timelineId} hidden={replay.timelineHidden}>
      <input type="range" aria-label="Replay playhead" aria-valuetext={current ? label(current) : 'No completed candles loaded'}
        min={0} max={Math.max(1, replay.latest)} value={Math.max(0, replay.index)} disabled={replay.latest < 1}
        onChange={event => { manual.cancelPicking(); replay.seek(event.target.valueAsNumber) }} />
      {replay.latest >= 0 && <div className="chart-replay-endpoints"><span>{label(source[0])}</span><span>{label(source[replay.latest])}</span></div>}
    </div>
    <PaperTradeControls key={strategyScope} manual={manual} precision={precision} onChartDraft={onChartDraft}
      strategyId={selectedTrade} selectStrategy={selectStrategy}
      onShowEntry={onShowEntry} onSelectLevels={onSelectLevels} onEditStart={onEditStart} onPickTrade={onPickTrade}
      formatTime={time => formatChartCrosshairTime(time as UTCTimestamp, clock.preference, clock.scope)} />
  </section>
}
