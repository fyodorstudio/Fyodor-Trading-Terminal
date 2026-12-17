export type SymbolQuote = {
  symbol: string
  description: string
  mt5Folder?: string
  synthetic?: boolean
  indexLevel?: number
  indexExpiresAt?: number
  tickChartTime?: number
  tickAt?: number
  bid: number
  ask: number
  point?: number
  dailyRangePrice?: number | null
  dailyChange: number | null
  dailyHigh?: number | null
  dailyLow?: number | null
  precision: number
}
