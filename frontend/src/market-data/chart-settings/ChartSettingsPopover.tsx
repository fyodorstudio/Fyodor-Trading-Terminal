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
import {
  chartAttribution,
  currentPriceLineColor,
  defaultChartAppearance,
  defaultSymbolLabelPosition,
  type ChartAppearance,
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

  return <div className="symbol-label-settings" role="group" aria-label="Symbol label">
    <h2>Symbol label</h2>
    <label className="symbol-label-suffix">
      <strong>Custom suffix</strong>
      <small>{target ? `Pane ${target.pane} · ${target.symbol}` : 'Select a chart to edit its suffix.'}</small>
      <input type="text" aria-label="Symbol label suffix" maxLength={symbolLabelSuffixLimit}
        placeholder="OIL IMPORTER" disabled={!target} value={draft} onChange={event => {
          setDraft(event.target.value)
          onSuffixChange(event.target.value)
        }} />
    </label>
    <p>Position is shared across charts.</p>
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
          <label className="color-setting">
            <span><strong>Current price line</strong><small>{theme === 'dark' ? 'White in dark mode' : 'Bid or candle-close color'}</small></span>
            <input type="color" disabled={theme === 'dark'} value={currentPriceLineColor(appearance, theme)}
              onChange={(event) => onChange({ ...appearance, priceLineColor: event.target.value })} />
          </label>
          <label className="select-setting price-line-setting">
            <span><strong>Price line mode</strong></span>
            <select value={appearance.priceLineMode}
              onChange={event => onChange({ ...appearance, priceLineMode: event.target.value === 'spread' ? 'spread' : 'close' })}>
              <option value="close">Newest plotted candle’s close</option>
              <option value="spread">Bid and Ask Spread</option>
            </select>
          </label>
          <SymbolLabelSettings key={symbolLabelTarget?.key} position={symbolLabelPosition} labelRef={symbolLabelRef} target={symbolLabelTarget}
            onPositionChange={onSymbolLabelPositionChange} onSuffixChange={onSymbolLabelSuffixChange} />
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
            <span><strong>VP preload timeout</strong><small>Seconds per MT5 call. Blank uses the bridge default.</small></span>
            <input type="number" min="1" max="600" step="1" placeholder="Bridge default" value={appearance.vpPreloadTimeout ?? ''}
              onChange={event => {
                if (event.target.validity.valid) onChange({ ...appearance, vpPreloadTimeout: event.target.value === '' ? undefined : event.target.valueAsNumber })
              }} />
          </label>
          <label className="range-setting">
            <span><strong>Default candle spacing</strong><small>{appearance.barSpacing}px</small></span>
            <input type="range" min="3" max="16" step="1" value={appearance.barSpacing} onChange={(event) => onChange({ ...appearance, barSpacing: Number(event.target.value) })} />
          </label>
          <label className="select-setting">
            <span><strong>Scrollbar style</strong><small>Terminal scrollbars</small></span>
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
        </div>

        <div className="chart-settings-section theme-section">
          <h2>Appearance</h2>
          <div className="theme-setting">
            <span>Color theme</span>
            <ColorThemeButton onThemeChanged={onThemeChanged} />
          </div>
          {chartAttribution && <>
            <label className="toggle-setting">
              <span><strong>Show TradingView logo</strong></span>
              <input type="checkbox" checked={appearance.showTradingViewLogo}
                onChange={event => onChange({ ...appearance, showTradingViewLogo: event.target.checked })} />
            </label>
            <details className="chart-attribution-readme">
              <summary>README · Chart attribution</summary>
              <p>{chartAttribution.name}<br />{chartAttribution.copyright}{' '}
                <a href={chartAttribution.url} target="_blank" rel="noopener noreferrer">TradingView</a>
              </p>
            </details>
          </>}
        </div>

        <div className="chart-settings-section time-display-section">
          <h2>Display timezone</h2>
          <p>Charts, Trade Entry, calendar releases, and Activity use this display clock. Default: Jakarta (UTC+07:00).</p>
          {!chartClockAvailable && <p role="status">Chart times are unavailable until this broker has a verified clock profile.</p>}
          <div className="time-setting-row">
            <label>
              <span>Display clock</span>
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
              <label>
                <span>UTC offset</span>
                <select value={timeDisplay.utcOffsetMinutes} onChange={(event) => onTimeDisplayChange({ ...timeDisplay, utcOffsetMinutes: Number(event.target.value) })}>
                  {offsetOptions.map((offset) => <option key={offset} value={offset}>{formatUtcOffset(offset)}</option>)}
                </select>
              </label>
            )}
            <output aria-label="Active display timezone">{timeDisplayLabel(timeDisplay)}</output>
          </div>
          <label className="toggle-setting"><span>Use AM/PM</span><input type="checkbox" checked={timeDisplay.hour12 === true}
            onChange={event => onTimeDisplayChange({ ...timeDisplay, hour12: event.target.checked })} /></label>
        </div>
        {bottomDock && <BottomDockSettings {...bottomDock} />}
      </div>

      <footer>
        <button type="button" onClick={() => {
          onChange(defaultChartAppearance)
          onSymbolLabelPositionChange(defaultSymbolLabelPosition)
          onTimeDisplayChange(defaultTimeDisplayPreference)
        }}>Reset chart settings</button>
      </footer>
    </section>
  )
}
