export type TradePriceField = 'entryPrice' | 'slPrice' | 'tpPrice'
export type TradePricePreview = { field: TradePriceField; price: number }
export type TradeCash = { currency: string; volume: number; entry: number; profit: number; loss: number }
export type TradeMilestone = { index: number; trigger: number; stop: number; start?: number; pending?: boolean }
export type TradeMilestoneStep = { time: number; price: number }
export type TradeMilestoneLadder = {
  time: number
  bands: { id: string; start: number; end: number; label: string }[]
  armedStop?: number | null
  steps?: readonly TradeMilestoneStep[]
}
export type TradeMilestoneField = 'trigger' | 'lock'
export type TradeMilestoneGuides = {
  id: string
  dragKey: string
  levels: { field: TradeMilestoneField; price: number; label: string; amount: string }[]
  amountAt: (field: TradeMilestoneField, price: number) => string | undefined
}

export type TradeChartDraft = {
  symbol: string
  side: 'buy' | 'sell'
  ticket?: string
  entryPrice?: number
  entryLabel?: string
  entryLineWidth?: 2 | 3
  protectionLineWidth?: 2 | 3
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
  milestoneLadder?: TradeMilestoneLadder
  milestoneGuides?: TradeMilestoneGuides & { onMove: (field: TradeMilestoneField, price: number) => void }
  onMilestoneDrag?: (dragging: boolean) => void
}

export function getPipMultiplier(symbol: string, precision: number): number {
  if (symbol.toUpperCase().includes('XAU')) return 10
  if (symbol.toUpperCase().includes('BTC')) return 1
  return precision === 3 || precision === 2 ? 100 : 10000
}
