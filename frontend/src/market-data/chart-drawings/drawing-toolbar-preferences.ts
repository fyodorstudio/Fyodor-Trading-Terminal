import { drawingTools, type DrawingToolId } from './drawing-tool'

type RectangleStyle = { fillColor?: string; fillOpacity: number; borderColor?: string; borderWidth?: number }
type TrendLineStyle = { color?: string; width?: number; outline: boolean; outlineColor?: string; outlineWidth: number }

export type DrawingToolbarPreferences = {
  order: readonly DrawingToolId[]
  rectangle: RectangleStyle
  trendLine: TrendLineStyle
}

const storageKey = 'fyodor.drawing-toolbar-settings.v1'
const defaultPreferences: DrawingToolbarPreferences = {
  order: drawingTools.map(tool => tool.id),
  rectangle: { fillOpacity: 9 },
  trendLine: { outline: false, outlineWidth: 1 },
}

const color = (value: unknown) => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value : undefined
const numberInRange = (value: unknown, min: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : undefined

export function readDrawingToolbarPreferences(): DrawingToolbarPreferences {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null')
    const remaining = new Set(defaultPreferences.order)
    const order = Array.isArray(saved?.order) ? saved.order.filter((id: DrawingToolId) => remaining.delete(id)) : []
    const rectangle = saved?.rectangle, trendLine = saved?.trendLine
    return {
      order: [...order, ...remaining],
      rectangle: {
        fillColor: color(rectangle?.fillColor),
        fillOpacity: numberInRange(rectangle?.fillOpacity, 0, 100) ?? defaultPreferences.rectangle.fillOpacity,
        borderColor: color(rectangle?.borderColor),
        borderWidth: numberInRange(rectangle?.borderWidth, 0.5, 12),
      },
      trendLine: {
        color: color(trendLine?.color),
        width: numberInRange(trendLine?.width, 0.5, 12),
        outline: trendLine?.outline === true,
        outlineColor: color(trendLine?.outlineColor),
        outlineWidth: numberInRange(trendLine?.outlineWidth, 0.5, 6) ?? defaultPreferences.trendLine.outlineWidth,
      },
    }
  } catch { return defaultPreferences }
}

export function saveDrawingToolbarPreferences(preferences: DrawingToolbarPreferences) {
  try { window.localStorage.setItem(storageKey, JSON.stringify(preferences)) }
  catch { /* The toolbar can still apply preferences for the session. */ }
}

export function resetDrawingToolStyle(preferences: DrawingToolbarPreferences, tool: 'rectangle' | 'trend-line') {
  return tool === 'rectangle' ? { ...preferences, rectangle: defaultPreferences.rectangle }
    : { ...preferences, trendLine: defaultPreferences.trendLine }
}

export function drawingStyleVariables({ rectangle, trendLine }: DrawingToolbarPreferences) {
  return {
    '--drawing-rectangle-fill': rectangle.fillColor,
    '--drawing-rectangle-opacity': rectangle.fillOpacity / 100,
    '--drawing-rectangle-border': rectangle.borderColor,
    '--drawing-rectangle-width': rectangle.borderWidth === undefined ? undefined : `${rectangle.borderWidth}px`,
    '--drawing-trend-color': trendLine.color,
    '--drawing-trend-width': trendLine.width === undefined ? undefined : `${trendLine.width}px`,
    '--drawing-trend-outline-color': trendLine.outlineColor,
    '--drawing-trend-outline-width': `${trendLine.outlineWidth}px`,
    '--drawing-trend-outline-display': trendLine.outline ? 'inline' : undefined,
  }
}
