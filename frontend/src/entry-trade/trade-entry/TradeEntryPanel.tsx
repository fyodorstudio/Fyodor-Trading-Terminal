import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { StrategyUnit } from '../../market-data/candlestick-chart/paper-strategy'

type PanelPosition = { left: number; top: number }

function clampPanel({ left, top }: PanelPosition, panel: HTMLElement): PanelPosition {
  return { left: Math.min(Math.max(0, left), Math.max(0, window.innerWidth - panel.offsetWidth)),
    top: Math.min(Math.max(0, top), Math.max(0, window.innerHeight - panel.offsetHeight)) }
}

export function TradeEntryPanel({ title, children, close, movable = false }: {
  title: string; children: ReactNode; close: () => void; movable?: boolean
}) {
  const panel = useRef<HTMLElement>(null)
  const [position, setPosition] = useState<PanelPosition>()
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  useEffect(() => {
    const previous = document.activeElement
    panel.current?.focus({ preventScroll: true })
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  useEffect(() => {
    const element = panel.current
    if (!movable || !element) return
    const resize = () => setPosition(previous => previous && clampPanel(previous, element))
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resize)
    observer?.observe(element)
    window.addEventListener('resize', resize)
    return () => { observer?.disconnect(); window.removeEventListener('resize', resize) }
  }, [movable])
  return createPortal(<section className="trade-entry-panel" role="dialog" aria-label={title} tabIndex={-1} ref={panel} style={position}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
      }
    }}>
    <header>
      <strong className={movable ? 'trade-entry-panel-grip' : undefined}
        onPointerDown={event => {
          if (!movable || event.button !== 0 || !panel.current) return
          event.preventDefault()
          const rect = panel.current.getBoundingClientRect()
          drag.current = { id: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={event => {
          const from = drag.current
          if (from?.id !== event.pointerId || !panel.current) return
          setPosition(clampPanel({ left: event.clientX - from.x, top: event.clientY - from.y }, panel.current))
        }}
        onPointerUp={() => { drag.current = null }}
        onPointerCancel={() => { drag.current = null }}
        onLostPointerCapture={() => { drag.current = null }}>{title}</strong>
      <button type="button" aria-label="Close editor" onClick={close}>×</button>
    </header>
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
