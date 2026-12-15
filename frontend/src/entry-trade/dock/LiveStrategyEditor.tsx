import { useState } from 'react'
import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import { PaperStrategyForm } from '../../market-data/candlestick-chart/PaperStrategyForm'
import { isLiveStrategySettings, type LiveStrategySettings } from '../../market-data/candlestick-chart/paper-strategy'
import { ReplayPopover } from '../../market-data/candlestick-chart/ReplayPopover'
import type { LiveStrategy } from './use-mt5-trading'
import '../../market-data/candlestick-chart/chart-replay.css'

function normalizeSettings(settings: LiveStrategySettings): LiveStrategySettings {
  const { milestones, repeat } = settings.trail
  const amount = (value: number) => Number.isFinite(value) ? value : 0
  const period = (length: number, fallback: number) => Number.isInteger(length) && length >= 1 && length <= 4998 ? length : fallback
  return { ...settings, trail: {
    milestones: { ...milestones, levels: milestones.levels.map(({ trigger, lock }) => {
      const threshold = Math.max(0, amount(trigger))
      return { trigger: threshold, lock: threshold ? Math.min(threshold, amount(lock)) : amount(lock) }
    }) },
    repeat: { ...repeat, interval: Math.max(0, amount(repeat.interval)), move: Math.max(0, amount(repeat.move)) },
  }, maExit: { ...settings.maExit,
    first: { ...settings.maExit.first, length: period(settings.maExit.first.length, 75) },
    second: { ...settings.maExit.second, length: period(settings.maExit.second.length, 200) },
  } }
}

type Props = { label: string; buttonText?: string; position?: boolean; cashAvailable: boolean; settings: LiveStrategySettings; timeframe: ChartTimeframe;
  paused?: boolean; centAccount?: boolean; status?: string | null; save: (strategy: LiveStrategy) => Promise<string | undefined> }

function StrategyForm({ position, cashAvailable, settings, timeframe, paused, centAccount, status, save, close }: Props & { close: () => void }) {
  const [resume, setResume] = useState(false)
  const [apply] = useState(() => save)
  return <>
    <strong>{position ? 'Position strategy' : 'Strategy for new live orders'}</strong>
    {position && <small className="replay-popover-note">Use Edit stops on the position row to set maximum loss and profit.</small>}
    {centAccount && <small className="replay-popover-note">Cent account · Each $1 in the strategy is 100 CNT in MT5.</small>}
    {status && <small className="replay-popover-note" role="status">{status}</small>}
    {paused && <label><input type="checkbox" checked={resume} onChange={event => setResume(event.currentTarget.checked)} /> Resume SL+ when saved</label>}
    <PaperStrategyForm settings={settings} cashAvailable={cashAvailable} entriesUnavailable={false} close={close} chartTimeframe={timeframe}
      levelsInPosition={position}
      save={async next => isLiveStrategySettings(next)
        ? apply({ settings: normalizeSettings(next), chartTimeframe: timeframe, slPaused: !!paused && !resume })
        : 'Choose dollars or pips for Live Trade.'} />
  </>
}

export function LiveStrategyEditor(props: Props) {
  return <ReplayPopover label={props.label} buttonText={props.buttonText ?? 'Strategy'} width={760}>{close =>
    <StrategyForm {...props} close={close} />}</ReplayPopover>
}
