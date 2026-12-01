import { useEffect } from 'react'

import { ColorThemeButton } from '../../appearance/color-theme/ColorThemeButton'
import type { ColorTheme } from '../../appearance/color-theme/color-theme-preference'
import {
  defaultTimeDisplayPreference,
  formatUtcOffset,
  timeDisplayLabel,
  type TimeDisplayPreference,
  type TimeDisplayMode,
} from '../../appearance/time-display/time-display-preference'
import {
  defaultChartAppearance,
  defaultSymbolLabelPosition,
  symbolLabelOffsetLimit,
  type ChartAppearance,
  type ScrollbarStyle,
  type SymbolLabelPosition,
} from './chart-appearance-preference'
import './chart-settings-popover.css'

type ChartSettingsPopoverProps = {
  appearance: ChartAppearance
  timeDisplay: TimeDisplayPreference
  onChange: (appearance: ChartAppearance) => void
  symbolLabelPosition: SymbolLabelPosition
  onSymbolLabelPositionChange: (position: SymbolLabelPosition) => void
  onTimeDisplayChange: (preference: TimeDisplayPreference) => void
  onThemeChanged: (theme: ColorTheme) => void
  onClose: () => void
}

const offsetOptions = Array.from({ length: 53 }, (_, index) => -720 + index * 30)

export function ChartSettingsPopover({
  appearance,
  timeDisplay,
  onChange,
  symbolLabelPosition,
  onSymbolLabelPositionChange,
  onTimeDisplayChange,
  onThemeChanged,
  onClose,
}: ChartSettingsPopoverProps) {
  const jakarta = timeDisplay.mode === 'fixed-offset' && timeDisplay.utcOffsetMinutes === 420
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
            <span><strong>Current price line</strong><small>Latest candle guide</small></span>
            <input type="color" value={appearance.priceLineColor} onChange={(event) => onChange({ ...appearance, priceLineColor: event.target.value })} />
          </label>
          <div className="symbol-label-settings" role="group" aria-label="Symbol label position">
            <h2>Symbol label position</h2>
            <label className="range-setting">
              <span><strong>From left</strong><small>{symbolLabelPosition.x}px</small></span>
              <input type="range" aria-label="Symbol label from left" min="0" max={symbolLabelOffsetLimit.x} step="1"
                value={symbolLabelPosition.x} onChange={event => onSymbolLabelPositionChange({ ...symbolLabelPosition, x: event.target.valueAsNumber })} />
            </label>
            <label className="range-setting">
              <span><strong>From top</strong><small>{symbolLabelPosition.y}px</small></span>
              <input type="range" aria-label="Symbol label from top" min="0" max={symbolLabelOffsetLimit.y} step="1"
                value={symbolLabelPosition.y} onChange={event => onSymbolLabelPositionChange({ ...symbolLabelPosition, y: event.target.valueAsNumber })} />
            </label>
          </div>
        </div>

        <div className="chart-settings-section">
          <h2>Scale and grid</h2>
          <label className="toggle-setting">
            <span><strong>Grid lines</strong><small>Horizontal and vertical guides</small></span>
            <input type="checkbox" checked={appearance.showGrid} onChange={(event) => onChange({ ...appearance, showGrid: event.target.checked })} />
          </label>
          <label className="toggle-setting">
            <span><strong>Session cursor</strong><small>Mark the hovered candle on the header timeline</small></span>
            <input type="checkbox" checked={appearance.showSessionCursor === true} onChange={event => onChange({ ...appearance, showSessionCursor: event.target.checked })} />
          </label>
          <label className="toggle-setting">
            <span><strong>Session breaks</strong><small>Show past and upcoming forex session opens and closes on intraday charts</small></span>
            <input type="checkbox" checked={appearance.showSessionBreaks === true} onChange={event => onChange({ ...appearance, showSessionBreaks: event.target.checked })} />
          </label>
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
        </div>

        <div className="chart-settings-section time-display-section">
          <h2>Display timezone</h2>
          <p>Chart labels, releases, Activity and alerts use your chosen timezone. Default: Jakarta (UTC+07:00).</p>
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
            <output>{timeDisplayLabel(timeDisplay)}</output>
          </div>
          <label className="toggle-setting"><span>Use AM/PM</span><input type="checkbox" checked={timeDisplay.hour12 === true}
            onChange={event => onTimeDisplayChange({ ...timeDisplay, hour12: event.target.checked })} /></label>
        </div>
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
