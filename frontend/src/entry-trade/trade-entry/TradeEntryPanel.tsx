import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { StrategyUnit } from '../../market-data/candlestick-chart/paper-strategy'

export function TradeEntryPanel({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    const previous = document.activeElement
    panel.current?.focus({ preventScroll: true })
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  return createPortal(<section className="trade-entry-panel" role="dialog" aria-label={title} tabIndex={-1} ref={panel}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
      }
    }}>
    <header><strong>{title}</strong><button type="button" aria-label="Close editor" onClick={close}>×</button></header>
    {children}
  </section>, document.body)
}

export function ProtectionUnit({ label, unit, cashAvailable, disabled, change }: {
  label: string; unit: StrategyUnit; cashAvailable: boolean; disabled?: boolean; change: (unit: StrategyUnit) => void
}) {
  return <select aria-label={label} value={unit} disabled={disabled} onChange={event => change(event.target.value as StrategyUnit)}>
    <option value="usd" disabled={!cashAvailable}>$</option>
    <option value="cnt" disabled={!cashAvailable}>CNT</option>
    <option value="pips">Pips</option>
  </select>
}
