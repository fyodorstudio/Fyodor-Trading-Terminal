import { useContext, useEffect, useState } from 'react'
import { brokerClockProfile, utcToChartClock } from '../../appearance/time-display/chart-clock'
import { UtcClockCorrectionContext } from '../../appearance/time-display/utc-clock-correction'
import { bridgeRequest } from '../../system-connectivity/bridge-status/bridge-client'
import { useBridgeConnection } from '../../system-connectivity/bridge-status/bridge-status-context'
import './daily-range.css'

const daySeconds = 86_400
const weekSeconds = 7 * daySeconds
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']
const dateFormat = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const centsFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })
function formatAmount(amount: number, currency: string) {
  if (currency === 'CNT' || !/^[A-Z]{3}$/.test(currency)) return `${centsFormat.format(amount)} ${currency}`
  return new Intl.NumberFormat('en', { style: 'currency', currency }).format(amount)
}

type RangeDay = { day: number; direction: 'up' | 'down' | 'flat'; amount: number | null }
type RangeWeek = {
  currency: string; sizing_symbol: string; volume_min: number; volume_max: number; volume_step: number; volume_valid: boolean; days: RangeDay[]
}

export function DailyRangePanel({ symbol, synthetic, onClose }: { symbol: string; synthetic: boolean; onClose: () => void }) {
  const { connected, brokerId, brokerOffsetSeconds, terminalId, generation, accountCurrency, terminals } = useBridgeConnection()
  const clock = useContext(UtcClockCorrectionContext)
  const [now, setNow] = useState(() => Date.now())
  const [selectedWeek, setSelectedWeek] = useState<number | null>(null)
  const [selectedCurrency, setSelectedCurrency] = useState<string | null>(null)
  const [lotInput, setLotInput] = useState('1.00')
  const [result, setResult] = useState<{ scope: string; week?: RangeWeek; error?: string }>()

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5_000)
    return () => window.clearInterval(timer)
  }, [])

  const brokerNow = utcToChartClock(now + (clock?.read() ?? 0), {
    brokerId: brokerClockProfile(brokerId) ? brokerId : null, brokerOffsetSeconds,
  }) ?? now
  const today = Math.floor(brokerNow / 1000 / daySeconds) * daySeconds
  const currentWeek = today - ((new Date(today * 1000).getUTCDay() + 6) % 7) * daySeconds
  const weekStart = Math.min(selectedWeek ?? currentWeek, currentWeek)
  const liveWeek = weekStart === currentWeek
  const currency = selectedCurrency ?? accountCurrency ?? 'USD'
  const connectedSizingTerminal = (code: string) => terminals.find(terminal => terminal.connected && terminal.account_currency === code)
  const sizingTerminal = currency === accountCurrency || accountCurrency === null ? undefined : connectedSizingTerminal(currency)
  const sizingId = sizingTerminal?.id
  const sizingGeneration = sizingTerminal?.generation ?? generation
  const sizingAvailable = currency === accountCurrency || accountCurrency === null || !!sizingTerminal
  const lots = Number(lotInput)
  const lotsValid = Number.isFinite(lots) && lots > 0
  const query = new URLSearchParams({ symbol, week_start: String(weekStart), lots: String(lots), generation: String(generation),
    sizing_generation: String(sizingGeneration) })
  if (sizingId) query.set('sizing_terminal', sizingId)
  const url = `/daily-range?${query}`
  const scope = `${terminalId}:${url}`
  const enabled = connected && !!symbol && !synthetic && sizingAvailable && lotsValid
  const snapshot = enabled && result?.scope === scope ? result : undefined
  const data = snapshot?.week

  useEffect(() => {
    if (!enabled) return
    const controller = new AbortController()
    let timer: number | undefined
    async function load() {
      try {
        const week = await bridgeRequest<RangeWeek>(url, controller.signal, 'GET', { terminalId })
        if (!controller.signal.aborted) setResult({ scope, week })
      } catch (error) {
        if (!controller.signal.aborted) {
          setResult({ scope, error: error instanceof Error ? error.message : 'Daily Range is unavailable.' })
        }
      }
      if (liveWeek && !controller.signal.aborted) timer = window.setTimeout(load, 10_000)
    }
    void load()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [enabled, liveWeek, scope, terminalId, url])

  let status: string | undefined
  if (!symbol) status = 'Select a chart symbol.'
  else if (synthetic) status = 'Daily Range requires an MT5 trading symbol.'
  else if (!connected) status = 'Connect MT5 to load daily ranges.'
  else if (!sizingAvailable) status = `Connect a ${currency} sizing account.`
  else if (!lotsValid) status = 'Enter a positive lot size.'
  else if (!data) status = snapshot?.error ?? 'Loading daily ranges…'
  else if (!data.volume_valid) status = `Enter ${data.volume_min}–${data.volume_max} lots in ${data.volume_step} increments.`
  else if (data.days.length === 0) status = 'No D1 candles for this week.'
  else if (data.days.some(row => row.amount === null)) status = 'MT5 could not estimate every candle.'

  const sizingCurrencies = new Set(['USD', 'CNT', currency])
  if (accountCurrency) sizingCurrencies.add(accountCurrency)

  return <aside id="daily-range-panel" className="daily-range-panel" aria-labelledby="daily-range-title"
    onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose() } }}>
    <header>
      <h2 id="daily-range-title">Daily Range</h2>
      <button type="button" aria-label="Close Daily Range" autoFocus onClick={onClose}>×</button>
    </header>
    <div className="daily-range-body">
      <div className="daily-range-controls">
        <strong>{symbol}</strong>
        <label>Sizing account <select value={currency} onChange={event => setSelectedCurrency(event.target.value)}>
          {[...sizingCurrencies].map(code => <option key={code} value={code}
            disabled={code !== (accountCurrency ?? 'USD') && !connectedSizingTerminal(code)}>{code === 'USD' ? '$' : code}</option>)}
        </select></label>
        <label>Lots <input type="number" value={lotInput} min={data?.volume_min} max={data?.volume_max}
          step={data?.volume_step ?? 'any'} onChange={event => setLotInput(event.target.value)} /></label>
      </div>
      <div className="daily-range-week">
        <button type="button" aria-label="Previous week" disabled={weekStart <= 4 * daySeconds}
          onClick={() => setSelectedWeek(weekStart - weekSeconds)}>‹</button>
        <span>{dateFormat.formatRange(weekStart * 1000, (weekStart + 4 * daySeconds) * 1000)}</span>
        <button type="button" aria-label="Next week" disabled={liveWeek}
          onClick={() => setSelectedWeek(weekStart + weekSeconds >= currentWeek ? null : weekStart + weekSeconds)}>›</button>
      </div>
      <table aria-label="Daily candle ranges">
        <thead><tr>{weekdays.map(day => <th key={day} scope="col">{day}</th>)}</tr></thead>
        <tbody><tr>{weekdays.map((day, index) => {
          const date = weekStart + index * daySeconds
          const range = data?.days.find(row => row.day === date)
          const state = range && (date === today ? 'live' : range.direction)
          const label = state === 'live' ? 'In progress' : state === 'up' ? 'Closed up' :
            state === 'down' ? 'Closed down' : state === 'flat' ? 'Closed flat' : 'No candle'
          const amount = range?.amount == null ? '—' : formatAmount(range.amount, data?.currency ?? currency)
          return <td key={day} data-state={state} title={label} aria-label={`${label}, ${amount}`}>{amount}</td>
        })}</tr></tbody>
      </table>
      {status && <p role="status">{status}</p>}
      {data && data.sizing_symbol !== symbol && <p>Lots use {data.sizing_symbol} on the sizing account.</p>}
      <p>High–low estimates before trading costs, using current conversion rates.</p>
    </div>
  </aside>
}
