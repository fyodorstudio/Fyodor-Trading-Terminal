import { useLayoutEffect, useRef, useState, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import { getDrawingTool, type DrawingToolId } from './drawing-tool'
import { resetDrawingToolStyle, type DrawingToolbarPreferences } from './drawing-toolbar-preferences'
import './drawing-toolbar-settings.css'

function dropAfterRow(event: DragEvent<HTMLLIElement>) {
  const { top, height } = event.currentTarget.getBoundingClientRect()
  return event.clientY > top + height / 2
}

function ColorControl({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <label>{label}<input type="color" value={value} onChange={event => onChange(event.currentTarget.value)} /></label>
}

function RangeControl({ label, value, min, max, step, unit, onChange }: {
  label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (value: number) => void
}) {
  return <label>{label}<span className="drawing-settings-range">
    <input type="range" min={min} max={max} step={step} value={value} aria-valuetext={`${value}${unit}`}
      onChange={event => onChange(event.currentTarget.valueAsNumber)} />
    <span aria-hidden="true">{value}{unit}</span>
  </span></label>
}

export function DrawingToolbarSettings({ id, anchor, draft, initialTool, onChange, onApply, onClose }: {
  id: string; anchor: HTMLButtonElement; draft: DrawingToolbarPreferences; initialTool: DrawingToolId | null
  onChange: (draft: DrawingToolbarPreferences | null) => void; onApply: (draft: DrawingToolbarPreferences) => void; onClose: () => void
}) {
  const [selected, setSelected] = useState<DrawingToolId>(initialTool === 'trend-line' || initialTool === 'zone-price-alert' ? initialTool : 'rectangle')
  const [themeColors] = useState(() => {
    const style = getComputedStyle(anchor)
    return { accent: style.getPropertyValue('--accent').trim() || '#5368e8', outline: style.getPropertyValue('--text-strong').trim() || '#0f172a' }
  })
  const [dropTarget, setDropTarget] = useState<{ tool: DrawingToolId; after: boolean } | null>(null)
  const dragged = useRef<DrawingToolId | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const moveFocus = useRef<HTMLButtonElement | null>(null)

  useLayoutEffect(() => {
    const modal = dialog.current
    if (!modal) return
    const place = () => {
      const rect = anchor.getBoundingClientRect()
      const width = Math.min(620, window.innerWidth - 16)
      const height = Math.min(460, window.innerHeight - 16)
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))
      const top = rect.bottom + height + 14 <= window.innerHeight ? rect.bottom + 6 : Math.max(8, rect.top - height - 6)
      modal.style.left = `${left}px`
      modal.style.top = `${top}px`
    }
    place()
    modal.showModal()
    modal.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('resize', place)
      modal.close()
      if (anchor.isConnected) anchor.focus()
      onChange(null)
    }
  }, [anchor, onChange])

  useLayoutEffect(() => {
    const handle = moveFocus.current
    if (!handle) return
    moveFocus.current = null
    handle.focus({ preventScroll: true })
    handle.scrollIntoView({ block: 'nearest' })
  }, [draft.order])

  function move(from: number, to: number, handle?: HTMLButtonElement) {
    if (from < 0 || to < 0 || to >= draft.order.length || from === to) return
    const order = [...draft.order]
    const [tool] = order.splice(from, 1)
    order.splice(to, 0, tool)
    moveFocus.current = handle ?? null
    onChange({ ...draft, order })
  }

  function endDrag() {
    dragged.current = null
    setDropTarget(null)
  }

  const { rectangle, trendLine, zoneAlert } = draft
  const patchRectangle = (patch: Partial<typeof rectangle>) => onChange({ ...draft, rectangle: { ...rectangle, ...patch } })
  const patchTrend = (patch: Partial<typeof trendLine>) => onChange({ ...draft, trendLine: { ...trendLine, ...patch } })
  const patchZone = (patch: Partial<typeof zoneAlert>) => onChange({ ...draft, zoneAlert: { ...zoneAlert, ...patch } })
  const selectedTool = getDrawingTool(selected)

  return createPortal(<dialog ref={dialog} id={id} className="drawing-toolbar-settings" aria-labelledby={`${id}-title`} aria-modal="true"
    onCancel={event => { event.preventDefault(); onClose() }}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.key !== 'Escape') return
      event.preventDefault(); onClose()
    }}
    onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <form onSubmit={event => { event.preventDefault(); onApply(draft); onClose() }}>
      <header><h2 id={`${id}-title`}>Drawing toolbar settings</h2>
        <button type="button" className="drawing-settings-close" aria-label="Close drawing toolbar settings" onClick={onClose}>×</button>
      </header>
      <div className="drawing-settings-columns">
        <ol className="drawing-settings-tools" aria-label="Drawing tool order">
          {draft.order.map((tool, index) => {
            const label = getDrawingTool(tool)?.label ?? tool
            return <li key={tool} data-drop-position={dropTarget?.tool === tool ? dropTarget.after ? 'after' : 'before' : undefined}
              onDragOver={event => {
                if (dragged.current === null) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                const after = dropAfterRow(event)
                if (dragged.current === tool) setDropTarget(null)
                else if (dropTarget?.tool !== tool || dropTarget.after !== after) setDropTarget({ tool, after })
              }}
              onDragLeave={event => {
                if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
                setDropTarget(current => current?.tool === tool ? null : current)
              }}
              onDrop={event => {
                if (dragged.current === null) return
                event.preventDefault()
                const from = draft.order.indexOf(dragged.current)
                const insertion = index + (dropAfterRow(event) ? 1 : 0)
                move(from, insertion - (from < insertion ? 1 : 0))
                endDrag()
              }}>
              <button type="button" className="drawing-settings-grip" draggable aria-label={`Reorder ${label}`}
                aria-keyshortcuts="ArrowUp ArrowDown" title="Drag to reorder or use the Up and Down keys"
                onDragStart={event => {
                  dragged.current = tool
                  event.dataTransfer.effectAllowed = 'move'
                  event.dataTransfer.setData('text/plain', label)
                  const row = event.currentTarget.parentElement!
                  const bounds = row.getBoundingClientRect()
                  event.dataTransfer.setDragImage(row, event.clientX - bounds.left, event.clientY - bounds.top)
                }}
                onDragEnd={endDrag}
                onKeyDown={event => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                  event.preventDefault()
                  move(index, index + (event.key === 'ArrowUp' ? -1 : 1), event.currentTarget)
                }}>⠿</button>
              <button type="button" className="drawing-settings-tool" aria-pressed={tool === selected} onClick={() => setSelected(tool)}>{label}</button>
            </li>
          })}
        </ol>
        <section className="drawing-settings-style" aria-labelledby={`${id}-tool-title`}>
          <h3 id={`${id}-tool-title`}>{selectedTool?.label}</h3>
          {selected === 'rectangle' ? <>
            <ColorControl label="Fill color" value={rectangle.fillColor ?? themeColors.accent} onChange={fillColor => patchRectangle({ fillColor })} />
            <RangeControl label="Fill opacity" value={rectangle.fillOpacity} min={0} max={100} step={1} unit="%"
              onChange={fillOpacity => patchRectangle({ fillOpacity })} />
            <ColorControl label="Border color" value={rectangle.borderColor ?? themeColors.accent} onChange={borderColor => patchRectangle({ borderColor })} />
            <RangeControl label="Border width" value={rectangle.borderWidth ?? 1.5} min={0.5} max={12} step={0.5} unit=" px"
              onChange={borderWidth => patchRectangle({ borderWidth })} />
          </> : selected === 'trend-line' ? <>
            <ColorControl label="Line color" value={trendLine.color ?? themeColors.accent} onChange={color => patchTrend({ color })} />
            <RangeControl label="Line width" value={trendLine.width ?? 1.5} min={0.5} max={12} step={0.5} unit=" px"
              onChange={width => patchTrend({ width })} />
            <label className="drawing-settings-outline"><input type="checkbox" checked={trendLine.outline}
              onChange={event => patchTrend({ outline: event.currentTarget.checked })} />Outer stroke</label>
            {trendLine.outline && <>
              <ColorControl label="Outer stroke color" value={trendLine.outlineColor ?? themeColors.outline} onChange={outlineColor => patchTrend({ outlineColor })} />
              <RangeControl label="Outer stroke thickness" value={trendLine.outlineWidth} min={0.5} max={6} step={0.5} unit=" px"
                onChange={outlineWidth => patchTrend({ outlineWidth })} />
            </>}
          </> : selected === 'zone-price-alert' ? <>
            <ColorControl label="Dashed border color" value={zoneAlert.borderColor} onChange={borderColor => patchZone({ borderColor })} />
            <ColorControl label="Selected border color" value={zoneAlert.selectedBorderColor} onChange={selectedBorderColor => patchZone({ selectedBorderColor })} />
            <ColorControl label="Paused border color" value={zoneAlert.pausedBorderColor} onChange={pausedBorderColor => patchZone({ pausedBorderColor })} />
            <RangeControl label="Border width" value={zoneAlert.borderWidth ?? 1.5} min={0.5} max={12} step={0.5} unit=" px"
              onChange={borderWidth => patchZone({ borderWidth })} />
            <ColorControl label="Fill color" value={zoneAlert.fillColor ?? themeColors.accent} onChange={fillColor => patchZone({ fillColor })} />
            <RangeControl label="Fill opacity" value={zoneAlert.fillOpacity} min={0} max={100} step={1} unit="%"
              onChange={fillOpacity => patchZone({ fillOpacity })} />
            <RangeControl label="Extension opacity" value={zoneAlert.extensionOpacity} min={0} max={100} step={1} unit="%"
              onChange={extensionOpacity => patchZone({ extensionOpacity })} />
          </> : <p>This tool has no appearance settings.</p>}
          {(selected === 'rectangle' || selected === 'trend-line' || selected === 'zone-price-alert') && <button type="button" className="drawing-settings-reset"
            onClick={() => onChange(resetDrawingToolStyle(draft, selected))}>Reset to default</button>}
        </section>
      </div>
      <footer><button type="button" onClick={onClose}>Cancel</button><button type="submit">Apply</button></footer>
    </form>
  </dialog>, anchor.ownerDocument.body)
}
