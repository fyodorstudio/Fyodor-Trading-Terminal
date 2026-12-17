import { useLayoutEffect, useRef } from 'react'
import { bottomDockButtonLabels, defaultBottomDockLayout, type BottomDockLayout } from './bottom-dock-layout'

export function BottomDockSettings({ layout, onChange }: {
  layout: BottomDockLayout
  onChange: (layout: BottomDockLayout) => void
}) {
  const moveFocus = useRef<HTMLSelectElement | null>(null)
  useLayoutEffect(() => {
    const select = moveFocus.current
    if (!select) return
    moveFocus.current = null
    select.focus({ preventScroll: true })
    select.scrollIntoView({ block: 'nearest' })
  }, [layout])

  return <details className="chart-settings-section chart-settings-section--wide bottom-dock-settings">
    <summary>Bottom dock buttons</summary>
    <p>Position 1 is leftmost. Use the eye to show or hide a button.</p>
    <ol>
      {layout.map((button, index) => {
        const label = bottomDockButtonLabels[button.id]
        const visibilityAction = `${button.visible ? 'Hide' : 'Show'} ${label} dock button`
        return <li key={button.id} data-visible={button.visible}>
          <label>
            <span>{label}</span>
            <select aria-label={`Position of ${label}`} value={index + 1} onChange={event => {
              const position = Number(event.currentTarget.value) - 1
              if (position === index) return
              const reordered = [...layout]
              reordered.splice(index, 1)
              reordered.splice(position, 0, button)
              if (event.currentTarget === document.activeElement) moveFocus.current = event.currentTarget
              onChange(reordered)
            }}>
              {layout.map((_, slot) => <option key={slot} value={slot + 1}>{slot + 1}</option>)}
            </select>
          </label>
          <button type="button" aria-label={visibilityAction} title={visibilityAction}
            onClick={() => onChange(layout.map(item => item.id === button.id ? { ...item, visible: !item.visible } : item))}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {button.visible ? <>
                <path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Z" />
                <circle cx="12" cy="12" r="2.5" />
              </> : <path d="m3 3 18 18M10 6.2c.6-.1 1.3-.2 2-.2 6 0 10 6 10 6a18 18 0 0 1-3 3.2M6 7.8A18 18 0 0 0 2 12s4 6 10 6c1.4 0 2.7-.3 3.9-.9" />}
            </svg>
          </button>
        </li>
      })}
    </ol>
    <button type="button" onClick={() => onChange(defaultBottomDockLayout)}>Reset dock buttons</button>
  </details>
}
