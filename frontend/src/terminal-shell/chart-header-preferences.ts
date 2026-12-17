const storageKey = 'fyodor.chart-header-buttons.v1'

export const chartHeaderButtonLabels = {
  reactionBand: 'Reaction Band (RB)',
  msv2: 'MSV2',
  pctl: 'Parallel Channel Trend Line (PCTL)',
  volumeProfile: 'Volume Profile (VP)',
  marketStructure: 'Market Structure (MS)',
  efficiencyRatio: 'Efficiency Ratio (ER)',
  atr: 'ATR',
  volume: 'Volume',
  rsi: 'RSI',
  macro: 'Macro Factor Data Inspector (MFDI)',
  ma: 'MA',
  eventIcons: 'Event icons',
  drawingToolbar: 'Drawing toolbar',
  recentEvents: 'Recent events',
  detail: 'Currency Detail',
  ranking: 'Heatmap Ranking',
  news: 'News Flow',
  dailyRange: 'Daily Range',
}

export type ChartHeaderButton = keyof typeof chartHeaderButtonLabels
export type ChartHeaderLayout = readonly { id: ChartHeaderButton; visible: boolean }[]

export const defaultChartHeaderLayout: ChartHeaderLayout =
  (Object.keys(chartHeaderButtonLabels) as ChartHeaderButton[]).map(id => ({ id, visible: true }))

export function readChartHeaderLayout(): ChartHeaderLayout {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null')
    if (!Array.isArray(saved)) return defaultChartHeaderLayout

    const remaining = new Set(defaultChartHeaderLayout.map(button => button.id))
    const layout: ChartHeaderLayout[number][] = []
    for (const button of saved) {
      if (typeof button?.visible !== 'boolean' || !remaining.delete(button.id)) continue
      layout.push({ id: button.id, visible: button.visible })
    }
    return [...layout, ...defaultChartHeaderLayout.filter(button => remaining.has(button.id))]
  } catch {
    return defaultChartHeaderLayout
  }
}

export function saveChartHeaderLayout(layout: ChartHeaderLayout) {
  try { window.localStorage.setItem(storageKey, JSON.stringify(layout)) }
  catch { /* Keep the current layout usable when browser storage is unavailable. */ }
}
