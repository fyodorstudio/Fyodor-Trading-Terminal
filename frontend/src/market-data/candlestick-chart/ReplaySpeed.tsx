import { useState } from 'react'
import { ReplayPopover } from './ReplayPopover'
import { fastForwardSpeeds, standardReplaySpeeds, tickSpeeds, type ChartReplaySpeed } from './replay-speeds'

const sections = [
  { kind: 'ticks', label: 'Tick' },
  { kind: 'standard', label: 'Standard' },
  { kind: 'fast-forward', label: 'Fast' },
] as const

const options: Record<ChartReplaySpeed['kind'], ChartReplaySpeed[]> = {
  ticks: tickSpeeds.map(value => ({ kind: 'ticks', value })),
  standard: standardReplaySpeeds.map(value => ({ kind: 'standard', value })),
  'fast-forward': fastForwardSpeeds.map(value => ({ kind: 'fast-forward', value })),
}

function speedLabel({ kind, value }: ChartReplaySpeed) {
  if (kind === 'ticks') return `${value === 0.1 ? '0.10' : value} s/candle`
  if (kind === 'fast-forward') return `${value} candles/s`
  return `${value}×`
}

type Props = {
  speed: ChartReplaySpeed
  onChange: (speed: ChartReplaySpeed) => void
  ticksAvailable: boolean
  closeOnly: boolean
}

export function ReplaySpeed(props: Props) {
  return <ReplayPopover label="Candle speed" buttonText={`Candle speed · ${speedLabel(props.speed)}`}>
    {close => <SpeedChoices {...props} close={close} />}
  </ReplayPopover>
}

function SpeedChoices({ speed, onChange, ticksAvailable, closeOnly, close }: Props & { close: () => void }) {
  const [section, setSection] = useState(speed.kind)
  return <>
    <div className="replay-popover-sections" role="group" aria-label="Speed mode">
      {sections.map(({ kind, label }) => <button key={kind} type="button" aria-pressed={section === kind}
        onClick={() => setSection(kind)}>{label}</button>)}
    </div>
    {section === 'ticks' && !ticksAvailable
      ? <p className="replay-popover-note">Historical ticks are unavailable for this instrument.</p>
      : <div className="replay-speed-options" role="group" aria-label="Speed choices">
        {options[section].map(option => <button key={option.value} type="button"
          aria-pressed={speed.kind === option.kind && speed.value === option.value}
          onClick={() => { onChange(option); close() }}>{speedLabel(option)}</button>)}
      </div>}
    {section === 'ticks' && closeOnly && <p className="replay-popover-note">Matching ticks are unavailable for this candle. Replay uses the completed candle.</p>}
  </>
}
