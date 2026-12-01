import type { ChartTimeframe } from '../contracts/ChartTimeframe'

export const chartSlots = [1, 2, 3, 4] as const
export type ChartSlot = typeof chartSlots[number]
export type ChartTab = { id: ChartSlot; symbol: string; timeframe: ChartTimeframe }
export type ChartTabsState = { tabs: ChartTab[]; panes: ChartSlot[]; focused: ChartSlot; layout: ChartSlot }

const storageKey = 'fyodor.chart-tabs.v1'
const defaultTabs: ChartTabsState = { tabs: [{ id: 1, symbol: 'EURUSD', timeframe: 'H1' }], panes: [1], focused: 1, layout: 1 }
const timeframes = new Set(['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'])

export function readChartTabs(): ChartTabsState {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as ChartTabsState | null
    if (!saved || !Array.isArray(saved.tabs) || !Array.isArray(saved.panes)
      || !chartSlots.includes(saved.layout) || !saved.tabs.length || saved.tabs.length > chartSlots.length) return defaultTabs
    const ids = new Set(saved.tabs.map(tab => tab?.id))
    if (ids.size !== saved.tabs.length || saved.panes.length !== ids.size || new Set(saved.panes).size !== ids.size
      || !saved.panes.every(id => ids.has(id)) || !saved.panes.slice(0, saved.layout).includes(saved.focused)
      || !saved.tabs.every(tab => tab && chartSlots.includes(tab.id) && typeof tab.symbol === 'string'
        && /^[A-Za-z0-9._#-]{1,64}$/.test(tab.symbol) && timeframes.has(tab.timeframe))) return defaultTabs
    return saved
  } catch {
    return defaultTabs
  }
}

export function saveChartTabs(state: ChartTabsState) {
  try { localStorage.setItem(storageKey, JSON.stringify(state)) }
  catch { /* Charts remain usable with browser storage disabled. */ }
}

type ChartTabsAction = { type: 'focus' | 'close'; id: ChartSlot }
  | { type: 'layout'; layout: ChartSlot }
  | { type: 'add'; symbol: string }
  | { type: 'select'; symbol?: string; timeframe?: ChartTimeframe }

export function changeChartTabs(state: ChartTabsState, action: ChartTabsAction): ChartTabsState {
  if (action.type === 'select') {
    return { ...state, tabs: state.tabs.map(tab => tab.id === state.focused ? {
      ...tab, symbol: action.symbol ?? tab.symbol, timeframe: action.timeframe ?? tab.timeframe,
    } : tab) }
  }

  if (action.type === 'close') {
    if (state.tabs.length <= 1 || !state.panes.includes(action.id)) return state
    const panes = state.panes.filter(id => id !== action.id)
    const focused = action.id === state.focused ? panes[Math.min(panes.length - 1, state.panes.indexOf(action.id))] : state.focused
    return { ...state, tabs: state.tabs.filter(tab => tab.id !== action.id), panes, focused }
  }

  if (action.type === 'add') {
    const id = chartSlots.find(id => !state.panes.includes(id))
    if (!id) return state
    const timeframe = state.tabs.find(tab => tab.id === state.focused)!.timeframe
    const added = { ...state, tabs: [...state.tabs, { id, symbol: action.symbol, timeframe }], panes: [...state.panes, id] }
    return changeChartTabs(added, { type: 'focus', id })
  }

  const layout = action.type === 'layout' ? action.layout : state.layout
  const focused = action.type === 'focus' ? action.id : state.focused
  const nextIndex = state.panes.indexOf(focused)
  if (nextIndex < 0 || (layout === state.layout && focused === state.focused)) return state
  const panes = [...state.panes]
  if (nextIndex >= layout) {
    const replace = action.type === 'focus' ? panes.indexOf(state.focused) : layout - 1
    panes[nextIndex] = panes[replace]
    panes[replace] = focused
  }
  return { ...state, panes, focused, layout }
}
