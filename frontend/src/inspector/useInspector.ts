import { useCallback, useMemo, useState } from 'react'
import type { EconomicCalendarEvent } from '../economic-calendar/contracts/calendar-event'
import type { ChartTimeframe } from '../market-data/contracts/ChartTimeframe'
import type { OhlcBar } from '../market-data/contracts/OhlcBar'
import type { TimeDisplayPreference } from '../appearance/time-display/time-display-preference'
import { displayDateKey, displayWeekDateKeys, type CalendarDisplayRange } from '../economic-calendar/time/calendar-display-range'
import { inspectorDisplayRange, inspectorRangeDates, type InspectorRangePreset } from './inspector-date-range'
import { buildInspectorMarkers } from './chart/build-markers'
import { filterInspectorReleases } from './filters/filter-releases'
import { groupInspectorReleases } from './releases/group-releases'
import { groupInspectorDays, selectedInspectorRelease } from './releases/group-days'
import { inspectorPreferenceKey, readInspectorPreferences, readSpecialInspectorPreferences, saveInspectorPreferences, saveSpecialInspectorPreferences, supportsInspector, type InspectorPreferences, type InspectorPreferenceUpdate } from './preferences/inspector-preferences'
import { chartEventSymbol as inspectorPair, chartEventCurrencies as inspectorPairCurrencies } from '../economic-calendar/forex/chart-event-scope'
import { createInspectorReadingSelector } from '../economic-calendar/forex/select-pair-readings'
import { useStoredCalendar } from '../economic-calendar/storage/useStoredCalendar'
import { chartCalendarRows } from '../economic-calendar/storage/chart-calendar-rows'
import { policyEpisodeWindowMs } from './episodes/policy-episodes'
import { groupSimultaneousReleases } from './releases/simultaneous-releases'
import { useMarkerBars } from './chart/useMarkerBars'
import { isMajorCurrency, majorCurrencies, type MajorCurrency } from '../economic-calendar/forex/currencies'

import { useCalendarNow } from './useCalendarNow'
import { chartClockToUtc, utcToChartClock, type ChartClockScope } from '../appearance/time-display/chart-clock'
import { parseDisplayClockInput } from '../appearance/time-display/display-clock-input'

const noEvents: EconomicCalendarEvent[] = []

function useReleaseGroups(readings: EconomicCalendarEvent[], preferences: InspectorPreferences, range: CalendarDisplayRange | null,
  display: TimeDisplayPreference, clock: ChartClockScope) {
  const allReleases = useMemo(() => groupInspectorReleases(readings), [readings])
  const displayReleases = useMemo(() => groupSimultaneousReleases(allReleases), [allReleases])
  const dailyPublications = useMemo(() => preferences.symbolGrouping === 'day' ? groupInspectorReleases(readings, false) : [],
    [readings, preferences.symbolGrouping])
  const releases = useMemo(() => {
    if (preferences.symbolGrouping === 'day') {
      return groupInspectorDays(dailyPublications, preferences.families, range, display, clock)
    }
    return filterInspectorReleases(displayReleases, preferences, range, release => release.timingUncertain && release.serverTime > 0 ?
      parseDisplayClockInput(`${new Date(release.serverTime * 1000).toISOString().slice(0, 10)}T00:00`, display) :
      chartClockToUtc(release.serverTime * 1000, clock))
  }, [dailyPublications, displayReleases, preferences, range, display, clock])
  return { allReleases, displayReleases, releases }
}

