import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ProfileRow } from './volume-profile'
import { profileLevelContext, type ProfileNode } from './volume-profile-alerts'

type Visit = { node: ProfileNode; at: number }
type PocChange = { from: string; to: string; at: number }
type Position = {
  band: string | null; lastBand: string | null; inside?: ProfileNode; at: number
  poc: string; price?: number; replayFocusRevision?: number | null
}
export type ProfileZoneSound = {
  band: boolean; poc: boolean
  onToggle: (trigger: 'band' | 'poc', enabled: boolean) => void
  onChange: (valid: () => boolean) => void
}

export function VolumeProfileZoneReadout({ rows, confirmed, price, pocPrice, precision, replayEnd, replayFocusRevision, sound }: {
  rows: readonly ProfileRow[] | undefined; confirmed: boolean; price: number | undefined; pocPrice: string | undefined; precision: number
  replayEnd?: number | null; replayFocusRevision?: number | null; sound: ProfileZoneSound
}) {
  const levels = useMemo(() => rows && profileLevelContext(rows, price, precision), [rows, price, precision])
  const { inside, insidePrice, nearest } = levels ?? {}
  const bandKey = inside ? `${inside}:${insidePrice}` : null
  const nearNode = inside ?? nearest?.node
  const distance = inside ? `${(0).toFixed(precision + 1)} away` : nearest?.distance
  const live = replayEnd == null
  const latest = useRef<Position | null>(null)
  const [visit, setVisit] = useState<Visit | null>(null)
  const [pocChange, setPocChange] = useState<PocChange | null>(null)
  const [now, setNow] = useState(Date.now)
  const audible = useRef<{ band: string | null; poc: string | null } | null>(null)
  const { band, poc, onChange } = sound
  useLayoutEffect(() => {
    audible.current = confirmed ? { band: band ? bandKey : null, poc: poc ? pocPrice ?? null : null } : null
    return () => { audible.current = null }
  }, [band, poc, bandKey, pocPrice, confirmed])

  useEffect(() => {
    if (!confirmed || pocPrice === undefined) return
    const at = replayEnd == null ? Date.now() : replayEnd * 1000
    const previous = latest.current
    const reset = !previous || (!live && (at < previous.at || (replayFocusRevision != null && replayFocusRevision !== previous.replayFocusRevision)))
    const lastBand = reset ? null : previous.lastBand
    latest.current = { band: bandKey, lastBand: bandKey ?? lastBand, inside, at, poc: pocPrice, price, replayFocusRevision }
    if (reset) {
      setVisit(null)
      setPocChange(null)
      return
    }
    const departed = bandKey !== previous.band
    if (departed && previous.inside) setVisit({ node: previous.inside, at: previous.at })
    const pocChanged = previous.poc !== pocPrice
    if (pocChanged) setPocChange({ from: previous.poc, to: pocPrice, at })
    if (live && ((departed && previous.inside) || pocChanged)) setNow(at)
    if (!live && at <= previous.at) return
    // Keep the last occupied band through excursions between bands.
    const bandSound = bandKey !== null && bandKey !== lastBand && previous.price !== undefined && price !== previous.price && audible.current?.band === bandKey
    const pocSound = pocChanged && audible.current?.poc === pocPrice
    if (bandSound || pocSound) onChange(() => (bandSound && audible.current?.band === bandKey) || (pocSound && audible.current?.poc === pocPrice))
  }, [confirmed, bandKey, price, pocPrice, inside, live, replayEnd, replayFocusRevision, onChange])

  const ageClockActive = live && (visit !== null || pocChange !== null)
  useEffect(() => {
    if (!ageClockActive) return
    const timer = window.setInterval(() => setNow(Date.now()), 15000)
    return () => window.clearInterval(timer)
  }, [ageClockActive])

  const elapsed = (at: number) => Math.max(0, Math.floor(((live ? now : replayEnd * 1000) - at) / 60_000))
  const displayedChange = pocChange?.to === pocPrice ? pocChange : null
  const pocAge = displayedChange && elapsed(displayedChange.at)
  return <>
    <span className="volume-profile-value">POC {displayedChange && <><b>({displayedChange.from})</b>{' -> '}</>}
      <b>({pocPrice ?? '—'})</b>{pocAge !== null && ` ${pocAge} minute${pocAge === 1 ? '' : 's'} ago`}</span>
    <span aria-hidden="true">|</span>
    <span className="volume-profile-value" title={inside ? `${inside} at ${insidePrice}` : nearest?.range}>
      Near {nearNode ? <><b>{nearNode}</b> {distance}</> : '—'}
    </span>
    <span aria-hidden="true">|</span>
    <span className="volume-profile-value">Was at {visit ? <><b>{visit.node}</b> {elapsed(visit.at)} min ago</> : '—'}</span>
    <span aria-hidden="true">|</span>
    <div className="volume-profile-zone-sound" role="group" aria-label="Volume Profile sounds">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M11 5 6 9H3v6h3l5 4V5Zm4 4a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12" />
      </svg>
      <label title="Play sound when price enters a different band"><input type="checkbox" aria-label="Sound on Volume Profile band entry"
        checked={band} onChange={event => sound.onToggle('band', event.target.checked)} />Band</label>
      <label title="Play sound when the displayed POC price changes"><input type="checkbox" aria-label="Sound on Volume Profile POC change"
        checked={poc} onChange={event => sound.onToggle('poc', event.target.checked)} />POC</label>
    </div>
    <span aria-hidden="true">|</span>
  </>
}
