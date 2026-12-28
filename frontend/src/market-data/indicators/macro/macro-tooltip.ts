import { macroCatalog } from './macro-catalog'
import { macroActualDelta, macroValue, type MacroPendingDetails, type MacroReading } from './macro-data'
import type { CalendarForecastComparison } from '../../../economic-calendar/contracts/calendar-event'

function formatDelta(key: string, reading: MacroReading, delta: number | null) {
  if (delta === null) return '—'
  const absolute = macroValue(key, Math.abs(delta), reading)
  const value = absolute.endsWith('%') ? absolute.replace(/%$/, ' pp') : absolute
  return `${delta < 0 ? '−' : delta > 0 ? '+' : ''}${value}`
}

const euroInflation = new Set(['999030011', '999030012', '999030013'])

function forecastRow(label: string, value: string, surprise?: string, url?: string) {
  const row = document.createElement('small'), name = document.createElement('span')
  const reading = document.createElement('span')
  row.className = 'macro-tooltip-forecast-row'
  name.textContent = label
  reading.textContent = value
  row.append(name, ' ', reading)
  if (surprise !== undefined) {
    const difference = document.createElement('span')
    difference.textContent = `${surprise} surprise`
    row.append(' ', difference)
  }
  if (url) row.title = url
  return row
}

function forecasts(value: number | null | undefined, source: MacroReading['forecastSource'], comparison?: CalendarForecastComparison) {
  const rows: CalendarForecastComparison[] = []
  if (value != null && Number.isFinite(value)) rows.push({ name: 'MT5', ...source, value })
  if (comparison && Number.isFinite(comparison.value)) rows.push(comparison)
  return rows
}

