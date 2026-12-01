import type { IChartApi } from 'lightweight-charts'
import type { createVolumeProfileOverlay } from './volume-profile-overlay'

const count = new Intl.NumberFormat()
const signed = new Intl.NumberFormat(undefined, { signDisplay: 'exceptZero' })

export function createVolumeProfileTooltip(chart: IChartApi, rowAt: ReturnType<typeof createVolumeProfileOverlay>['rowAt']) {
  const host = chart.chartElement()
  const document = host.ownerDocument
  const tooltip = document.createElement('div')
  const range = document.createElement('strong')
  const ticks = document.createElement('span')
  const delta = document.createElement('strong')
  tooltip.className = 'volume-profile-tooltip'
  tooltip.setAttribute('role', 'tooltip')
  tooltip.hidden = true
  tooltip.append(range, ticks, delta)
  host.append(tooltip)
  let pointer: { x: number; y: number } | null = null
  let displayed: NonNullable<ReturnType<typeof rowAt>>['row'] | undefined

  function refresh() {
    if (!pointer) return
    const rect = host.getBoundingClientRect()
    const leftAxis = chart.options().leftPriceScale.visible ? chart.priceScale('left').width() : 0
    const { width, height } = chart.paneSize(0)
    const x = pointer.x - rect.left - leftAxis, y = pointer.y - rect.top
    const active = rowAt(x, y, width, height)
    if (!active) { tooltip.hidden = true; return }
    const { row, digits } = active
    if (displayed !== row) {
      displayed = row
      const unit = 10 ** digits
      const low = Math.round(row.low * unit + 0.5), high = Math.round(row.high * unit + 0.5) - 1
      const price = (level: number) => (level / unit).toFixed(digits)
      range.textContent = low === high ? price(low) : `${price(low)}–${price(high)}`
      ticks.textContent = `${count.format(row.up)} up · ${count.format(row.down)} down · ${count.format(row.count - row.up - row.down)} neutral`
      const value = row.up - row.down
      delta.textContent = `Tick delta ${signed.format(value)}`
      delta.dataset.sign = value > 0 ? 'positive' : value < 0 ? 'negative' : 'zero'
    }
    tooltip.style.maxWidth = `${Math.max(0, width - 8)}px`
    tooltip.hidden = false
    const dx = tooltip.offsetWidth, dy = tooltip.offsetHeight
    const left = x < width / 2 ? x + 12 : x - dx - 12
    const top = y + dy + 12 <= height - 4 ? y + 12 : y - dy - 12
    tooltip.style.left = `${leftAxis + Math.max(4, Math.min(left, width - dx - 4))}px`
    tooltip.style.top = `${Math.max(4, Math.min(top, height - dy - 4))}px`
  }

  function hide() { pointer = null; tooltip.hidden = true }
  function move(event: PointerEvent) {
    if (event.buttons !== 0 || event.pointerType === 'touch') { hide(); return }
    pointer = { x: event.clientX, y: event.clientY }
    refresh()
  }
  host.addEventListener('pointermove', move)
  const hideEvents = ['pointerleave', 'pointerdown', 'wheel', 'pointercancel']
  for (const type of hideEvents) host.addEventListener(type, hide)
  return {
    refresh,
    destroy() {
      host.removeEventListener('pointermove', move)
      for (const type of hideEvents) host.removeEventListener(type, hide)
      tooltip.remove()
    },
  }
}
