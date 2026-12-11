import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export function ReplayPopover({ label, buttonText = label, width = 440, children }: {
  label: string
  buttonText?: string
  width?: number
  children: (close: () => void) => ReactNode
}) {
  const id = useId()
  const triggerId = `${id}-trigger`
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState<CSSProperties>()
  const open = position !== undefined
  const close = useCallback(() => {
    setPosition(undefined)
    document.getElementById(triggerId)?.focus()
  }, [triggerId])

  useEffect(() => {
    if (!open) return
    panel.current?.querySelector<HTMLElement>('[aria-pressed="true"], button, input, select')?.focus()
    const dismiss = () => setPosition(undefined)
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !trigger.current?.contains(event.target)) dismiss()
    }
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', dismiss)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', dismiss)
    }
  }, [open])

  return <>
    <button ref={trigger} id={triggerId} type="button" aria-label={label} aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? id : undefined}
      onClick={event => {
        if (open) { close(); return }
        const box = event.currentTarget.getBoundingClientRect()
        const above = box.top - 14
        const below = window.innerHeight - box.bottom - 14
        const panelWidth = Math.min(width, window.innerWidth - 16)
        const left = Math.max(8, Math.min(box.left, window.innerWidth - panelWidth - 8))
        setPosition(above >= below ? { left, width: panelWidth, bottom: window.innerHeight - box.top + 6, maxHeight: above } :
          { left, width: panelWidth, top: box.bottom + 6, maxHeight: below })
      }}>{buttonText}</button>
    {open && createPortal(<div ref={panel} id={id} className="replay-popover" role="dialog" aria-label={label} style={position}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Escape') { event.preventDefault(); close() }
      }}>
      {children(close)}
    </div>, document.body)}
  </>
}