export function createMacroTooltip(container: HTMLElement) {
  const element = document.createElement('div'); element.className = 'macro-release-tooltip'; element.hidden = true
  element.setAttribute('role', 'tooltip'); element.setAttribute('aria-label', 'MFDI release details')
  const connector = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); connector.classList.add('macro-tooltip-connector')
  connector.setAttribute('aria-hidden', 'true'); connector.style.display = 'none'
  const path = document.createElementNS(connector.namespaceURI, 'path'); connector.append(path); container.append(connector, element)
  return {
    element,
    hide() { element.hidden = true; connector.style.display = 'none' },
    show(key: string, reading: MacroReading, forecast: number | null | undefined, format: (time: number) => string, showDelta = false, upcoming?: MacroPendingDetails) {
      element.replaceChildren()
      const definition = macroCatalog[key], title = document.createElement('strong')
      const stage = reading.stage ?? (euroInflation.has(definition.eventId)
        ? ({ 1: 'Flash', 3: 'Final' } as Record<number, string>)[reading.revision ?? 0]
        : undefined)
      title.textContent = stage ? `${definition.controlLabel} · ${stage}` : definition.controlLabel
      const table = document.createElement('table'), head = document.createElement('tr'), values = document.createElement('tr')
      for (const [field, value] of [['Actual', reading.value], ['Forecast', forecast], ['Previous', reading.previous]] as const) {
        const th = document.createElement('th'); th.scope = 'col'; th.textContent = field
        const td = document.createElement('td'); td.dataset.macroTooltipField = field.toLowerCase()
        td.textContent = typeof value === 'number' && Number.isFinite(value) ? macroValue(key, value, reading) : '—'
        if (field === 'Previous' && reading.previousFromHistory) th.textContent = 'Previous actual'
        if (!showDelta && field === 'Actual' && (reading.impact === 'positive' || reading.impact === 'negative')) td.style.color = `var(--${reading.impact})`
        head.append(th); values.append(td)
      }
      if (showDelta) {
        const deltaHeader = document.createElement('th'), deltaValue = document.createElement('td')
        deltaHeader.scope = 'col'; deltaHeader.textContent = 'A-P Delta'
        deltaValue.dataset.macroTooltipField = 'delta'; deltaValue.textContent = formatDelta(key, reading, macroActualDelta(reading))
        head.append(deltaHeader); values.append(deltaValue)
      }
      const thead = document.createElement('thead'), tbody = document.createElement('tbody'); thead.append(head); tbody.append(values); table.append(thead, tbody)
      const time = document.createElement('time'); time.dateTime = new Date(reading.releasedAt).toISOString(); time.textContent = format(reading.releasedAt)
      element.append(title, table, time); element.hidden = false
      if (reading.actualSource || reading.actualEvidence) {
        const source = document.createElement('small')
        source.textContent = reading.actualEvidence ? `Actual · ${reading.actualEvidence.name}` : 'Actual from official release'
        source.title = reading.actualEvidence?.url ?? reading.actualSource ?? ''
        element.append(source)
      }
      const published = document.createElement('div')
      published.className = 'macro-tooltip-forecast'
      const publishedForecasts = forecasts(forecast, reading.forecastSource, reading.forecastComparison)
      for (const item of publishedForecasts) {
        published.append(forecastRow(`Forecast · ${item.name}`, macroValue(key, item.value, reading),
          formatDelta(key, reading, reading.value - item.value), item.url))
      }
      if (!publishedForecasts.length) published.append(forecastRow('Forecast', '—'))
      element.append(published)
      if (upcoming) {
        const details = document.createElement('div'), nextTime = document.createElement('time')
        details.className = 'macro-tooltip-forecast'
        details.dataset.macroTooltipField = 'upcoming'
        const upcomingForecasts = forecasts(upcoming.forecast, upcoming.forecastSource, upcoming.forecastComparison)
        for (const [index, item] of upcomingForecasts.entries()) {
          const label = index === 0 ? 'Upcoming forecast' : 'Forecast'
          details.append(forecastRow(`${label} · ${item.name}`, macroValue(key, item.value, upcoming.format ?? reading), undefined, item.url))
        }
        if (!upcomingForecasts.length) details.append(forecastRow('Upcoming forecast', '—'))
        nextTime.dateTime = new Date(upcoming.releasedAt).toISOString()
        nextTime.textContent = format(upcoming.releasedAt)
        details.append(nextTime)
        element.append(details)
      }
    },
    showScheduled(items: MacroPendingDetails[], format: (time: number) => string) {
      element.replaceChildren()
      for (const item of items) {
        const title = document.createElement('strong'), forecast = document.createElement('p'), time = document.createElement('time')
        title.textContent = macroCatalog[item.key].controlLabel
        forecast.textContent = `${item.missing ? 'Actual unavailable · ' : ''}Forecast: ${item.forecast === undefined ? '—' : macroValue(item.key, item.forecast, item.format)}`
          + (item.forecast === undefined ? '' : ` · ${item.forecastSource?.name ?? 'MT5'}`)
        forecast.title = item.forecastSource?.url ?? ''
        time.dateTime = new Date(item.releasedAt).toISOString()
        time.textContent = (item.missing?.lastKnown ? 'Last known schedule · ' : '')
          + (item.missing?.dateOnly ? `${time.dateTime.slice(0, 10)} · Date only` : format(item.releasedAt))
        element.append(title, forecast, time)
      }
      element.hidden = false
    },
    position(x: number, y: number, offset: number, width: number, height: number) {
      element.style.maxWidth = `${Math.max(100, Math.min(440, width - 16))}px`
      const cardWidth = element.offsetWidth, cardHeight = element.offsetHeight
      const left = Math.max(6, Math.min(x + 14, width - cardWidth - 6))
      const top = Math.max(6, Math.min(offset + y - cardHeight - 18, height - cardHeight - 6))
      element.style.left = `${left}px`; element.style.top = `${top}px`
      connector.setAttribute('width', String(width)); connector.setAttribute('height', String(height)); connector.style.display = ''
      const endX = Math.max(left, Math.min(x, left + cardWidth)), endY = Math.max(top, Math.min(offset + y, top + cardHeight))
      path.setAttribute('d', `M${x} ${offset + y} L${endX} ${endY}`)
    },
    destroy() { element.remove(); connector.remove() },
  }
}
