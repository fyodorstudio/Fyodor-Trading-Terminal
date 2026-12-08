import { useCallback, useEffect, useState } from 'react'
import { readTradingSnapshot, type TradeSnapshot } from '../entry-trade/dock/use-mt5-trading'
import { cashStopsAvailable } from '../entry-trade/dock/trade-stop-units'
import type { OhlcBar } from '../market-data/contracts/OhlcBar'
import {
  marketStructureDetectionSettings, marketStructureSignalOptions, validMarketStructureDetectionSettings,
  type MarketStructureDetectionSettings, type MarketStructurePreferences,
} from '../market-data/indicators/market-structure/market-structure-preferences'
import { clearBacktestRuns, readBacktestRuns, saveBacktestRun, type BacktestInstrument, type BacktestRun } from './backtest-run'
import { defaultBacktestTradeSettings, runMarketStructureBacktest } from './market-structure-backtest'
import { useBacktestReplay } from './use-backtest-replay'

type TestRange = { scope: string; start: number; candles?: OhlcBar[] }
type Mode = 'instant' | 'replay'
const saveRunsKey = 'fyodor.backtest.save-runs.v1'

function readSaveRuns() {
  try { return window.localStorage.getItem(saveRunsKey) !== 'off' }
  catch { return true }
}

export function useBacktest(open: boolean, scope: string, bars: OhlcBar[], latest: number,
  { connected, generation, symbol, synthetic, marketStructure, changeMarketStructure }: {
    connected: boolean; generation: number; symbol: string; synthetic?: boolean
    marketStructure: MarketStructurePreferences
    changeMarketStructure: (changes: Partial<MarketStructureDetectionSettings>) => void
  }) {
  const [range, setRange] = useState<TestRange | null>(null)
  const [pickerScope, setPickerScope] = useState<string | null>(null)
  const [mode, setMode] = useState<Mode>('instant')
  const [tradeSettings, setTradeSettings] = useState(defaultBacktestTradeSettings)
  const [invalidDetection, setInvalidDetection] = useState<{
    source: MarketStructurePreferences; changes: Partial<MarketStructureDetectionSettings>
  }>()
  const detection = marketStructureDetectionSettings(marketStructure)
  const settings = {
    ...tradeSettings, ...detection,
    ...(invalidDetection?.source === marketStructure ? invalidDetection.changes : {}),
  }
  const validPeriod = Number.isInteger(settings.stopAtrPeriod) && settings.stopAtrPeriod >= 1 && settings.stopAtrPeriod <= 1000
  const validMultiplier = Number.isFinite(settings.stopAtrMultiplier) && settings.stopAtrMultiplier > 0
  const validStep = Number.isFinite(settings.atrStepR) && settings.atrStepR > 0
  const validTrailMove = settings.atrTrailMoveR === null || (Number.isFinite(settings.atrTrailMoveR) && settings.atrTrailMoveR > 0)
  const validTakeProfit = Number.isFinite(settings.takeProfitR) && settings.takeProfitR > 0
  const validFailureLimit = Number.isSafeInteger(settings.failedBreakoutLimit) && settings.failedBreakoutLimit >= 1
  const validEfficiencyLookback = Number.isSafeInteger(settings.efficiencyLookback) && settings.efficiencyLookback >= 1
  const validEfficiencyThreshold = Number.isFinite(settings.efficiencyThreshold) && settings.efficiencyThreshold >= 0 && settings.efficiencyThreshold < 1
  const validEfficiency = validEfficiencyLookback && validEfficiencyThreshold
  const validStructure = validMarketStructureDetectionSettings(settings)
  const settingsError = !validStructure ? 'Check the input ranges in Market structure.' :
    (!validPeriod || !validMultiplier) ? 'Enter a positive ATR risk multiplier and a period from 1 to 1000.' :
    settings.useAtrStop && settings.useAtrStepTrail && !validStep ? 'Enter a positive ATR trail trigger step.' :
    settings.useAtrStop && settings.useAtrStepTrail && !validTrailMove ? 'Enter a positive ATR stop move or leave it blank for breakeven first.' :
    settings.useTakeProfit && !validTakeProfit ? 'Enter a positive take-profit target in R.' :
    settings.exitFailedBreakouts && !validFailureLimit ? 'Enter a whole failed-break count of at least 1.' :
    settings.enterBreakout && settings.useEfficiencyFilter && !validEfficiency ?
      'Enter a whole Efficiency Ratio lookback of at least 1 and a cutoff from 0 up to but below 1.' : undefined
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
    anchor, end, picking, pickAnchor, cancelPicking, settings, setTradeSettings, settingsError, runs, mode, setMode, replay, replayUnavailable,
    changeDetectionSettings(changes: Partial<MarketStructureDetectionSettings>) {
      if (!validMarketStructureDetectionSettings({ ...detection, ...changes })) {
        // Leave incomplete numbers in the dock so the chart always receives valid settings.
        setInvalidDetection({ source: marketStructure, changes })
        return
      }
      setInvalidDetection(undefined)
      changeMarketStructure(changes)
    },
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
        atrStepR: validStep ? settings.atrStepR : defaultBacktestTradeSettings.atrStepR,
        atrTrailMoveR: validTrailMove ? settings.atrTrailMoveR : defaultBacktestTradeSettings.atrTrailMoveR,
        takeProfitR: validTakeProfit ? settings.takeProfitR : defaultBacktestTradeSettings.takeProfitR,
        failedBreakoutLimit: validFailureLimit ? settings.failedBreakoutLimit : defaultBacktestTradeSettings.failedBreakoutLimit,
        efficiencyLookback: validEfficiencyLookback ? settings.efficiencyLookback : defaultBacktestTradeSettings.efficiencyLookback,
        efficiencyThreshold: validEfficiencyThreshold ? settings.efficiencyThreshold : defaultBacktestTradeSettings.efficiencyThreshold,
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