export function useInspector({ events = noEvents, symbol, bars, timeframe, timeDisplay, clockOffsetMs, brokerId, brokerOffsetSeconds = 0,
  calendarSourceId = brokerId, eventIconsVisible, specialActive = false, focusActive = true }: {
  events?: EconomicCalendarEvent[]; symbol: string; bars: OhlcBar[]; timeframe: ChartTimeframe
  timeDisplay: TimeDisplayPreference; clockOffsetMs: number
  brokerId?: string | null; brokerOffsetSeconds?: number
  calendarSourceId?: string | null
  eventIconsVisible?: boolean
  specialActive?: boolean
  focusActive?: boolean
}) {
  const brokerTime = brokerId !== undefined
  const rangeDisplay = timeDisplay
  const preferenceSymbol = inspectorPair(symbol) ?? symbol
  const preferenceKey = inspectorPreferenceKey(symbol)
  const [savedPairKey, setSavedPairKey] = useState(preferenceKey)
  const [savedPreferences, setSavedPreferences] = useState(() => readInspectorPreferences(symbol))
  const [savedSpecialPreferences, setSavedSpecialPreferences] = useState(readSpecialInspectorPreferences)
  const [preview, setPreview] = useState<{ pair?: InspectorPreferences; special?: InspectorPreferences }>({})
  const preferences = preview.pair ?? savedPreferences
  const specialPreferences = preview.special ?? savedSpecialPreferences
  const [storageFailed, setStorageFailed] = useState(false)
  const [rangePreset, setRangePreset] = useState<InspectorRangePreset>('year-window')
  const now = useCalendarNow(clockOffsetMs)
  const initialWeek = displayWeekDateKeys(displayDateKey(now, rangeDisplay))
  const [customFrom, setCustomFrom] = useState(initialWeek.start)
  const [customTo, setCustomTo] = useState(initialWeek.end)
  const [selection, setSelection] = useState<{ id: string; special: boolean } | null>(null)
  const [eventFocus, setEventFocus] = useState<{ key: string; valueId: string; currency: MajorCurrency; at: number | null; date: string } | null>(null)
  const focusKey = `${calendarSourceId}:${preferenceKey}`
  if (savedPairKey !== preferenceKey) {
    setSavedPairKey(preferenceKey); setSavedPreferences(readInspectorPreferences(symbol)); setPreview({}); setSelection(null); setStorageFailed(false)
  }
  const supported = supportsInspector(symbol)
  const today = displayDateKey(now, rangeDisplay)
  const rangeDates = useMemo(() => inspectorRangeDates(rangePreset, today, customFrom, customTo), [rangePreset, today, customFrom, customTo])
  const range = useMemo(() => inspectorDisplayRange(rangeDates, rangeDisplay), [rangeDates, rangeDisplay])
  const selectCustomRange = useCallback((from: string, to: string) => {
    if (!inspectorDisplayRange({ from, to }, rangeDisplay)) return
    setCustomFrom(from); setCustomTo(to); setRangePreset('custom')
  }, [rangeDisplay])
  // Include neighboring legacy policy companions before exact-time presentation.
  const clock = useMemo(() => ({ brokerId: brokerId ?? calendarSourceId ?? null, brokerOffsetSeconds }),
    [brokerId, calendarSourceId, brokerOffsetSeconds])
  const storageRange = useMemo(() => {
    if (!range) return null
    const margin = policyEpisodeWindowMs
    const from = utcToChartClock(range.from - margin, clock), to = utcToChartClock(range.to + margin, clock)
    // Unknown brokers still have usable publication UTC. Fetch a conservative
    // raw window for their list; never invent chart coordinates from it.
    return from === null || to === null ? { from: range.from - margin - 86400000, to: range.to + margin + 86400000 } : { from, to }
  }, [range, clock])
  const currencies = inspectorPairCurrencies(symbol)
  const storage = useStoredCalendar(calendarSourceId, storageRange, (supported || specialActive) && brokerTime,
    { currencies: specialActive ? majorCurrencies : currencies }, brokerId)
  const focus = focusActive && eventFocus?.key === focusKey ? eventFocus : null
  const focusRange = useMemo(() => {
    if (!focus) return null
    const center = focus.at ?? Date.parse(focus.date + 'T12:00:00Z')
    const from = utcToChartClock(center - 86400000, clock), to = utcToChartClock(center + 86400000, clock)
    return { from: from ?? center - 2 * 86400000, to: to ?? center + 2 * 86400000 }
  }, [focus, clock])
  const focusCurrency = focus?.currency
  const focusCurrencies = useMemo(() => focusCurrency ? [focusCurrency] : [], [focusCurrency])
  const focusStorage = useStoredCalendar(calendarSourceId, focusRange, !!focus && brokerTime, { currencies: focusCurrencies }, brokerId)
  const focusedRelease = useMemo(() => !focus ? null : groupSimultaneousReleases(groupInspectorReleases(focusStorage.events, false))
    .find(release => release.events.some(event => event.value_id === focus.valueId)) ?? null, [focus, focusStorage.events])
  const focusEvent = useCallback((reading: { value_id: string; at: number | null; date: string }, currency: string) => {
    if (!isMajorCurrency(currency)) return
    setEventFocus({ key: focusKey, valueId: reading.value_id, currency, at: reading.at, date: reading.date })
  }, [focusKey])
  const scheduleCutoff = Math.floor(now / 60_000) * 60_000
  const readings = useMemo(() => brokerTime ? chartCalendarRows(storage.events, scheduleCutoff) : events,
    [brokerTime, storage.events, events, scheduleCutoff])
  const selectPairReadings = useMemo(() => createInspectorReadingSelector(currencies), [currencies])
  const pairReadings = useMemo(() => selectPairReadings(readings), [readings, selectPairReadings])
  const selectSpecialReadings = useMemo(() => createInspectorReadingSelector(majorCurrencies), [])
  const specialReadings = useMemo(() => specialActive ? selectSpecialReadings(readings) : noEvents,
    [specialActive, readings, selectSpecialReadings])
  const { allReleases, displayReleases, releases } = useReleaseGroups(pairReadings, preferences, range, timeDisplay, clock)
  const special = useReleaseGroups(specialReadings, specialPreferences, range, timeDisplay, clock)
  const markerBars = useMarkerBars(bars)
  // The terminal's universal switch supersedes legacy per-instrument visibility;
  // preserve stored preferences and their family/color/grouping selections.
  const activePreferences = specialActive ? specialPreferences : preferences
  const markerPreferences = useMemo(() => eventIconsVisible === undefined ? activePreferences : { ...activePreferences, showSymbols: eventIconsVisible }, [activePreferences, eventIconsVisible])
  const markerReleases = specialActive ? special.releases : releases
  const buildMarkersForBars = useCallback((candles: readonly Pick<OhlcBar, 'time'>[]) =>
    buildInspectorMarkers(markerReleases, markerPreferences, candles, timeframe), [markerReleases, markerPreferences, timeframe])
  const markers = useMemo(() => buildMarkersForBars(markerBars), [buildMarkersForBars, markerBars])
  const selectRelease = useCallback((id: string | null) => { setEventFocus(null); setSelection(id === null ? null : { id, special: false }) }, [])
  const selectMarkerRelease = useCallback((id: string) => { setEventFocus(null); setSelection({ id, special: specialActive }) }, [specialActive])
  const selectedRelease = focus ? focusedRelease : selection?.special ?
    selectedInspectorRelease(special.releases, special.displayReleases, selection.id, timeDisplay) :
    selectedInspectorRelease(releases, displayReleases, selection?.id ?? null, timeDisplay)
  const focusedValueId = focus?.valueId ?? null
  const focusError = focus ? focusStorage.error ?? (!focusStorage.loading && !focusedRelease ? 'Requested release is unavailable in the stored calendar.' : null) : null
  const focusLoading = !!focus && focusStorage.loading
  const clearFilterPreview = useCallback(() => setPreview(current => current.pair || current.special ? {} : current), [])
  const applyPreferences = useCallback((next: InspectorPreferences, mode: InspectorPreferenceUpdate = 'save') => {
    const normalized = { ...next, symbolGrouping: next.symbolGrouping === 'day' ? 'day' as const : 'release' as const,
    }
    if (mode === 'preview') { setPreview(current => ({ ...current, pair: normalized })); return }
    setSavedPreferences(normalized)
    setPreview(current => current.pair ? { ...current, pair: undefined } : current)
    try { saveInspectorPreferences(preferenceSymbol, normalized); setStorageFailed(false) }
    catch { setStorageFailed(true) }
  }, [preferenceSymbol])
  const applySpecialPreferences = useCallback((next: InspectorPreferences, mode: InspectorPreferenceUpdate = 'save') => {
    if (mode === 'preview') { setPreview(current => ({ ...current, special: next })); return }
    setSavedSpecialPreferences(next)
    setPreview(current => current.special ? { ...current, special: undefined } : current)
    try { saveSpecialInspectorPreferences(next); setStorageFailed(false) }
    catch { setStorageFailed(true) }
  }, [])
  return useMemo(() => ({ supported, preferences, applyPreferences, specialActive, specialPreferences, applySpecialPreferences, clearFilterPreview,
    markerColors: activePreferences.currencyColors, selectMarkerRelease, storageFailed, rangePreset, setRangePreset, customFrom, setCustomFrom,
    customTo, setCustomTo, range, rangeDates, today, selectCustomRange, allReleases, releases, markers, selectedRelease, selectRelease, now,
    markerBars, buildMarkersForBars, brokerTime, brokerOffsetSeconds, brokerId, calendarSourceId, storage, focusEvent, focusedValueId, focusError, focusLoading }),
    [supported, preferences, applyPreferences, specialActive, specialPreferences, applySpecialPreferences, clearFilterPreview, activePreferences.currencyColors,
      selectMarkerRelease, storageFailed, rangePreset, customFrom, customTo, range, rangeDates, today,
      selectCustomRange, allReleases, releases, markers, selectedRelease, selectRelease, now, markerBars, buildMarkersForBars,
      brokerTime, brokerOffsetSeconds, brokerId, calendarSourceId, storage, focusEvent, focusedValueId, focusError, focusLoading])
}
export type InspectorView = ReturnType<typeof useInspector>
