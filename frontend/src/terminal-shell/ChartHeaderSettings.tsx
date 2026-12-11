import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  chartHeaderButtonLabels, defaultChartHeaderLayout, type ChartHeaderButton, type ChartHeaderLayout,
} from './chart-header-preferences'
import '../market-data/chart-settings/anchored-settings-popover.css'

function dropAfterRow(event: DragEvent<HTMLLIElement>) {
  const row = event.currentTarget.getBoundingClientRect()
  return event.clientY > row.top + row.height / 2
}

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
  const dragged = useRef<ChartHeaderButton | null>(null)
  const [dropTarget, setDropTarget] = useState<{ id: ChartHeaderButton; after: boolean } | null>(null)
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

  function move(from: number, to: number, button?: HTMLButtonElement) {
    if (from < 0 || to < 0 || to >= draft.length || from === to) return
    const reordered = [...draft]
    const [item] = reordered.splice(from, 1)
    reordered.splice(to, 0, item)
    moveFocus.current = button ?? null
    setDraft(reordered)
  }

  function clearDrag() {
    dragged.current = null
    setDropTarget(null)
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
        const dropPosition = dropTarget?.id === button.id ? dropTarget.after ? 'after' : 'before' : undefined
        return <li key={button.id} data-drop-position={dropPosition}
          onDragOver={event => {
            if (dragged.current === null) return
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
            const after = dropAfterRow(event)
            if (dragged.current === button.id) setDropTarget(null)
            else if (dropTarget?.id !== button.id || dropTarget.after !== after) setDropTarget({ id: button.id, after })
          }}
          onDragLeave={event => {
            if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
            setDropTarget(current => current?.id === button.id ? null : current)
          }}
          onDrop={event => {
            if (dragged.current === null) return
            event.preventDefault()
            const from = draft.findIndex(item => item.id === dragged.current)
            const insertion = index + (dropAfterRow(event) ? 1 : 0)
            move(from, insertion - (from < insertion ? 1 : 0))
            clearDrag()
          }}>
          <label><input type="checkbox" checked={button.visible} onChange={event => {
            const visible = event.currentTarget.checked
            setDraft(current => current.map(item => item.id === button.id ? { ...item, visible } : item))
          }} />{label}</label>
          <button type="button" className="chart-header-drag-handle" draggable aria-label={`Reorder ${label}`}
            aria-keyshortcuts="ArrowUp ArrowDown" title="Drag to reorder or use the Up and Down keys"
            onDragStart={event => {
              dragged.current = button.id
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData('text/plain', label)
              const row = event.currentTarget.parentElement!
              const bounds = row.getBoundingClientRect()
              event.dataTransfer.setDragImage(row, event.clientX - bounds.left, event.clientY - bounds.top)
            }}
            onDragEnd={clearDrag}
            onKeyDown={event => {
              if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
              event.preventDefault()
              move(index, index + (event.key === 'ArrowUp' ? -1 : 1), event.currentTarget)
            }}>⋮⋮</button>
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
