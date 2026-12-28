export type CalendarEvidenceSource = { name: string; url: string; as_of?: string }
export type CalendarForecastComparison = { name: string; value: number; url?: string; as_of?: string }

export type EconomicCalendarEvent = {
  value_id: string
  event_id: string
  server_time_seconds: number
  release_at: number | null
  period_seconds: number
  revision: number
  currency: string
  country_code: string
  country_name: string
  name: string
  event_code: string
  importance: 'none' | 'low' | 'medium' | 'high'
  unit: number
  multiplier: number
  digits: number
  time_mode: number
  timing_basis?: string
  impact: 'none' | 'positive' | 'negative'
  actual: number | null
  actual_override_source?: string
  calendar_sources?: Partial<Record<'schedule' | 'actual' | 'forecast' | 'previous', CalendarEvidenceSource>>
  release_stage?: 'Flash' | 'Preliminary' | 'Final'
  availability?: 'observed' | 'not-returned-by-latest-query'
  forecast: number | null
  forecast_comparison?: CalendarForecastComparison
  previous: number | null
  revised_previous: number | null
  // Optional exact MT5 values; live feeds can omit these, storage preserves them.
  actual_raw_scaled_1e6?: string | null
  previous_raw_scaled_1e6?: string | null
  forecast_raw_scaled_1e6?: string | null
  revised_previous_raw_scaled_1e6?: string | null
  previous_period_seconds?: number
  available_at?: number
  // R1-only captured observation snapshots; scalar JSON keeps polling identities stable.
}
