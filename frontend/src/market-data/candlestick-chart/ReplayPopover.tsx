import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

const edge = 8
const gap = 6
type Point = { left: number; top: number }

function strategyHeight() {
  return Math.max(0, Math.min(560, Math.floor(window.innerHeight * .8), window.innerHeight - 2 * edge))
}

function floatingPosition(point: Point, width: number, contentHeight: number) {
  const panelWidth = Math.max(0, Math.min(width, window.innerWidth - 2 * edge))
  const limit = strategyHeight()
  const height = Math.min(Math.max(96, contentHeight), limit)
  const left = Math.max(edge, Math.min(point.left, window.innerWidth - panelWidth - edge))
  const top = Math.max(edge, Math.min(point.top, window.innerHeight - height - edge))
  return { left, top, width: panelWidth, maxHeight: Math.min(limit, window.innerHeight - top - edge) }
}

export function ReplayPopover({ label, buttonText = label, width = 440, doneOnly = false, expanded, onOpenChange,
  keepOpen = false, anchorId, movable = false, children }: {
  label: string
  buttonText?: string
  width?: number
  doneOnly?: boolean
  expanded?: boolean
  onOpenChange?: (open: boolean) => void
  keepOpen?: boolean
  anchorId?: string
  movable?: boolean
  children: (close: () => void) => ReactNode
}) {
  const id = useId()
  const triggerId = `${id}-trigger`
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const moved = useRef<Point>(null)
  const drag = useRef<{ id: number; x: number; y: number; origin: Point; height: number }>(null)
  const [position, setPosition] = useState<CSSProperties>()
  const open = position !== undefined && expanded !== false
  const close = useCallback(() => {
    setPosition(undefined)
    onOpenChange?.(false)
    document.getElementById(triggerId)?.focus()
  }, [onOpenChange, triggerId])
  const place = useCallback(() => {
    if (movable && moved.current) {
      setPosition(floatingPosition(moved.current, width, panel.current?.getBoundingClientRect().height ?? 0))
      return
    }
    const element = (anchorId && document.getElementById(anchorId)) || trigger.current
    if (!element) return
    const box = element.getBoundingClientRect()
    const above = box.top - edge - gap
    const below = window.innerHeight - box.bottom - edge - gap
    const panelWidth = Math.max(0, Math.min(width, window.innerWidth - 2 * edge))
    const left = Math.max(edge, Math.min(box.left, window.innerWidth - panelWidth - edge))
    const maxHeight = Math.max(0, Math.min(Math.max(above, below), movable ? strategyHeight() : Infinity))
    const top = movable ? Math.max(edge, box.bottom + gap) : box.bottom + gap
    setPosition(above >= below ? { left, width: panelWidth, bottom: window.innerHeight - box.top + gap, maxHeight } :
      { left, width: panelWidth, top, maxHeight })
  }, [anchorId, movable, width])

  const pinToTop = useCallback(() => {
    const box = panel.current?.getBoundingClientRect()
    if (!box) return
    const next = floatingPosition(box, width, box.height)
    if (moved.current) moved.current = { left: next.left, top: next.top }
    setPosition(current => current?.bottom === undefined ? next :
      { ...next, maxHeight: Math.min(next.maxHeight, Number(current.maxHeight)) })
  }, [width])

  useLayoutEffect(() => {
    if (expanded === true) place()
  }, [expanded, place])

  useLayoutEffect(() => {
    // Anchor above the trigger on open, then keep the measured top as controls change height.
    if (movable && open && position?.bottom !== undefined) pinToTop()
  }, [movable, open, position, pinToTop])

  useEffect(() => {
    if (!open) return
    const initial = panel.current?.querySelector<HTMLElement>('[data-popover-focus]:not(:disabled)') ??
      panel.current?.querySelector<HTMLElement>('[aria-pressed="true"], button:not(.replay-popover-grip):not(:disabled), input:not(:disabled), select:not(:disabled)')
    initial?.focus()
    const dismiss = () => setPosition(undefined)
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !trigger.current?.contains(event.target)) dismiss()
    }
    if (!doneOnly && !keepOpen) document.addEventListener('pointerdown', outside)
    const resize = movable ? pinToTop : doneOnly || keepOpen ? place : dismiss
    window.addEventListener('resize', resize)
    return () => {
      drag.current = null
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', resize)
    }
  }, [open, doneOnly, keepOpen, movable, pinToTop, place])

  function move(point: Point, height: number) {
    const next = floatingPosition(point, width, height)
    moved.current = { left: next.left, top: next.top }
    setPosition(next)
  }

  function stopDrag(event: ReactPointerEvent<HTMLButtonElement>) {
    if (drag.current?.id === event.pointerId) drag.current = null
  }

  return <>
    <button ref={trigger} id={triggerId} type="button" aria-label={label} aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? id : undefined}
      onClick={() => {
        if (!open) { place(); onOpenChange?.(true) }
        else if (!doneOnly) close()
      }}>{buttonText}</button>
    {open && createPortal(<div ref={panel} id={id} className={movable ? 'replay-popover replay-popover-movable' : 'replay-popover'}
      role="dialog" aria-label={label} style={position}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Escape' && !doneOnly) { event.preventDefault(); close() }
      }}>
      {movable ? <>
        <button type="button" className="replay-popover-grip" aria-label="Move Strategy window"
          title="Drag to move, or use the arrow keys"
          onPointerDown={event => {
            const box = panel.current?.getBoundingClientRect()
            if (!box || event.button !== 0 || drag.current) return
            event.preventDefault()
            event.currentTarget.focus({ preventScroll: true })
            event.currentTarget.setPointerCapture(event.pointerId)
            drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, origin: box, height: box.height }
          }}
          onPointerMove={event => {
            const active = drag.current
            if (!active || event.pointerId !== active.id) return
            move({ left: active.origin.left + event.clientX - active.x, top: active.origin.top + event.clientY - active.y }, active.height)
          }}
          onPointerUp={stopDrag} onPointerCancel={stopDrag} onLostPointerCapture={stopDrag}
          onKeyDown={event => {
            const box = panel.current?.getBoundingClientRect()
            const step = event.shiftKey ? 48 : 16
            const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
            const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0
            if (!box || (!dx && !dy)) return
            event.preventDefault()
            move({ left: box.left + dx, top: box.top + dy }, box.height)
          }}>
          <span aria-hidden="true">⠿</span> Strategy
        </button>
        <div className="replay-popover-body">{children(close)}</div>
      </> : children(close)}
    </div>, document.body)}
  </>
}
