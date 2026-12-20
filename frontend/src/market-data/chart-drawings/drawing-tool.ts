export type DrawingToolId =
  | 'trend-line'
  | 'rectangle'
  | 'horizontal-line'
  | 'supply-line'
  | 'demand-line'
  | 'price-alert'
  | 'trend-price-alert'
  | 'zone-price-alert'
  | 'parallel-channel'
  | 'path'
  | 'arrow'
  | 'text'
  | 'long-position'
  | 'short-position'
  | 'circle'
  | 'price-note'
  | 'vertical-line'
  | 'fib-retracement'
  | 'date-price-range'

export type DrawingToolDefinition = {
  id: DrawingToolId
  label: string
  icon: string
  gesture: 'point' | 'drag' | 'path'
}

export const drawingTools: DrawingToolDefinition[] = [
  { id: 'trend-line', label: 'Trend line', icon: '╱', gesture: 'drag' },
  { id: 'rectangle', label: 'Rectangle', icon: '▭', gesture: 'drag' },
  { id: 'horizontal-line', label: 'Horizontal line', icon: '—', gesture: 'point' },
  { id: 'price-alert', label: 'Horizontal Price Alert', icon: '⏰', gesture: 'point' },
  { id: 'trend-price-alert', label: 'Trend Price Alert', icon: '╱', gesture: 'drag' },
  { id: 'parallel-channel', label: 'Parallel channel', icon: '≋', gesture: 'drag' },
  { id: 'path', label: 'Path', icon: '⌁', gesture: 'path' },
  { id: 'arrow', label: 'Arrow', icon: '↗', gesture: 'drag' },
  { id: 'text', label: 'Text', icon: 'T', gesture: 'point' },
  { id: 'long-position', label: 'Long position', icon: 'L', gesture: 'drag' },
  { id: 'short-position', label: 'Short position', icon: 'S', gesture: 'drag' },
  { id: 'circle', label: 'Circle', icon: '○', gesture: 'drag' },
  { id: 'price-note', label: 'Price note', icon: '$', gesture: 'drag' },
  { id: 'vertical-line', label: 'Vertical line', icon: '│', gesture: 'point' },
  { id: 'fib-retracement', label: 'Fib retracement', icon: 'F', gesture: 'drag' },
  { id: 'date-price-range', label: 'Date and price range', icon: '↔', gesture: 'drag' },
]

const zoneAlertTool: DrawingToolDefinition = { id: 'zone-price-alert', label: 'Zone Alert', icon: '▭', gesture: 'drag' }

export function getDrawingTool(id: DrawingToolId) {
  return id === zoneAlertTool.id ? zoneAlertTool : drawingTools.find(tool => tool.id === id)
}

export function isPriceAlertTool(tool: DrawingToolId | null) {
  return tool === 'price-alert' || tool === 'trend-price-alert' || tool === 'zone-price-alert'
}

export function isRectangleDrawingTool(tool: DrawingToolId) {
  return tool === 'rectangle' || tool === 'zone-price-alert'
}

export function isSupplyDemandTool(tool: DrawingToolId) {
  return tool === 'supply-line' || tool === 'demand-line'
}

export function isHorizontalDrawingTool(tool: DrawingToolId) {
  return tool === 'horizontal-line' || tool === 'price-alert' || isSupplyDemandTool(tool)
}
