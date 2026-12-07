import { useCallback, useEffect, useState } from 'react'
import { readTradingSnapshot, type TradeSnapshot } from '../entry-trade/dock/use-mt5-trading'
import { cashStopsAvailable } from '../entry-trade/dock/trade-stop-units'
import type { OhlcBar } from '../market-data/contracts/OhlcBar'
import {
  marketStructureSignalOptions, maxAtrBufferPercent, maxZoneTolerancePercent, swingStrengthLimits, validMarketStructureSignalOptions,
} from '../market-data/indicators/market-structure/market-structure-preferences'
import { clearBacktestRuns, readBacktestRuns, saveBacktestRun, type BacktestInstrument, type BacktestRun } from './backtest-run'
import { defaultBacktestSettings, runMarketStructureBacktest } from './market-structure-backtest'
import { useBacktestReplay } from './use-backtest-replay'

type TestRange = { scope: string; start: number; candles?: OhlcBar[] }
type Mode = 'instant' | 'replay'
const saveRunsKey = 'fyodor.backtest.save-runs.v1'

function readSaveRuns() {
  try { return window.localStorage.getItem(saveRunsKey) !== 'off' }
  catch { return true }
}

export function useBacktest(open: boolean, scope: string, bars: OhlcBar[], latest: number,
  { connected, generation, symbol, synthetic }: { connected: boolean; generation: number; symbol: string; synthetic?: boolean }) {
  const [range, setRange] = useState<TestRange | null>(null)
  const [pickerScope, setPickerScope] = useState<string | null>(null)
  const [mode, setMode] = useState<Mode>('instant')
  const [settings, setSettings] = useState(defaultBacktestSettings)
  const validPeriod = Number.isInteger(settings.stopAtrPeriod) && settings.stopAtrPeriod >= 1 && settings.stopAtrPeriod <= 1000
  const validMultiplier = Number.isFinite(settings.stopAtrMultiplier) && settings.stopAtrMultiplier > 0
  const validStep = Number.isFinite(settings.atrStepR) && settings.atrStepR > 0
  const validFailureLimit = Number.isSafeInteger(settings.failedBreakoutLimit) && settings.failedBreakoutLimit >= 1
  const validStructure = Number.isInteger(settings.swingStrength) && settings.swingStrength >= swingStrengthLimits.min &&
    settings.swingStrength <= swingStrengthLimits.max && Number.isInteger(settings.atrBufferPercent) &&
    settings.atrBufferPercent >= 0 && settings.atrBufferPercent <= maxAtrBufferPercent && Number.isInteger(settings.zoneTolerancePercent) &&
    settings.zoneTolerancePercent >= 0 && settings.zoneTolerancePercent <= maxZoneTolerancePercent &&
    validMarketStructureSignalOptions(settings)
  const settingsError = !validStructure ? 'Check the input ranges in Market structure.' :
    (!validPeriod || !validMultiplier) ? 'Enter a positive ATR risk multiplier and a period from 1 to 1000.' :
    settings.useAtrStop && settings.useAtrStepTrail && !validStep ? 'Enter a positive ATR trail step.' :
    settings.exitFailedBreakouts && !validFailureLimit ? 'Enter a whole failed-break count of at least 1.' : undefined
  const [lotDraft, setLotDraft] = useState<{ key: string; value: number }>()
  const [lotMetadata, setLotMetadata] = useState<{ key: string; snapshot: TradeSnapshot | null }>()
  const metadataKey = `${generation}:${symbol}`
  const canReadLots = open && connected && !synthetic && Boolean(symbol)
  const metadataLoading = canReadLots && lotMetadata?.key !== metadataKey
  const snapshot = lotMetadata?.key === metadataKey ? lotMetadata.snapshot : null
  const brokerQuote = snapshot?.quote
  const lotQuote = brokerQuote && brokerQuote.volume_min > 0 && brokerQuote.volume_max >= brokerQuote.volume_min &&
    brokerQuote.volume_step > 0 ? brokerQuote : undefined
  const lots = lotDraft?.key === metadataKey ? lotDraft.value : lotQuote?.volume_min ?? 0.01
  const lotSteps = lotQuote ? (lots - lotQuote.volume_min) / lotQuote.volume_step : 0
  const validLots = Number.isFinite(lots) && lots > 0 && (!lotQuote || (lots >= lotQuote.volume_min && lots <= lotQuote.volume_max &&
    Math.abs(lotSteps - Math.round(lotSteps)) < 1e-7))
  useEffect(() => {
    if (!canReadLots) return
    const request = new AbortController()
    void readTradingSnapshot(symbol, request.signal)
      .then(snapshot => { if (!request.signal.aborted) setLotMetadata({ key: metadataKey, snapshot }) })
      .catch(() => { if (!request.signal.aborted) setLotMetadata({ key: metadataKey, snapshot: null }) })
    return () => request.abort()
  }, [canReadLots, metadataKey, symbol])
  const [runs, setRuns] = useState(readBacktestRuns)
  const [clearRunsFailed, setClearRunsFailed] = useState(false)
  const [selectedId, selectRun] = useState<string | undefined>()
  const [saveRuns, setSavePreference] = useState(readSaveRuns)
  const [unsaved, setUnsaved] = useState<{ run: BacktestRun; storageFailed: boolean }>()
  const current = range?.scope === scope ? range : null
  const anchor = current?.start ?? null
  const end = current?.candles?.at(-1)?.time ?? bars[latest]?.time
  const picking = open && pickerScope === scope
  if (pickerScope && !picking) setPickerScope(null)
  const finishRun = useCallback((record: BacktestRun) => {
    if (!saveRuns) {
      setUnsaved({ run: record, storageFailed: false })
      return
    }
    try {
      saveBacktestRun(record)
    } catch {
      setUnsaved({ run: record, storageFailed: true })
      return
    }
    setUnsaved(undefined)
    setRuns(existing => [record, ...existing])
    selectRun(record.id)
  }, [saveRuns])
  const replay = useBacktestReplay(open && mode === 'replay', scope, connected && !synthetic, finishRun)
  const replayUnavailable = replay.speed.kind === 'fast-forward' ? undefined :
    synthetic ? 'Tick playback needs an instrument with MT5 tick history.' :
    !connected ? 'Connect to MT5 to load historical ticks.' : undefined
  const cancelPicking = useCallback(() => setPickerScope(null), [])
  const pickAnchor = useCallback((time: number) => {
    if (!picking || latest < 0 || time > bars[latest].time) return false
    setRange({ scope, start: time })
    cancelPicking()
    return true
  }, [picking, latest, bars, scope, cancelPicking])

  return {
    anchor, end, picking, pickAnchor, cancelPicking, settings, setSettings, settingsError, runs, mode, setMode, replay, replayUnavailable,
    saveRuns, unsaved, clearRunsFailed,
    clearRuns() {
      try {
        clearBacktestRuns()
      } catch {
        setClearRunsFailed(true)
        return
      }
      setClearRunsFailed(false)
      setRuns([])
      selectRun(undefined)
    },
    setSaveRuns(save: boolean) {
      setSavePreference(save)
      try { window.localStorage.setItem(saveRunsKey, save ? 'on' : 'off') }
      catch { /* The checkbox still applies for this session. */ }
    },
    selectRun(id: string) {
      if (id === unsaved?.run.id) return
      setUnsaved(undefined)
      selectRun(id)
    },
    lots, setLots(value: number) { setLotDraft({ key: metadataKey, value }) }, lotQuote, validLots, metadataLoading,
    selectedRun: unsaved?.run ?? runs.find(run => run.id === selectedId) ?? runs[0],
    canPick: latest >= 0,
    startPicking() { replay.reset(); setPickerScope(scope) },
    run(instrument: BacktestInstrument) {
      if (!current || picking || metadataLoading || !validLots || settingsError || (mode === 'replay' && replayUnavailable)) return
      const runSettings = { ...settings, ...marketStructureSignalOptions(settings),
        atrStepR: validStep ? settings.atrStepR : defaultBacktestSettings.atrStepR,
        failedBreakoutLimit: validFailureLimit ? settings.failedBreakoutLimit : defaultBacktestSettings.failedBreakoutLimit,
      }
      // Freeze the candles on the first run so changes to parameters use identical data.
      const candles = current.candles ?? bars.slice(0, latest + 1).filter(bar => !bar.closeOnly)
      const last = candles.at(-1)
      if (!last || !candles.some(bar => bar.time === current.start)) return
      setRange({ ...current, candles })
      const createdAt = Date.now()
      const id = globalThis.crypto?.randomUUID?.() ?? `${createdAt}-${Math.random()}`
      const usd = snapshot?.currency === 'USD' && brokerQuote && cashStopsAvailable(brokerQuote)
        ? { step: brokerQuote.price_step, profit: brokerQuote.tick_profit!, loss: brokerQuote.tick_loss! } : undefined
      const record: BacktestRun = { ...instrument, id, createdAt, start: current.start, end: last.time, settings: runSettings, lots,
        lastPrice: last.close, usd,
        result: runMarketStructureBacktest(candles, current.start, runSettings) }
      if (mode === 'instant') finishRun(record)
      else replay.start(candles, record, generation)
    },
  }
}
