import { useId, useLayoutEffect, useRef, useState } from 'react'
import { createMaLine, maLineWidths, type MaLine } from './ma-preferences'
import '../rsi/rsi.css'
import './ma-settings.css'

type DraftLine = Omit<MaLine, 'length'> & { length: string }

export function MaSettingsDialog({ lines, onSave, onClose }: {
  lines: readonly MaLine[]
  onSave: (lines: MaLine[]) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState<DraftLine[]>(() => lines.map(line => ({ ...line, length: String(line.length) })))
  const dialog = useRef<HTMLDialogElement>(null)
  const addedLine = useRef<number | null>(null)
  const title = useId()
  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    return () => element.close()
  }, [])

  function addLine() {
    const line = createMaLine(draft)
    addedLine.current = line.id
    setDraft([...draft, { ...line, length: String(line.length) }])
  }

  function updateLine(id: number, changes: Partial<Omit<DraftLine, 'id'>>) {
    setDraft(current => current.map(line => line.id === id ? { ...line, ...changes } : line))
  }

  return <dialog ref={dialog} className="rsi-settings-dialog ma-settings-dialog" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); onClose() }}>
    <form onSubmit={event => {
      event.preventDefault()
      onSave(draft.map(line => ({ ...line, length: Number(line.length) })))
      onClose()
    }}>
      <header><strong id={title}>MA</strong><button type="button" onClick={onClose} aria-label="Close MA settings">×</button></header>
      <div className="rsi-settings-body">
        {draft.map((line, index) => <fieldset key={line.id}>
          <legend>Line {index + 1}</legend>
          <div className="ma-line-settings">
            <label>Mode<select value={line.mode} onChange={event => updateLine(line.id, { mode: event.currentTarget.value as MaLine['mode'] })}
              ref={element => {
                if (element && addedLine.current === line.id) {
                  addedLine.current = null
                  element.focus()
                }
              }}>
              <option value="simple">Simple</option>
              <option value="exponential">Exponential</option>
            </select></label>
            <label>Length<input type="number" min={1} max={Number.MAX_SAFE_INTEGER} step={1} required
              value={line.length} onChange={event => updateLine(line.id, { length: event.currentTarget.value })} /></label>
            <label>Color<input type="color" value={line.color} onChange={event => updateLine(line.id, { color: event.currentTarget.value })} /></label>
            <label>Thickness<select value={line.lineWidth}
              onChange={event => updateLine(line.id, { lineWidth: Number(event.currentTarget.value) as MaLine['lineWidth'] })}>
              {maLineWidths.map(width => <option key={width} value={width}>{width} px</option>)}
            </select></label>
            <button type="button" title="Remove line" aria-label={`Remove MA line ${index + 1}`}
              onClick={() => setDraft(current => current.filter(item => item.id !== line.id))}>×</button>
          </div>
        </fieldset>)}
      </div>
      <footer>
        <button type="button" title="Add MA line" aria-label="Add MA line" onClick={addLine}>+</button>
        <button type="button" onClick={onClose}>Cancel</button>
        <button type="submit">Apply</button>
      </footer>
    </form>
  </dialog>
}
