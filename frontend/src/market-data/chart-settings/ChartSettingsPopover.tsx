import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'

import { ColorThemeButton } from '../../appearance/color-theme/ColorThemeButton'
import type { ColorTheme } from '../../appearance/color-theme/color-theme-preference'
import {
  defaultTimeDisplayPreference,
  formatUtcOffset,
  isJakartaDisplay,
  timeDisplayLabel,
  type TimeDisplayPreference,
  type TimeDisplayMode,
} from '../../appearance/time-display/time-display-preference'
import { BottomDockSettings } from '../../workspace-docking/bottom-dock/BottomDockSettings'
import type { BottomDockLayout } from '../../workspace-docking/bottom-dock/bottom-dock-layout'
import { symbolLabelSuffixLimit } from '../candlestick-chart/chart-tabs'
import { forexSessionColors, forexSessionNames } from '../market-watch/forex-sessions'
import { isCandleCount, maximumCandleCount, minimumCandleCount } from './candle-history-preference'
import {
  chartAttribution,
  chartPriceLineColor,
  defaultChartAppearance,
  defaultSymbolLabelPosition,
  type ChartAppearance,
  type PriceLine,
  type ScrollbarStyle,
  type SymbolLabelPosition,
} from './chart-appearance-preference'
import './chart-settings-popover.css'

type SymbolLabelTarget = { key: string; pane: number; symbol: string; suffix?: string }

type ChartSettingsPopoverProps = {
  appearance: ChartAppearance
  theme: ColorTheme
  timeDisplay: TimeDisplayPreference
  chartClockAvailable?: boolean
  onChange: (appearance: ChartAppearance) => void
  symbolLabelPosition: SymbolLabelPosition
  symbolLabelRef: RefObject<HTMLDivElement | null>
  symbolLabelTarget?: SymbolLabelTarget
  onSymbolLabelPositionChange: (position: SymbolLabelPosition) => void
  onSymbolLabelSuffixChange: (suffix: string) => void
  onTimeDisplayChange: (preference: TimeDisplayPreference) => void
  bottomDock?: { layout: BottomDockLayout; onChange: (layout: BottomDockLayout) => void }
  onThemeChanged: (theme: ColorTheme) => void
  onClose: () => void
}

const offsetOptions = Array.from({ length: 53 }, (_, index) => -720 + index * 30)
const priceLineLabels = { close: 'Close line', bid: 'Bid line', ask: 'Ask line' } satisfies Record<PriceLine, string>

function CandleCountSetting({ label, detail, value, onChange }: {
  label: string; detail: string; value: number; onChange: (count: number) => void
}) {
  const [draft, setDraft] = useState<string>()
  return <label className="select-setting candle-count-setting">
    <span><strong>{label}</strong><small>{detail}</small></span>
    <input type="number" aria-label={label} min={minimumCandleCount} max={maximumCandleCount} step={1} value={draft ?? value}
      onChange={event => setDraft(event.currentTarget.value)}
      onBlur={event => {
        const count = event.currentTarget.valueAsNumber
        setDraft(undefined)
        if (isCandleCount(count) && count !== value) onChange(count)
      }}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
  </label>
}

