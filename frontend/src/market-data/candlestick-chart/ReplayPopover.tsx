import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export function ReplayPopover({ label, buttonText = label, width = 440, doneOnly = false, expanded, onOpenChange, keepOpen = false, anchorId, children }: {
  label: string
  buttonText?: string
  width?: number
  doneOnly?: boolean
  expanded?: boolean
  onOpenChange?: (open: boolean) => void
  keepOpen?: boolean
  anchorId?: string
  children: (close: () => void) => ReactNode
}) {
  const id = useId()
  const triggerId = `${id}-trigger`
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<CSSProperties>()
  const open = position !== undefined && expanded !== false
  const close = useCallback(() => {
    setPosition(undefined)
    onOpenChange?.(false)
    document.getElementById(triggerId)?.focus()
  }, [onOpenChange, triggerId])
  const place = useCallback(() => {
    const element = (anchorId && document.getElementById(anchorId)) || trigger.current
    if (!element) return
    const box = element.getBoundingClientRect()
    const above = box.top - 14
    const below = window.innerHeight - box.bottom - 14
    const panelWidth = Math.min(width, window.innerWidth - 16)
    const left = Math.max(8, Math.min(box.left, window.innerWidth - panelWidth - 8))
    setPosition(above >= below ? { left, width: panelWidth, bottom: window.innerHeight - box.top + 6, maxHeight: above } :
      { left, width: panelWidth, top: box.bottom + 6, maxHeight: below })
  }, [anchorId, width])

  useLayoutEffect(() => {
    if (expanded === true) place()
  }, [expanded, place])

  useEffect(() => {
    if (!open) return
    panel.current?.querySelector<HTMLElement>('[aria-pressed="true"], button, input, select')?.focus()
    const dismiss = () => setPosition(undefined)
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !trigger.current?.contains(event.target)) dismiss()
    }
    if (!doneOnly && !keepOpen) document.addEventListener('pointerdown', outside)
    const resize = doneOnly || keepOpen ? place : dismiss
    window.addEventListener('resize', resize)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', resize)
    }
  }, [open, doneOnly, keepOpen, place])

  return <>
    <button ref={trigger} id={triggerId} type="button" aria-label={label} aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? id : undefined}
      onClick={() => {
        if (!open) { place(); onOpenChange?.(true) }
        else if (!doneOnly) close()
      }}>{buttonText}</button>
    {open && createPortal(<div ref={panel} id={id} className="replay-popover" role="dialog" aria-label={label} style={position}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Escape' && !doneOnly) { event.preventDefault(); close() }
      }}>
      {children(close)}
    </div>, document.body)}
  </>
}
