export type TradePriceField = 'entryPrice' | 'slPrice' | 'tpPrice'
export type TradePricePreview = { field: TradePriceField; price: number }
export type TradeCash = { currency: string; volume: number; entry: number; profit: number; loss: number }
export type TradeMilestone = { index: number; trigger: number; stop: number; start?: number; pending?: boolean }
export type TradeMilestoneLadder = { time: number; bands: { start: number; end: number }[]; armedStop?: number | null }

export type TradeChartDraft = {
  symbol: string
  side: 'buy' | 'sell'
  ticket?: string
  entryPrice?: number
  entryLabel?: string
  entryLineWidth?: 2 | 3
  slPrice: number
  tpPrice: number
  slGuide?: number
  tpGuide?: number
  stopLabels?: { sl: string; tp: string }
  priceStep: number
  precision: number
  cash?: TradeCash
  draggable: boolean
  reveal: number
  onPriceChange: (field: TradePriceField, price: number) => void
  onPreview: (preview: TradePricePreview | null) => void
  onOffscreenLevels?: (fields: readonly TradePriceField[]) => void
  draggableFields?: readonly TradePriceField[]
  milestones?: readonly TradeMilestone[]
  onMilestoneChange?: (index: number, price: number) => void
  milestoneLadder?: TradeMilestoneLadder
  onDismiss?: () => void
}

export function getPipMultiplier(symbol: string, precision: number): number {
  if (symbol.toUpperCase().includes('XAU')) return 10
  if (symbol.toUpperCase().includes('BTC')) return 1
  return precision === 3 || precision === 2 ? 100 : 10000
}