function SymbolLabelSettings({ position, labelRef, target, onPositionChange, onSuffixChange }: {
  position: SymbolLabelPosition; labelRef: RefObject<HTMLDivElement | null>; target?: SymbolLabelTarget
  onPositionChange: (position: SymbolLabelPosition) => void; onSuffixChange: (suffix: string) => void
}) {
  const [limits, setLimits] = useState<SymbolLabelPosition>({ x: 0, y: 0 })
  const [draft, setDraft] = useState(target?.suffix ?? '')
  useLayoutEffect(() => {
    const pane = labelRef.current
    const label = pane?.querySelector<HTMLElement>('.chart-watermark-text')
    if (!pane || !label) return
    const measure = () => {
      const x = Math.max(0, pane.clientWidth - label.offsetWidth)
      const y = Math.max(0, pane.clientHeight - label.offsetHeight)
      setLimits(current => current.x === x && current.y === y ? current : { x, y })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(pane)
    observer.observe(label)
    return () => observer.disconnect()
  }, [labelRef])

  return <section className="chart-settings-section chart-settings-section--wide">
    <h2>Symbol label</h2>
    <label className="symbol-label-suffix">
      <span><strong>Custom suffix</strong><small>{target ? `Pane ${target.pane} · ${target.symbol}` : 'Select a chart to edit its suffix.'}</small></span>
      <input type="text" aria-label="Symbol label suffix" maxLength={symbolLabelSuffixLimit} disabled={!target} value={draft} onChange={event => {
        setDraft(event.target.value)
        onSuffixChange(event.target.value)
      }} />
    </label>
    <fieldset className="symbol-label-position">
      <legend>Label position <small>Shared across charts</small></legend>
      <div>
        {([['x', 'From left'], ['y', 'From top']] as const).map(([axis, label]) => {
          const value = Math.min(position[axis], limits[axis])
          return <label key={axis} className="range-setting">
            <span><strong>{label}</strong><small>{value}px</small></span>
            <input type="range" aria-label={`Symbol label ${label.toLowerCase()}`} min="0" max={limits[axis]} step="1"
              disabled={limits[axis] === 0} value={value}
              onChange={event => onPositionChange({ ...position, [axis]: event.target.valueAsNumber })} />
          </label>
        })}
      </div>
    </fieldset>
  </section>
}

export function ChartSettingsPopover({
  appearance,
  theme,
  timeDisplay,
  chartClockAvailable = true,
  onChange,
  symbolLabelPosition,
  symbolLabelRef,
  symbolLabelTarget,
  onSymbolLabelPositionChange,
  onSymbolLabelSuffixChange,
  onTimeDisplayChange,
  bottomDock,
  onThemeChanged,
  onClose,
}: ChartSettingsPopoverProps) {
  const jakarta = isJakartaDisplay(timeDisplay)
  const breakSessions = appearance.sessionBreakSessions ?? forexSessionNames
  const priceLines: PriceLine[] = appearance.priceLineMode === 'spread' ? ['bid', 'ask'] : ['close']
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  return (
    <section className="chart-settings-popover" role="dialog" aria-modal="false" aria-label="Chart settings">
      <header>
        <div>
          <strong>Chart settings</strong>
          <span>Changes apply immediately and remain on this device.</span>
        </div>
        <button type="button" onClick={onClose} aria-label="Close chart settings">×</button>
      </header>

      <div className="chart-settings-content">
        <div className="chart-settings-section">
          <h2>Candles</h2>
          <label className="color-setting">
            <span><strong>Up candle</strong><small>Body, border and wick</small></span>
            <input type="color" value={appearance.upCandleColor} onChange={(event) => onChange({ ...appearance, upCandleColor: event.target.value })} />
          </label>
          <label className="color-setting">
            <span><strong>Down candle</strong><small>Body, border and wick</small></span>
            <input type="color" value={appearance.downCandleColor} onChange={(event) => onChange({ ...appearance, downCandleColor: event.target.value })} />
          </label>
          <label className="select-setting price-line-setting">
            <span><strong>Price line mode</strong></span>
            <select value={appearance.priceLineMode}
              onChange={event => onChange({ ...appearance, priceLineMode: event.target.value === 'spread' ? 'spread' : 'close' })}>
              <option value="close">Newest plotted candle’s close</option>
              <option value="spread">Bid and Ask Spread</option>
            </select>
          </label>
          <div className="price-line-colors">
            {priceLines.map(line => <label key={line} className="color-setting">
              <strong>{priceLineLabels[line]}</strong>
              <input type="color" value={chartPriceLineColor(appearance, theme, line)} onChange={event => onChange({
                ...appearance, priceLineColors: { ...appearance.priceLineColors, [line]: event.target.value },
              })} />
            </label>)}
          </div>
          <CandleCountSetting label="Initial candles" detail="When an MT5 symbol or timeframe loads"
            value={appearance.candleHistory.initialCandles}
            onChange={initialCandles => onChange({ ...appearance, candleHistory: { ...appearance.candleHistory, initialCandles } })} />
          <CandleCountSetting label="Older candles per load" detail="When an MT5 chart needs more history"
            value={appearance.candleHistory.olderCandlesPerLoad}
            onChange={olderCandlesPerLoad => onChange({ ...appearance, candleHistory: { ...appearance.candleHistory, olderCandlesPerLoad } })} />
        </div>

        <div className="chart-settings-section">
          <h2>Scale and grid</h2>
          <label className="toggle-setting">
            <span><strong>Grid lines</strong><small>Horizontal and vertical guides</small></span>
            <input type="checkbox" checked={appearance.showGrid} onChange={(event) => onChange({ ...appearance, showGrid: event.target.checked })} />
          </label>
          <label className="toggle-setting">
            <span><strong>Session cursor</strong><small>Mark the chart cursor time on the header timeline</small></span>
            <input type="checkbox" checked={appearance.showSessionCursor === true} onChange={event => onChange({ ...appearance, showSessionCursor: event.target.checked })} />
          </label>
          <label className="toggle-setting">
            <span><strong>Session breaks</strong><small>Intraday only. Solid lines mark opens. Dashed lines mark closes.</small></span>
            <input type="checkbox" checked={appearance.showSessionBreaks === true} onChange={event => onChange({ ...appearance, showSessionBreaks: event.target.checked })} />
          </label>
          {appearance.showSessionBreaks && <div className="session-break-options" role="group" aria-label="Sessions to show">
            {forexSessionNames.map(session => <div key={session}>
              <label>{session}
                <input type="checkbox" checked={breakSessions.includes(session)} onChange={event => {
                  const checked = event.currentTarget.checked
                  onChange({ ...appearance, sessionBreakSessions: forexSessionNames.filter(name =>
                    name === session ? checked : breakSessions.includes(name)) })
                }} />
              </label>
              <input type="color" aria-label={`${session} session break color`} value={appearance.sessionBreakColors?.[session] ?? forexSessionColors[session]}
                onChange={event => onChange({ ...appearance, sessionBreakColors: {
                  ...appearance.sessionBreakColors, [session]: event.currentTarget.value,
                } })} />
            </div>)}
          </div>}
          <label className="range-setting">
            <span><strong>Default candle spacing</strong><small>{appearance.barSpacing}px</small></span>
            <input type="range" min="3" max="16" step="1" value={appearance.barSpacing} onChange={(event) => onChange({ ...appearance, barSpacing: Number(event.target.value) })} />
          </label>
        </div>

        <SymbolLabelSettings key={symbolLabelTarget?.key} position={symbolLabelPosition} labelRef={symbolLabelRef} target={symbolLabelTarget}
          onPositionChange={onSymbolLabelPositionChange} onSuffixChange={onSymbolLabelSuffixChange} />

        <section className="chart-settings-section chart-settings-section--wide theme-section">
          <h2>Appearance</h2>
          <div className="theme-setting">
            <strong>Color theme</strong>
            <ColorThemeButton onThemeChanged={onThemeChanged} />
          </div>
          <label className="select-setting">
            <strong>Scrollbar style</strong>
            <select
              value={appearance.scrollbarStyle}
              onChange={(event) => onChange({ ...appearance, scrollbarStyle: event.target.value as ScrollbarStyle })}
            >
              <option value="adaptive">Adaptive (Slate · Blue glow)</option>
              <option value="charcoal">Charcoal / Black</option>
              <option value="blue">Terminal Blue</option>
              <option value="red">Crimson Red</option>
            </select>
          </label>
          {chartAttribution && <>
            <label className="toggle-setting">
              <span><strong>Show TradingView logo</strong></span>
              <input type="checkbox" checked={appearance.showTradingViewLogo}
                onChange={event => onChange({ ...appearance, showTradingViewLogo: event.target.checked })} />
            </label>
            <details className="chart-attribution-readme">
              <summary>Chart attribution</summary>
              <p>{chartAttribution.name}<br />{chartAttribution.copyright}{' '}
                <a href={chartAttribution.url} target="_blank" rel="noopener noreferrer">TradingView</a>
              </p>
            </details>
          </>}
        </section>

        <section className="chart-settings-section chart-settings-section--wide time-display-section">
          <h2>Display clock</h2>
          <p>Used by charts, Trade Entry, calendar releases, and Activity.</p>
          {!chartClockAvailable && <p role="status">Chart times are unavailable until this broker has a verified clock profile.</p>}
          <label className="select-setting">
            <strong>Timezone</strong>
            <select
              value={jakarta ? 'jakarta' : timeDisplay.mode}
              onChange={(event) => onTimeDisplayChange(event.target.value === 'jakarta' ? defaultTimeDisplayPreference :
                { ...timeDisplay, mode: event.target.value as TimeDisplayMode, ...(event.target.value === 'fixed-offset' ? { utcOffsetMinutes: 0 } : {}) })}
            >
              <option value="jakarta">Jakarta (UTC+07:00)</option>
              <option value="local">Local workstation</option>
              <option value="utc">UTC</option>
              <option value="fixed-offset">Fixed UTC offset</option>
            </select>
          </label>
          {timeDisplay.mode === 'fixed-offset' && !jakarta && (
            <label className="select-setting">
              <strong>UTC offset</strong>
              <select value={timeDisplay.utcOffsetMinutes} onChange={(event) => onTimeDisplayChange({ ...timeDisplay, utcOffsetMinutes: Number(event.target.value) })}>
                {offsetOptions.map((offset) => <option key={offset} value={offset}>{formatUtcOffset(offset)}</option>)}
              </select>
            </label>
          )}
          {timeDisplay.mode === 'local' && <output aria-label="Active display timezone">{timeDisplayLabel(timeDisplay)}</output>}
          <label className="toggle-setting"><strong>Use AM/PM</strong><input type="checkbox" checked={timeDisplay.hour12 === true}
            onChange={event => onTimeDisplayChange({ ...timeDisplay, hour12: event.target.checked })} /></label>
        </section>
        {bottomDock && <BottomDockSettings {...bottomDock} />}
      </div>

      <footer>
        <button type="button" onClick={() => {
          onChange({ ...defaultChartAppearance, vpPreloadTimeout: appearance.vpPreloadTimeout })
          onSymbolLabelPositionChange(defaultSymbolLabelPosition)
          onTimeDisplayChange(defaultTimeDisplayPreference)
        }}>Reset chart settings</button>
      </footer>
    </section>
  )
}
