import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  chartHeaderButtonLabels, defaultChartHeaderLayout, type ChartHeaderLayout,
} from './chart-header-preferences'
import '../market-data/chart-settings/anchored-settings-popover.css'

export function ChartHeaderSettings({ layout, onApply, settingsIcon }: {
  layout: ChartHeaderLayout
  onApply: (layout: ChartHeaderLayout) => void
  settingsIcon: ReactNode
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement>()
  const close = useCallback(() => setAnchor(undefined), [])
  const id = useId()

  return <>
    <button type="button" className="chart-header-settings-button" title="Customize header buttons"
      aria-label="Customize header buttons" aria-haspopup="dialog" aria-expanded={!!anchor}
      aria-controls={anchor ? id : undefined} onClick={event => setAnchor(anchor ? undefined : event.currentTarget)}>
      {settingsIcon}
    </button>
    {anchor && <HeaderSettingsPopover id={id} anchor={anchor} layout={layout} onApply={onApply} onClose={close} />}
  </>
}

function HeaderSettingsPopover({ id, anchor, layout, onApply, onClose }: {
  id: string
  anchor: HTMLButtonElement
  layout: ChartHeaderLayout
  onApply: (layout: ChartHeaderLayout) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState(layout)
  const form = useRef<HTMLFormElement>(null)
  const moveFocus = useRef<HTMLButtonElement | null>(null)
  const [position] = useState(() => {
    const box = anchor.getBoundingClientRect()
    const left = Math.max(8, Math.min(box.left, window.innerWidth - 336))
    const below = window.innerHeight - box.bottom - 6
    return below >= box.top
      ? { left, top: box.bottom + 6, maxHeight: below - 8 }
      : { left, bottom: window.innerHeight - box.top + 6, maxHeight: box.top - 14 }
  })

  useEffect(() => {
    form.current?.querySelector('input')?.focus()
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !anchor.contains(event.target) && !form.current?.contains(event.target)) onClose()
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
      anchor.focus()
    }
    document.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('resize', onClose)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('resize', onClose)
    }
  }, [anchor, onClose])

  useLayoutEffect(() => {
    const button = moveFocus.current
    if (!button) return
    moveFocus.current = null
    button.focus({ preventScroll: true })
    button.scrollIntoView({ block: 'nearest' })
  }, [draft])

  function move(index: number, direction: -1 | 1, button: HTMLButtonElement) {
    const next = index + direction
    if (next < 0 || next >= draft.length) return
    const reordered = [...draft]
    reordered[index] = draft[next]
    reordered[next] = draft[index]
    moveFocus.current = button
    setDraft(reordered)
  }

  function close() {
    onClose()
    anchor.focus()
  }

  return createPortal(<form ref={form} id={id} className="anchored-settings-popover chart-header-settings" role="dialog"
    aria-labelledby={`${id}-title`} style={position} onSubmit={event => {
      event.preventDefault()
      onApply(draft)
      close()
    }}>
    <header><strong id={`${id}-title`}>Header buttons</strong>
      <button type="button" aria-label="Close header settings" onClick={close}>×</button></header>
    <ul className="chart-header-settings-list">
      {draft.map((button, index) => {
        const label = chartHeaderButtonLabels[button.id]
        return <li key={button.id}>
          <label><input type="checkbox" checked={button.visible} onChange={event => {
            const visible = event.currentTarget.checked
            setDraft(current => current.map(item => item.id === button.id ? { ...item, visible } : item))
          }} />{label}</label>
          <button type="button" aria-label={`Move ${label} up`} title="Move up" aria-disabled={index === 0}
            onClick={event => move(index, -1, event.currentTarget)}>↑</button>
          <button type="button" aria-label={`Move ${label} down`} title="Move down" aria-disabled={index === draft.length - 1}
            onClick={event => move(index, 1, event.currentTarget)}>↓</button>
        </li>
      })}
    </ul>
    <footer>
      <button type="button" onClick={() => setDraft(defaultChartHeaderLayout)}>Reset</button>
      <button type="button" onClick={close}>Cancel</button>
      <button type="submit">Apply</button>
    </footer>
  </form>, anchor.ownerDocument.body)
}
