import { useCallback, useEffect, useId, useState } from 'react'
import { getDrawingTool, isPriceAlertTool, type DrawingToolId } from './drawing-tool'
import { DrawingToolbarSettings } from './DrawingToolbarSettings'
import type { DrawingToolbarPreferences } from './drawing-toolbar-preferences'
import { useFloatingToolbar } from './use-floating-toolbar'
import './floating-drawing-toolbar.css'

type FloatingDrawingToolbarProps = {
  symbol: string
  activeTool: DrawingToolId | null
  drawingCount: number
  onSelectCrosshair: () => void
  onToolChange: (tool: DrawingToolId | null) => void
  onClearPair: () => void
  wildcardActive?: boolean
  wildcardDisabled?: boolean
  onAddWildcard?: () => void
  priceAlertDisabled?: boolean
  preferences: DrawingToolbarPreferences
  onPreviewPreferences: (draft: DrawingToolbarPreferences | null) => void
  onApplyPreferences: (draft: DrawingToolbarPreferences) => void
}

function PriceAlertIcon({ tool }: { tool: DrawingToolId }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
    {tool === 'zone-price-alert' ? <>
      <rect x="2" y="5" width="11" height="10" rx="1" />
      <path d="M15 5h3m-3 10h3" />
    </> : <>
      <circle cx="10" cy="10" r="6" />
      <path d={tool === 'trend-price-alert' ? 'M6.5 12.5l7-5M3 4l3-3M14 1l3 3' : 'M6.5 10h7M3 4l3-3M14 1l3 3'} />
    </>}
  </svg>
}

export function FloatingDrawingToolbar({
  symbol,
  activeTool,
  drawingCount,
  onSelectCrosshair,
  onToolChange,
  onClearPair,
  priceAlertDisabled = false,
  wildcardActive = false,
  wildcardDisabled = false,
  onAddWildcard,
  preferences,
  onPreviewPreferences,
  onApplyPreferences,
}: FloatingDrawingToolbarProps) {
  const { toolbarRef, position, startDragging } = useFloatingToolbar('fyodor.drawing-toolbar-position.v1', { x: 14, y: 14 })
  const [deleteConfirmationOpen, setDeleteConfirmationOpen] = useState(false)
  const [settingsAnchor, setSettingsAnchor] = useState<HTMLButtonElement | null>(null)
  const settingsId = useId()
  const closeSettings = useCallback(() => setSettingsAnchor(null), [])

  useEffect(() => {
    if (!deleteConfirmationOpen) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDeleteConfirmationOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [deleteConfirmationOpen])

  const clearDrawings = () => {
    onClearPair()
    setDeleteConfirmationOpen(false)
  }

  return (
    <div
      ref={toolbarRef}
      className="floating-drawing-toolbar"
      style={{ transform: `translate(${position.x}px, ${position.y}px)` }}
      aria-label="Chart drawing tools"
    >
      <button
        className="drawing-toolbar-handle"
        type="button"
        onPointerDown={startDragging}
        aria-label="Move drawing toolbar"
        title="Hold and drag to move toolbar"
      >
        <span aria-hidden="true">⠿</span>
      </button>
      <button type="button" className="drawing-toolbar-settings-trigger" aria-label="Drawing toolbar settings"
        title="Drawing toolbar settings" aria-haspopup="dialog" aria-expanded={!!settingsAnchor}
        aria-controls={settingsAnchor ? settingsId : undefined} onClick={event => {
          setDeleteConfirmationOpen(false)
          setSettingsAnchor(event.currentTarget)
        }}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m9 3-.5 2.2-2 .9L4.6 5 2 9.5l1.8 1.4v2.2L2 14.5 4.6 19l1.9-1.1 2 .9L9 21h6l.5-2.2 2-.9 1.9 1.1 2.6-4.5-1.8-1.4v-2.2L22 9.5 19.4 5l-1.9 1.1-2-.9L15 3z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      </button>
      {settingsAnchor && <DrawingToolbarSettings id={settingsId} anchor={settingsAnchor} draft={preferences} initialTool={activeTool}
        onChange={onPreviewPreferences} onApply={onApplyPreferences} onClose={closeSettings} />}
      <button
        className={activeTool === null && !wildcardActive ? 'drawing-toolbar-crosshair active' : 'drawing-toolbar-crosshair'}
        type="button"
        onClick={onSelectCrosshair}
        aria-pressed={activeTool === null && !wildcardActive}
        aria-label="Crosshair and chart navigation"
        title="Crosshair · deselect drawing tool"
      >
        <span className="crosshair-glyph" aria-hidden="true" />
      </button>
      {onAddWildcard && <button type="button" className={wildcardActive ? 'active' : ''} aria-label="Add wildcard on chart" aria-pressed={wildcardActive} disabled={wildcardDisabled} onClick={onAddWildcard} title="Add wildcard · select a candle">✦</button>}
      {preferences.order.map(getDrawingTool).map(tool => tool && (
        <button
          key={tool.id}
          type="button"
          className={activeTool === tool.id ? 'active' : ''}
          onClick={() => onToolChange(activeTool === tool.id ? null : tool.id)}
          aria-pressed={activeTool === tool.id}
          aria-label={tool.label}
          disabled={isPriceAlertTool(tool.id) && priceAlertDisabled}
          title={`${tool.label}${activeTool === tool.id ? ' · click again to return to chart navigation' : ''}`}
        >
          {isPriceAlertTool(tool.id)
            ? <PriceAlertIcon tool={tool.id} />
            : tool.id === 'rectangle'
            ? <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20"><rect x="2" y="4" width="16" height="12" rx="1" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
            : <span aria-hidden="true">{tool.icon}</span>}
        </button>
      ))}

      <span className="drawing-toolbar-separator" aria-hidden="true" />
      <button
        className="drawing-toolbar-trash"
        type="button"
        onClick={() => setDeleteConfirmationOpen((open) => !open)}
        disabled={drawingCount === 0}
        aria-expanded={deleteConfirmationOpen}
        aria-label={`Delete ${symbol} drawings`}
        title={drawingCount === 0 ? `No saved drawings for ${symbol}` : `Delete all ${drawingCount} saved ${symbol} drawings`}
      >
        <span aria-hidden="true">⌫</span>
      </button>
      {deleteConfirmationOpen && (
        <div className="drawing-delete-popover" role="dialog" aria-label={`Delete ${symbol} drawings confirmation`}>
          <strong>Delete all {symbol} drawings?</strong>
          <span>{drawingCount} saved {symbol} drawing{drawingCount === 1 ? '' : 's'} across all timeframes will be removed.</span>
          <div>
            <button type="button" onClick={() => setDeleteConfirmationOpen(false)}>Cancel</button>
            <button className="confirm-delete" type="button" onClick={clearDrawings}>Delete all</button>
          </div>
        </div>
      )}
    </div>
  )
}
