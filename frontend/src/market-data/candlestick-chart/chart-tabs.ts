import type { ChartTimeframe } from '../contracts/ChartTimeframe'

export const chartSlots = [1, 2, 3, 4, 5, 6] as const
export type ChartSlot = typeof chartSlots[number]
export type ChartFollowMode = 'off' | 'horizontal' | 'both'
export type ChartTab = {
  id: ChartSlot; symbol: string; timeframe: ChartTimeframe; labelSuffix?: string; chartFollowMode?: ChartFollowMode
  soundOnVpChange?: boolean; soundOnVpPocChange?: boolean; terminalId?: string | null; brokerId?: string
}
export type ChartInstrument = { terminalId: string; symbol: string; brokerId?: string }
export type ChartTabsState = { tabs: ChartTab[]; panes: ChartSlot[]; focused: ChartSlot; layout: ChartSlot }
export const symbolLabelSuffixLimit = 80

const legacyStorageKey = 'fyodor.chart-tabs.v1'
const storageKey = 'fyodor.chart-groups.v1'
const defaultTabs: ChartTabsState = { tabs: [{ id: 1, symbol: 'EURUSD', timeframe: 'H1' }], panes: [1], focused: 1, layout: 1 }
const timeframes = new Set(['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'])
const nextFollowMode: Record<ChartFollowMode, ChartFollowMode> = { off: 'horizontal', horizontal: 'both', both: 'off' }

function normalizeLabelSuffix(value: unknown) {
  return typeof value === 'string' ? value.trim().slice(0, symbolLabelSuffixLimit).trimEnd() || undefined : undefined
}

