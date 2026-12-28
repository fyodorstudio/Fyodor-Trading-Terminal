import type { EconomicCalendarEvent } from '../contracts/calendar-event'

// Storage revisions include unrelated feeds. Keep identical calendar rows stable
// so health/price updates do not invalidate calibrated history and chart models.
export function sameCalendarRows(a: readonly EconomicCalendarEvent[], b: readonly EconomicCalendarEvent[]) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    const keys = Object.keys(a[i]) as (keyof EconomicCalendarEvent)[]
    if (keys.length !== Object.keys(b[i]).length || keys.some(key => !Object.hasOwn(b[i], key) ||
      (key === 'calendar_sources' || key === 'forecast_comparison'
        ? JSON.stringify(a[i][key]) !== JSON.stringify(b[i][key]) : a[i][key] !== b[i][key]))) return false
  }
  return true
}
