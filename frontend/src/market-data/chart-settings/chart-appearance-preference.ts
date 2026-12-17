import readme from '../../../../README.md?raw'
import type { ColorTheme } from '../../appearance/color-theme/color-theme-preference'
import { forexSessionNames, type ForexSessionName } from '../market-watch/forex-sessions'
import { defaultCandleHistory, isCandleCount, type CandleHistoryPreference } from './candle-history-preference'

const notice = readme.match(/^## Chart attribution\r?\n\r?\n([^\r\n]+)\r?\n\r?\n([^\r\n]+) <(https:\/\/www\.tradingview\.com\/)>/m)
export const chartAttribution = notice ? { name: notice[1], copyright: notice[2], url: notice[3] } : null

export type ScrollbarStyle = 'adaptive' | 'charcoal' | 'blue' | 'red'
export type PriceLine = 'close' | 'bid' | 'ask'

export type ChartAppearance = {
  upCandleColor: string
  downCandleColor: string
  priceLineColor?: string // Legacy light-theme color shared by Close and Bid.
  priceLineColors?: Partial<Record<PriceLine, string>>
  priceLineMode: 'close' | 'spread'
  showGrid: boolean
  showTradingViewLogo: boolean
  showSessionCursor?: boolean
  showSessionBreaks?: boolean
  sessionBreakSessions?: readonly ForexSessionName[]
  sessionBreakColors?: Partial<Record<ForexSessionName, string>>
  vpPreloadTimeout?: number
  candleHistory: CandleHistoryPreference
  barSpacing: number
  scrollbarStyle: ScrollbarStyle
}

export function chartPriceLineColor(appearance: ChartAppearance, theme: ColorTheme, line: PriceLine) {
  const customColor = appearance.priceLineColors?.[line]
  if (customColor) return customColor
  if (line === 'ask') return '#d97706'
  return theme === 'dark' ? '#ffffff' : appearance.priceLineColor ?? '#6478ef'
}

export const defaultChartAppearance: ChartAppearance = {
  upCandleColor: '#18a77d',
  downCandleColor: '#e45462',
  priceLineMode: 'close',
  showGrid: true,
  showTradingViewLogo: true,
  showSessionCursor: false,
  showSessionBreaks: false,
  sessionBreakSessions: forexSessionNames,
  candleHistory: defaultCandleHistory,
  barSpacing: 7,
  scrollbarStyle: 'adaptive',
}

const storageKey = 'fyodor.chart-appearance.v1'
const colorPattern = /^#[0-9a-f]{6}$/i

export function readChartAppearance(): ChartAppearance {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(storageKey) ?? '{}') as Partial<ChartAppearance>
    const { sessionBreakSessions, candleHistory } = parsed
    const priceLineColors: ChartAppearance['priceLineColors'] = {}
    for (const line of ['close', 'bid', 'ask'] as const) {
      const color = parsed.priceLineColors?.[line]
      if (typeof color === 'string' && colorPattern.test(color)) priceLineColors[line] = color
    }
    const sessionBreakColors: ChartAppearance['sessionBreakColors'] = {}
    for (const session of forexSessionNames) {
      const color = parsed.sessionBreakColors?.[session]
      if (typeof color === 'string' && colorPattern.test(color)) sessionBreakColors[session] = color
    }
    const validScrollbarStyle: ScrollbarStyle =
      parsed.scrollbarStyle === 'charcoal' || parsed.scrollbarStyle === 'blue' || parsed.scrollbarStyle === 'red'
        ? parsed.scrollbarStyle
        : 'adaptive'
    return {
      upCandleColor: colorPattern.test(parsed.upCandleColor ?? '') ? parsed.upCandleColor! : defaultChartAppearance.upCandleColor,
      downCandleColor: colorPattern.test(parsed.downCandleColor ?? '') ? parsed.downCandleColor! : defaultChartAppearance.downCandleColor,
      priceLineColor: typeof parsed.priceLineColor === 'string' && colorPattern.test(parsed.priceLineColor) ? parsed.priceLineColor : undefined,
      priceLineColors,
      priceLineMode: parsed.priceLineMode === 'spread' ? 'spread' : defaultChartAppearance.priceLineMode,
      showGrid: typeof parsed.showGrid === 'boolean' ? parsed.showGrid : defaultChartAppearance.showGrid,
      showTradingViewLogo: parsed.showTradingViewLogo !== false || chartAttribution === null,
      showSessionCursor: parsed.showSessionCursor === true,
      showSessionBreaks: parsed.showSessionBreaks === true,
      sessionBreakSessions: Array.isArray(sessionBreakSessions)
        ? forexSessionNames.filter(name => sessionBreakSessions.includes(name)) : forexSessionNames,
      sessionBreakColors,
      vpPreloadTimeout: Number.isInteger(parsed.vpPreloadTimeout) && parsed.vpPreloadTimeout! >= 1 && parsed.vpPreloadTimeout! <= 600
        ? parsed.vpPreloadTimeout : undefined,
      candleHistory: {
        initialCandles: isCandleCount(candleHistory?.initialCandles) ? candleHistory.initialCandles : defaultCandleHistory.initialCandles,
        olderCandlesPerLoad: isCandleCount(candleHistory?.olderCandlesPerLoad) ? candleHistory.olderCandlesPerLoad : defaultCandleHistory.olderCandlesPerLoad,
      },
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
const symbolLabelStorageKey = 'fyodor.chart-symbol-label.v1'

export function readSymbolLabelPosition(): SymbolLabelPosition {
  try {
    const saved = JSON.parse(window.localStorage.getItem(symbolLabelStorageKey) ?? 'null') as Partial<SymbolLabelPosition> | null
    const valid = (value: unknown): value is number =>
      typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    return {
      x: valid(saved?.x) ? saved.x : defaultSymbolLabelPosition.x,
      y: valid(saved?.y) ? saved.y : defaultSymbolLabelPosition.y,
    }
  } catch { return defaultSymbolLabelPosition }
}

export function saveSymbolLabelPosition(position: SymbolLabelPosition) {
  try { window.localStorage.setItem(symbolLabelStorageKey, JSON.stringify(position)) }
  catch { /* The live setting still applies when storage is unavailable. */ }
}
