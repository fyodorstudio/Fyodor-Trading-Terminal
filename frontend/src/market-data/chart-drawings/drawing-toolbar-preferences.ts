import { drawingTools, type DrawingToolId } from './drawing-tool'

type RectangleStyle = { fillColor?: string; fillOpacity: number; borderColor?: string; borderWidth?: number }
type TrendLineStyle = { color?: string; width?: number; outline: boolean; outlineColor?: string; outlineWidth: number }
type ZoneAlertStyle = {
  borderColor: string; selectedBorderColor: string; pausedBorderColor: string; borderWidth?: number
  fillColor?: string; fillOpacity: number; extensionOpacity: number
}

export type DrawingToolbarPreferences = {
  order: readonly DrawingToolId[]
  rectangle: RectangleStyle
  trendLine: TrendLineStyle
  zoneAlert: ZoneAlertStyle
}

const storageKey = 'fyodor.drawing-toolbar-settings.v1'
const defaultPreferences: DrawingToolbarPreferences = {
  order: drawingTools.map(tool => tool.id),
  rectangle: { fillOpacity: 9 },
  trendLine: { outline: false, outlineWidth: 1 },
  zoneAlert: { borderColor: '#b45309', selectedBorderColor: '#0891b2', pausedBorderColor: '#4f46e5', fillOpacity: 9, extensionOpacity: 5 },
}

const color = (value: unknown) => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value : undefined
const numberInRange = (value: unknown, min: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : undefined

export function readDrawingToolbarPreferences(): DrawingToolbarPreferences {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null')
    const remaining = new Set(defaultPreferences.order)
    const order = Array.isArray(saved?.order) ? saved.order.filter((id: DrawingToolId) => remaining.delete(id)) : []
    const rectangle = saved?.rectangle, trendLine = saved?.trendLine, zoneAlert = saved?.zoneAlert
    const zoneDefaults = defaultPreferences.zoneAlert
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
      zoneAlert: {
        borderColor: color(zoneAlert?.borderColor) ?? zoneDefaults.borderColor,
        selectedBorderColor: color(zoneAlert?.selectedBorderColor) ?? zoneDefaults.selectedBorderColor,
        pausedBorderColor: color(zoneAlert?.pausedBorderColor) ?? zoneDefaults.pausedBorderColor,
        borderWidth: numberInRange(zoneAlert?.borderWidth, 0.5, 12),
        fillColor: color(zoneAlert?.fillColor),
        fillOpacity: numberInRange(zoneAlert?.fillOpacity, 0, 100) ?? zoneDefaults.fillOpacity,
        extensionOpacity: numberInRange(zoneAlert?.extensionOpacity, 0, 100) ?? zoneDefaults.extensionOpacity,
      },
    }
  } catch { return defaultPreferences }
}

export function saveDrawingToolbarPreferences(preferences: DrawingToolbarPreferences) {
  try { window.localStorage.setItem(storageKey, JSON.stringify(preferences)) }
  catch { /* The toolbar can still apply preferences for the session. */ }
}

export function resetDrawingToolStyle(preferences: DrawingToolbarPreferences, tool: 'rectangle' | 'trend-line' | 'zone-price-alert') {
  if (tool === 'rectangle') return { ...preferences, rectangle: defaultPreferences.rectangle }
  if (tool === 'trend-line') return { ...preferences, trendLine: defaultPreferences.trendLine }
  return { ...preferences, zoneAlert: defaultPreferences.zoneAlert }
}

export function drawingStyleVariables({ rectangle, trendLine, zoneAlert }: DrawingToolbarPreferences) {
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
    '--drawing-zone-border': zoneAlert.borderColor,
    '--drawing-zone-selected-border': zoneAlert.selectedBorderColor,
    '--drawing-zone-paused-border': zoneAlert.pausedBorderColor,
    '--drawing-zone-width': zoneAlert.borderWidth === undefined ? undefined : `${zoneAlert.borderWidth}px`,
    '--drawing-zone-fill': zoneAlert.fillColor,
    '--drawing-zone-opacity': zoneAlert.fillOpacity / 100,
    '--drawing-zone-extension-opacity': zoneAlert.extensionOpacity / 100,
  }
}