function validChartTabs(saved: ChartTabsState | null | undefined): saved is ChartTabsState {
  if (!saved || !Array.isArray(saved.tabs) || !Array.isArray(saved.panes)
    || !chartSlots.includes(saved.layout) || saved.tabs.length > chartSlots.length) return false
  const ids = new Set(saved.tabs.map(tab => tab?.id))
  return ids.size === saved.tabs.length && saved.panes.length === ids.size && new Set(saved.panes).size === ids.size
    && saved.panes.every(id => ids.has(id)) && (ids.size ? saved.panes.slice(0, saved.layout).includes(saved.focused) : saved.focused === 1)
    && saved.tabs.every(tab => tab && chartSlots.includes(tab.id) && typeof tab.symbol === 'string'
      && /^[A-Za-z0-9._#$-]{1,64}$/.test(tab.symbol) && timeframes.has(tab.timeframe))
}

function readChartTabs(saved: Omit<ChartTabsState, 'tabs'> & { tabs: (ChartTab & { scrollOnNewCandle?: boolean })[] }): ChartTabsState {
  return { ...saved, tabs: saved.tabs.map(({ scrollOnNewCandle, ...tab }) => {
    const mode = tab.chartFollowMode
    const chartFollowMode = mode === 'off' || mode === 'horizontal' || mode === 'both'
      ? mode : scrollOnNewCandle === true ? 'both' : undefined
    const terminalId = typeof tab.terminalId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(tab.terminalId) ? tab.terminalId
      : tab.terminalId === null ? null : undefined
    const brokerId = typeof tab.brokerId === 'string' && tab.brokerId.length <= 160 ? tab.brokerId || undefined : undefined
    return { ...tab, terminalId, brokerId, labelSuffix: normalizeLabelSuffix(tab.labelSuffix), chartFollowMode,
      soundOnVpChange: tab.soundOnVpChange === true ? true : undefined,
      soundOnVpPocChange: tab.soundOnVpPocChange === true ? true : undefined }
  }) }
}

type ChartTabsAction = { type: 'focus' | 'close'; id: ChartSlot }
  | { type: 'layout'; layout: ChartSlot }
  | ({ type: 'add'; timeframe?: ChartTimeframe } & ChartInstrument)
  | { type: 'select'; symbol?: string; timeframe?: ChartTimeframe; terminalId?: string; brokerId?: string }
  | { type: 'set-label-suffix'; suffix: string }
  | { type: 'cycle-chart-follow-mode' }
  | { type: 'set-vp-sound'; id: ChartSlot; trigger: 'band' | 'poc'; enabled: boolean }
  | { type: 'match-visible-timeframes' }

function changeChartTabs(state: ChartTabsState, action: ChartTabsAction): ChartTabsState {
  if (action.type === 'select') {
    if (!state.tabs.length) return state
    return { ...state, tabs: state.tabs.map(tab => {
      if (tab.id !== state.focused) return tab
      const symbol = action.symbol ?? tab.symbol
      const terminalId = action.terminalId ?? tab.terminalId
      const brokerId = action.terminalId ? action.brokerId : tab.brokerId
      return { ...tab, symbol, terminalId, brokerId, timeframe: action.timeframe ?? tab.timeframe,
        labelSuffix: symbol === tab.symbol && terminalId === tab.terminalId && brokerId === tab.brokerId ? tab.labelSuffix : undefined }
    }) }
  }

  if (action.type === 'set-label-suffix') {
    const selected = state.tabs.find(tab => tab.id === state.focused)
    const labelSuffix = normalizeLabelSuffix(action.suffix)
    if (!selected || selected.labelSuffix === labelSuffix) return state
    return { ...state, tabs: state.tabs.map(tab => tab === selected ? { ...tab, labelSuffix } : tab) }
  }

  if (action.type === 'cycle-chart-follow-mode') {
    if (!state.tabs.length) return state
    return { ...state, tabs: state.tabs.map(tab => tab.id === state.focused
      ? { ...tab, chartFollowMode: nextFollowMode[tab.chartFollowMode ?? 'off'] } : tab) }
  }

  if (action.type === 'set-vp-sound') {
    const enabled = action.enabled || undefined
    const field = action.trigger === 'band' ? 'soundOnVpChange' : 'soundOnVpPocChange'
    const selected = state.tabs.find(tab => tab.id === action.id)
    if (!selected || selected[field] === enabled) return state
    return { ...state, tabs: state.tabs.map(tab => tab === selected ? { ...tab, [field]: enabled } : tab) }
  }

  if (action.type === 'match-visible-timeframes') {
    const timeframe = state.tabs.find(tab => tab.id === state.focused)?.timeframe
    if (!timeframe) return state
    const visible = state.panes.slice(0, state.layout)
    const tabs = state.tabs.map(tab => visible.includes(tab.id) && tab.timeframe !== timeframe ? { ...tab, timeframe } : tab)
    return tabs.some((tab, index) => tab !== state.tabs[index]) ? { ...state, tabs } : state
  }

  if (action.type === 'close') {
    if (!state.panes.includes(action.id)) return state
    const panes = state.panes.filter(id => id !== action.id)
    const focused = action.id === state.focused ? panes[Math.min(panes.length - 1, state.panes.indexOf(action.id))] ?? 1 : state.focused
    return { ...state, tabs: state.tabs.filter(tab => tab.id !== action.id), panes, focused }
  }

  if (action.type === 'add') {
    const id = chartSlots.find(id => !state.panes.includes(id))
    if (!id) return state
    const timeframe = action.timeframe ?? state.tabs.find(tab => tab.id === state.focused)?.timeframe ?? 'H1'
    const added = { ...state, tabs: [...state.tabs, { id, symbol: action.symbol, terminalId: action.terminalId, brokerId: action.brokerId, timeframe }],
      panes: [...state.panes, id] }
    return state.tabs.length ? changeChartTabs(added, { type: 'focus', id }) : added
  }

  const layout = action.type === 'layout' ? action.layout : state.layout
  if (!state.tabs.length) return layout === state.layout ? state : { ...state, layout }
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

export type ChartGroup = { id: number; name: string; charts: ChartTabsState }
export type ChartGroupsState = { groups: ChartGroup[]; activeGroupId: number }
export const chartGroupNameLimit = 64

export function readChartGroups(): ChartGroupsState {
  function read(key: string): unknown {
    try { return JSON.parse(localStorage.getItem(key) ?? 'null') }
    catch { return null }
  }
  const saved = read(storageKey) as ChartGroupsState | null
  if (Array.isArray(saved?.groups)) {
    const ids = new Set<number>()
    const groups = saved.groups.filter(group => {
      if (!group || !Number.isSafeInteger(group.id) || group.id < 1 || ids.has(group.id)
        || typeof group.name !== 'string' || !group.name.trim() || group.name.length > chartGroupNameLimit
        || !validChartTabs(group.charts)) return false
      ids.add(group.id)
      return true
    })
    if (groups.length) return { groups: groups.map(group => ({ ...group, charts: readChartTabs(group.charts) })),
      activeGroupId: ids.has(saved.activeGroupId) ? saved.activeGroupId : groups[0].id }
  }
  const legacy = read(legacyStorageKey) as ChartTabsState | null
  return { groups: [{ id: 1, name: 'Group 1', charts: validChartTabs(legacy) ? readChartTabs(legacy) : defaultTabs }], activeGroupId: 1 }
}

export function saveChartGroups(state: ChartGroupsState) {
  try { localStorage.setItem(storageKey, JSON.stringify(state)) }
  catch { /* Charts remain usable with browser storage disabled. */ }
}

type ChartGroupsAction = ChartTabsAction | { type: 'add-group' } | { type: 'select-group'; id: number } | { type: 'delete-group'; id: number }
  | { type: 'rename-group'; id: number; name: string } | { type: 'move-group'; id: number; before: number | null }
  | { type: 'bind-legacy'; terminalId: string | null; brokerId?: string }

function emptyChartGroup(id: number): ChartGroup {
  return { id, name: `Group ${id}`, charts: { tabs: [], panes: [], focused: 1, layout: 4 } }
}

export function changeChartGroups(state: ChartGroupsState, action: ChartGroupsAction): ChartGroupsState {
  if (action.type === 'bind-legacy') {
    if (!state.groups.some(group => group.charts.tabs.some(tab => tab.terminalId === undefined))) return state
    return { ...state, groups: state.groups.map(group => ({ ...group, charts: { ...group.charts,
      tabs: group.charts.tabs.map(tab => tab.terminalId !== undefined ? tab : { ...tab, terminalId: action.terminalId, brokerId: action.brokerId }),
    } })) }
  }
  if (action.type === 'add-group') {
    const id = Math.max(...state.groups.map(group => group.id)) + 1
    return { groups: [...state.groups, emptyChartGroup(id)], activeGroupId: id }
  }
  if (action.type === 'select-group') {
    return action.id !== state.activeGroupId && state.groups.some(group => group.id === action.id)
      ? { ...state, activeGroupId: action.id } : state
  }
  if (action.type === 'delete-group') {
    const index = state.groups.findIndex(group => group.id === action.id)
    if (index < 0) return state
    const groups = state.groups.filter(group => group.id !== action.id)
    if (!groups.length) groups.push(emptyChartGroup(action.id + 1))
    const activeGroupId = state.activeGroupId === action.id ? groups[Math.min(index, groups.length - 1)].id : state.activeGroupId
    return { groups, activeGroupId }
  }
  if (action.type === 'rename-group') {
    const name = action.name.trim().slice(0, chartGroupNameLimit)
    if (!name || !state.groups.some(group => group.id === action.id && group.name !== name)) return state
    return { ...state, groups: state.groups.map(group => group.id === action.id ? { ...group, name } : group) }
  }
  if (action.type === 'move-group') {
    const from = state.groups.findIndex(group => group.id === action.id)
    const to = action.before === null ? state.groups.length : state.groups.findIndex(group => group.id === action.before)
    if (from < 0 || to < 0 || to === from || to === from + 1) return state
    const groups = [...state.groups]
    const [group] = groups.splice(from, 1)
    groups.splice(to > from ? to - 1 : to, 0, group)
    return { ...state, groups }
  }
  const selected = state.groups.find(group => group.id === state.activeGroupId)!
  const charts = changeChartTabs(selected.charts, action)
  return charts === selected.charts ? state : { ...state,
    groups: state.groups.map(group => group === selected ? { ...group, charts } : group) }
}
