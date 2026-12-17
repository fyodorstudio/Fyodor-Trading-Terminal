import { useId, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { chartTimeframes } from '../../contracts/ChartTimeframe'
import { createMaLine, maLineWidths, type MaLine } from './ma-preferences'
import '../rsi/rsi.css'
import './ma-settings.css'

type Position = { x: number; y: number }
const positionKey = 'fyodor.indicators.ma.panel-position.v1'
const margin = 8

function readPosition(): Position | null {
  try {
    const position = JSON.parse(window.localStorage.getItem(positionKey) ?? 'null')
    return Number.isFinite(position?.x) && Number.isFinite(position?.y) ? position : null
  } catch { return null }
}

function clampPosition({ x, y }: Position, { width, height }: DOMRect): Position {
  return {
    x: Math.max(margin, Math.min(x, window.innerWidth - width - margin)),
    y: Math.max(margin, Math.min(y, window.innerHeight - height - margin)),
  }
}

function MaLengthInput({ length, onChange }: { length: number; onChange: (length: number) => void }) {
  const [text, setText] = useState<string>()
  return <input type="number" min={1} max={Number.MAX_SAFE_INTEGER} step={1} required value={text ?? String(length)}
    onBlur={() => setText(undefined)} onChange={event => {
      const value = event.currentTarget.value
      setText(value)
      const next = Number(value)
      if (Number.isSafeInteger(next) && next > 0) onChange(next)
    }} />
}

export function MaSettingsDialog({ anchor, lines, onChange, onClose }: {
  anchor: HTMLButtonElement; lines: readonly MaLine[]
  onChange: (update: (lines: MaLine[]) => MaLine[]) => void
  onClose: () => void
}) {
  const [position, setPosition] = useState(readPosition)
  const panel = useRef<HTMLElement>(null)
  const addedLine = useRef<number | null>(null)
  const drag = useRef<{ id: number; offset: Position; moved?: Position } | null>(null)
  const title = useId()

  useLayoutEffect(() => {
    panel.current?.querySelector('button')?.focus()
  }, [])

  useLayoutEffect(() => {
    function place() {
      const rect = panel.current?.getBoundingClientRect()
      if (!rect) return
      const trigger = anchor.getBoundingClientRect()
      setPosition(current => clampPosition(current ?? { x: trigger.right - rect.width, y: trigger.bottom + 6 }, rect))
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor, lines.length])

  function startDrag(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0 || drag.current || (event.target as Element).closest('button')) return
    const rect = panel.current?.getBoundingClientRect()
    if (!rect) return
    drag.current = { id: event.pointerId, offset: { x: event.clientX - rect.left, y: event.clientY - rect.top } }
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  function moveDrag(event: PointerEvent<HTMLElement>) {
    const gesture = drag.current, rect = panel.current?.getBoundingClientRect()
    if (gesture?.id !== event.pointerId || !rect) return
    gesture.moved = clampPosition({ x: event.clientX - gesture.offset.x, y: event.clientY - gesture.offset.y }, rect)
    setPosition(gesture.moved)
  }

  function finishDrag(event: PointerEvent<HTMLElement>) {
    const gesture = drag.current
    if (gesture?.id !== event.pointerId) return
    drag.current = null
    if (gesture.moved) {
      try { window.localStorage.setItem(positionKey, JSON.stringify(gesture.moved)) }
      catch { /* The panel can still move during this session. */ }
    }
  }

  function close() {
    onClose()
    anchor.focus()
  }

  function addLine() {
    const line = createMaLine(lines)
    addedLine.current = line.id
    onChange(current => [...current, line])
  }

  function updateLine(id: number, changes: Partial<Omit<MaLine, 'id'>>) {
    onChange(current => current.map(line => line.id === id ? { ...line, ...changes } : line))
  }

  return <section ref={panel} role="dialog" className="rsi-settings-dialog ma-settings-dialog" aria-labelledby={title}
    style={position ? { left: position.x, top: position.y } : undefined}
    onKeyDown={event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close()
    }}>
    <header onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={finishDrag}
      onPointerCancel={finishDrag} onLostPointerCapture={finishDrag}>
      <strong id={title}>MA settings</strong><button type="button" onClick={close} aria-label="Close MA settings">×</button>
    </header>
    <div className="rsi-settings-body">
      {lines.map((line, index) => <fieldset key={line.id}>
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
          <label>Length<MaLengthInput length={line.length} onChange={length => updateLine(line.id, { length })} /></label>
          <label>Timeframe<select value={line.timeframe ?? ''} onChange={event => updateLine(line.id, {
            timeframe: chartTimeframes.find(frame => frame === event.currentTarget.value),
          })}>
            <option value="">Chart timeframe</option>
            {chartTimeframes.map(frame => <option key={frame} value={frame}>{frame}</option>)}
          </select></label>
          <label>Color<input type="color" value={line.color} onChange={event => updateLine(line.id, { color: event.currentTarget.value })} /></label>
          <label>Thickness<select value={line.lineWidth}
            onChange={event => updateLine(line.id, { lineWidth: Number(event.currentTarget.value) as MaLine['lineWidth'] })}>
            {maLineWidths.map(width => <option key={width} value={width}>{width} px</option>)}
          </select></label>
          <button type="button" title="Remove line" aria-label={`Remove MA line ${index + 1}`}
            onClick={() => onChange(current => current.filter(item => item.id !== line.id))}>×</button>
        </div>
      </fieldset>)}
    </div>
    <footer><button type="button" aria-label="Add MA line" onClick={addLine}>+ Add line</button></footer>
  </section>
}
