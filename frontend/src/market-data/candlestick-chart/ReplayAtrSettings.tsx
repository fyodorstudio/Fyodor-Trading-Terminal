import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { AtrTrailSettings } from '../../backtest/trade-risk'

export function ReplayAtrSettings({ settings, onChange, valid }: {
  settings: AtrTrailSettings; onChange: (settings: AtrTrailSettings) => void; valid: boolean
}) {
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<{ left: number; top?: number; bottom?: number }>()
  const open = position !== undefined
  useEffect(() => {
    if (!open) return
    panel.current?.querySelector('input')?.focus()
    const close = () => setPosition(undefined)
    function outside(event: PointerEvent) {
      const target = event.target
      if (target instanceof Node && !panel.current?.contains(target) && !button.current?.contains(target)) close()
    }
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', close)
    }
  }, [open])

  const field = (key: keyof AtrTrailSettings, label: string) => {
    const period = key === 'stopAtrPeriod'
    const blank = key === 'atrTrailMoveR'
    return <label>{label}
      <input type="number" min={period ? 1 : Number.EPSILON} max={period ? 1000 : undefined} step={period ? 1 : 'any'}
        required={!blank} placeholder={blank ? 'Breakeven first' : undefined}
        value={settings[key] === null || Number.isNaN(settings[key]) ? '' : settings[key]}
        onChange={event => onChange({ ...settings,
          [key]: blank && event.target.value === '' ? null : event.target.valueAsNumber })} />
    </label>
  }

  return <>
    <button ref={button} type="button" aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? id : undefined}
      onClick={event => {
        if (open) { setPosition(undefined); return }
        const box = event.currentTarget.getBoundingClientRect()
        const left = Math.max(8, Math.min(box.left, window.innerWidth - 284))
        setPosition(box.top > 205 ? { left, bottom: window.innerHeight - box.top + 6 } : { left, top: box.bottom + 6 })
      }}>ATR Settings</button>
    {position && createPortal(<div ref={panel} id={id} className="replay-atr-settings" role="dialog" aria-label="ATR Settings"
      style={position} onKeyDown={event => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        setPosition(undefined)
        button.current?.focus()
      }}>
      {field('stopAtrPeriod', 'ATR period')}
      {field('stopAtrMultiplier', 'Risk multiplier')}
      {field('atrStepR', 'Trigger step (R)')}
      {field('atrTrailMoveR', 'Stop move (R)')}
      {!valid && <small role="status">Enter a whole period from 1 to 1000 and positive risk and step values.</small>}
    </div>, document.body)}
  </>
}
