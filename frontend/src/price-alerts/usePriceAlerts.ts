import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChartTimeframe } from '../market-data/contracts/ChartTimeframe'
import type { SymbolQuote } from '../market-data/contracts/SymbolQuote'
import type { ChartDrawingPoint } from '../market-data/chart-drawings/chart-drawing-record'
import { validMaAlert, type MaAlertSettings } from './ma-alert'
import { alertDirection, priceAlertMatchesSource, priceAlertQuote, priceAlertStorageKey, readPriceAlerts, savePriceAlerts,
  type PriceAlert, type PriceAlertStore } from './price-alert-store'
import { trendAlertPoints, type TrendAlertOptions } from './trend-alert'
import type { TrendAlertScale } from './trend-alert-scale'
import type { PriceAlertMonitorStatus } from './usePriceAlertMonitor'
import { usePriceAlertSubset } from './price-alert-sources'
import { useAlertSound } from './useAlertSound'
import { usePriceAlertDelivery } from './usePriceAlertDelivery'
import type { AlertSoundSettings } from './price-alert-tones'
import { customAlertSoundKey } from './custom-alert-sound'
import { createZoneAlert } from './zone-alert'

export function usePriceAlertStore(brokerId: string | null, quotes: SymbolQuote[], live: boolean, terminalId?: string | null, allowLegacy = true) {
  const [store, setStore] = useState(readPriceAlerts)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const current = useRef(store)
  const feed = useRef({ brokerId, quotes, live, terminalId, allowLegacy })
  useLayoutEffect(() => { feed.current = { brokerId, quotes, live, terminalId, allowLegacy } }, [brokerId, quotes, live, terminalId, allowLegacy])
  const [storageError, setStorageError] = useState(false)
  const draggingAlertId = useRef<string | null>(null)
  const monitors = useRef(new Set<{ reset: (id: string) => void; check: () => void }>())
  const resetAlertSamples = useCallback((id: string) => {
    for (const monitor of monitors.current) monitor.reset(id)
  }, [])
  const checkAlerts = useCallback(() => {
    for (const monitor of monitors.current) monitor.check()
  }, [])
  const commit = useCallback((next: PriceAlertStore) => {
    current.current = next
    setStorageError(!savePriceAlerts(next))
    setStore(next)
  }, [])
  const brokerAlerts = usePriceAlertSubset(store.alerts, brokerId, terminalId, allowLegacy)
  const monitoring = useMemo(() => ({ current, commit, draggingAlertId, monitors }), [commit])
  const deliveryFlush = useRef<() => Promise<void>>(async () => {})
  const silenceDelivery = useRef<() => void>(() => {})
  const onEnabled = useCallback(() => deliveryFlush.current(), [])
  const onStop = useCallback(() => silenceDelivery.current(), [])
  const patchSettings = useCallback((patch: Partial<AlertSoundSettings>) => commit({ ...current.current, ...patch }), [commit])
  const syncSettings = useCallback(() => { const next = readPriceAlerts(); current.current = next; setStore(next) }, [])
  const audio = useAlertSound({
    current, settingsKey: priceAlertStorageKey, customSoundKey: customAlertSoundKey, patchSettings, syncSettings,
    fallbackMessage: 'Custom sound unavailable; using Thin for this price alert. Re-upload the file to restore it.', onEnabled, onStop,
  })
  const { playAlert, enableSound } = audio
  const delivery = usePriceAlertDelivery(store, current, commit, playAlert)
  useLayoutEffect(() => { deliveryFlush.current = delivery.flush; silenceDelivery.current = delivery.silence }, [delivery.flush, delivery.silence])
  useEffect(() => {
    // Restored alerts and idle/suspended browsers also need audio preparation,
    // not only the drawing-toolbar path used when initially creating an alert.
    const prepare = () => { if (current.current.playSound && current.current.alerts.some(alert => alert.status === 'armed' || alert.soundStatus === 'pending')) void enableSound() }
    window.addEventListener('pointerdown', prepare); window.addEventListener('keydown', prepare)
    return () => { window.removeEventListener('pointerdown', prepare); window.removeEventListener('keydown', prepare) }
  }, [enableSound])
  const changeDraggingAlert = useCallback((id: string | null) => {
    draggingAlertId.current = id
    if (id) resetAlertSamples(id)
    if (id && current.current.playSound) void enableSound()
    if (id === null) checkAlerts()
  }, [enableSound, checkAlerts, resetAlertSamples])
  const addAlert = useCallback((symbol: string, price: number, precision: number, points?: ChartDrawingPoint[], trendScale?: TrendAlertScale,
    options?: TrendAlertOptions) => {
    const { brokerId, quotes, live, terminalId } = feed.current
    if (!brokerId || !Number.isFinite(price) || price <= 0) return ''
    const target = Number(price.toFixed(precision))
    if (target <= 0) return ''
    const trend = points && trendAlertPoints(points)
    if (points && !trend) return ''
    const id = crypto.randomUUID()
    const bid = live ? priceAlertQuote(quotes.find(quote => quote.symbol === symbol)) : undefined
    commit({ ...current.current, alerts: [...current.current.alerts, {
      id, brokerId, symbol, terminalId: terminalId ?? undefined, price: target, precision,
      ...(trend ? { trend, trendScale, ...(options?.trendRay ? { trendRay: true } : {}) } : {}),
      ...(options?.name ? { name: options.name } : {}),
      direction: trend ? null : alertDirection(target, bid), status: 'armed',
      createdAt: Date.now(), triggeredAt: null, triggeredBid: null,
    }] })
    return id
  }, [commit])
  const addMaAlert = useCallback((symbol: string, ma: MaAlertSettings) => {
    const { brokerId, quotes, live, terminalId } = feed.current
    const quote = quotes.find(item => item.symbol === symbol)
    if (!brokerId || !live || !quote || !validMaAlert(ma)) return ''
    if (current.current.playSound) void enableSound()
    const id = crypto.randomUUID()
    commit({ ...current.current, alerts: [...current.current.alerts, {
      id, brokerId, symbol, terminalId: terminalId ?? undefined, precision: quote.precision, ma, direction: null, status: 'armed',
      createdAt: Date.now(), triggeredAt: null, triggeredBid: null,
    }] })
    return id
  }, [commit, enableSound])
  const addZoneAlert = useCallback((symbol: string, points: ChartDrawingPoint[], timeframe: ChartTimeframe) => {
    const { brokerId, live, quotes, terminalId } = feed.current
    const quote = quotes.find(item => item.symbol === symbol)
    if (!brokerId || !live || !quote) return ''
    const zone = createZoneAlert(points, timeframe, quote.precision)
    if (!zone) return ''
    const id = crypto.randomUUID()
    commit({ ...current.current, alerts: [...current.current.alerts, {
      id, brokerId, symbol, terminalId: terminalId ?? undefined, precision: quote.precision, zone, direction: null, status: 'armed',
      createdAt: Date.now(), triggeredAt: null, triggeredBid: null,
    }] })
    checkAlerts()
    return id
  }, [commit, checkAlerts])
  const updateAlert = useCallback((id: string, action: 'pause' | 'arm' | 'delete' | 'price' | 'move', price?: number) => {
    const { brokerId, quotes, live, terminalId, allowLegacy } = feed.current
    if ((action === 'price' || action === 'move') && (price === undefined || !Number.isFinite(price) || price <= 0)) return
    const alerts = current.current.alerts.flatMap<PriceAlert>(alert => {
      if (alert.id !== id) return [alert]
      if ((alert.trend || alert.ma || alert.zone) && (action === 'price' || action === 'move')) return [alert]
      if (action === 'move' && (!priceAlertMatchesSource(alert, brokerId, terminalId, allowLegacy) || alert.status === 'triggered')) return [alert]
      if (action === 'delete') return []
      if (alert.zone) return [action === 'pause'
        ? { ...alert, status: 'paused', queuedSounds: undefined, soundStatus: alert.soundStatus === 'pending' ? 'muted' : alert.soundStatus }
        : { ...alert, status: 'armed' }]
      if (action === 'pause') return [{ ...alert, status: 'paused' as const, soundStatus: alert.soundStatus === 'pending' ? 'muted' as const : alert.soundStatus }]
      if (alert.ma) return [{ ...alert, status: 'armed', direction: null, maArmedAt: Date.now(),
        triggeredAt: null, triggeredBid: null, soundStatus: undefined, soundDeliveryId: undefined }]
      const target = action === 'price' || action === 'move' ? Number(price!.toFixed(alert.precision)) : alert.price
      if (target <= 0) return [alert]
      const bid = live && priceAlertMatchesSource(alert, brokerId, terminalId, allowLegacy) ? priceAlertQuote(quotes.find(quote => quote.symbol === alert.symbol)) : undefined
      return [{ ...alert, price: target, direction: alert.trend ? null : alertDirection(target, bid), status: action === 'move' ? alert.status : 'armed' as const,
        ...(alert.trend ? { trendArmedAt: Date.now() } : {}),
        triggeredAt: null, triggeredBid: null, soundStatus: undefined, soundDeliveryId: undefined }]
    })
    resetAlertSamples(id)
    commit({ ...current.current, alerts })
    if (action === 'arm' && alerts.some(alert => alert.id === id && alert.zone)) checkAlerts()
  }, [commit, checkAlerts, resetAlertSamples])
  const moveTrendAlert = useCallback((id: string, points: ChartDrawingPoint[], trendScale?: TrendAlertScale) => {
    const trend = trendAlertPoints(points)
    if (!trend) return
    const alert = current.current.alerts.find(item => item.id === id)
    if (!alert?.trend || !priceAlertMatchesSource(alert, feed.current.brokerId, feed.current.terminalId, feed.current.allowLegacy) || alert.status === 'triggered'
      || (alert.trendScale && trendScale?.timeframe !== alert.trendScale.timeframe)) return
    resetAlertSamples(id)
    commit({ ...current.current, alerts: current.current.alerts.map(item => item === alert
      ? { ...alert, trend, trendScale, trendArmedAt: Date.now(), price: trend[0].price } : item) })
  }, [commit, resetAlertSamples])
  const moveZoneAlert = useCallback((id: string, points: ChartDrawingPoint[]) => {
    const alert = current.current.alerts.find(item => item.id === id)
    if (!alert?.zone || !priceAlertMatchesSource(alert, feed.current.brokerId, feed.current.terminalId, feed.current.allowLegacy)) return
    const zone = createZoneAlert(points, alert.zone.timeframe, alert.precision)
    if (!zone) return
    resetAlertSamples(id)
    commit({ ...current.current, alerts: current.current.alerts.map(item => item === alert ? { ...alert, zone } : item) })
    checkAlerts()
  }, [commit, checkAlerts, resetAlertSamples])
  const labelAlert = useCallback((id: string, label: PriceAlert['label']) => {
    commit({ ...current.current, alerts: current.current.alerts.map(alert => alert.id === id && !alert.zone ? { ...alert, label } : alert) })
  }, [commit])
  const moveAlert = useCallback((id: string, price: number) => updateAlert(id, 'move', price), [updateAlert])
  const deleteAlert = useCallback((id: string) => updateAlert(id, 'delete'), [updateAlert])
  const selectAlert = useCallback((id: string) => {
    const alert = current.current.alerts.find(item => item.id === id)
    if (alert) setSelectedId(id)
  }, [])
  const renameAlert = useCallback((id: string, name: string) => {
    commit({ ...current.current, alerts: current.current.alerts.map(alert => alert.id === id ? { ...alert, name: name.trim().slice(0, 120) } : alert) })
  }, [commit])
  const selectedAlertId = useMemo(() => brokerAlerts.some(alert => alert.id === selectedId) ? selectedId : null, [brokerAlerts, selectedId])
  return { alerts: store.alerts, brokerAlerts, addAlert, addMaAlert, addZoneAlert, updateAlert, playSound: store.playSound, duration: store.duration, soundId: store.soundId,
    volume: store.volume, ...audio, storageError, live, monitoring, renameAlert, moveAlert, moveTrendAlert, labelAlert, deleteAlert, setDraggingAlertId: changeDraggingAlert,
    moveZoneAlert, selectedAlertId, selectAlert, pendingSounds: delivery.pendingSounds,
    missedSounds: delivery.missedSounds, dismissSoundWarnings: audio.stopSound }
}

export type PriceAlertsController = ReturnType<typeof usePriceAlertStore> & Partial<PriceAlertMonitorStatus>
