export type ScrollbarStyle = 'adaptive' | 'charcoal' | 'blue' | 'red'

export type ChartAppearance = {
  upCandleColor: string
  downCandleColor: string
  priceLineColor: string
  showGrid: boolean
  showSessionCursor?: boolean
  showSessionBreaks?: boolean
  vpPreloadTimeout?: number
  barSpacing: number
  scrollbarStyle: ScrollbarStyle
}

export const defaultChartAppearance: ChartAppearance = {
  upCandleColor: '#18a77d',
  downCandleColor: '#e45462',
  priceLineColor: '#6478ef',
  showGrid: true,
  showSessionCursor: false,
  showSessionBreaks: false,
  barSpacing: 7,
  scrollbarStyle: 'adaptive',
}

const storageKey = 'fyodor.chart-appearance.v1'
const colorPattern = /^#[0-9a-f]{6}$/i

export function readChartAppearance(): ChartAppearance {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(storageKey) ?? '{}') as Partial<ChartAppearance>
    const validScrollbarStyle: ScrollbarStyle =
      parsed.scrollbarStyle === 'charcoal' || parsed.scrollbarStyle === 'blue' || parsed.scrollbarStyle === 'red'
        ? parsed.scrollbarStyle
        : 'adaptive'
    return {
      upCandleColor: colorPattern.test(parsed.upCandleColor ?? '') ? parsed.upCandleColor! : defaultChartAppearance.upCandleColor,
      downCandleColor: colorPattern.test(parsed.downCandleColor ?? '') ? parsed.downCandleColor! : defaultChartAppearance.downCandleColor,
      priceLineColor: colorPattern.test(parsed.priceLineColor ?? '') ? parsed.priceLineColor! : defaultChartAppearance.priceLineColor,
      showGrid: typeof parsed.showGrid === 'boolean' ? parsed.showGrid : defaultChartAppearance.showGrid,
      showSessionCursor: parsed.showSessionCursor === true,
      showSessionBreaks: parsed.showSessionBreaks === true,
      vpPreloadTimeout: Number.isInteger(parsed.vpPreloadTimeout) && parsed.vpPreloadTimeout! >= 1 && parsed.vpPreloadTimeout! <= 600
        ? parsed.vpPreloadTimeout : undefined,
      barSpacing: typeof parsed.barSpacing === 'number' && parsed.barSpacing >= 3 && parsed.barSpacing <= 16
        ? parsed.barSpacing
        : defaultChartAppearance.barSpacing,
      scrollbarStyle: validScrollbarStyle,
    }
  } catch {
    return defaultChartAppearance
  }
}

export function saveChartAppearance(appearance: ChartAppearance) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(appearance))
  } catch {
    // The live setting still applies when storage is unavailable.
  }
}

export type SymbolLabelPosition = { x: number; y: number }
export const defaultSymbolLabelPosition: SymbolLabelPosition = { x: 24, y: 60 }
export const symbolLabelOffsetLimit = { x: 400, y: 240 }
const symbolLabelStorageKey = 'fyodor.chart-symbol-label.v1'

export function readSymbolLabelPosition(): SymbolLabelPosition {
  try {
    const saved = JSON.parse(window.localStorage.getItem(symbolLabelStorageKey) ?? 'null') as Partial<SymbolLabelPosition> | null
    const valid = (value: unknown, max: number): value is number =>
      typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= max
    return {
      x: valid(saved?.x, symbolLabelOffsetLimit.x) ? saved.x : defaultSymbolLabelPosition.x,
      y: valid(saved?.y, symbolLabelOffsetLimit.y) ? saved.y : defaultSymbolLabelPosition.y,
    }
  } catch { return defaultSymbolLabelPosition }
}

export function saveSymbolLabelPosition(position: SymbolLabelPosition) {
  try { window.localStorage.setItem(symbolLabelStorageKey, JSON.stringify(position)) }
  catch { /* The live setting still applies when storage is unavailable. */ }
}
