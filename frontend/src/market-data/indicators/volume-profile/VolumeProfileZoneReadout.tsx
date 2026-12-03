import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ProfileRow } from './volume-profile'
import { profileLevelContext, type ProfileNode } from './volume-profile-alerts'

type Visit = { node: ProfileNode; at: number }
type Position = { key: string; inside?: ProfileNode; at: number; replayFocusRevision?: number | null }
export type ProfileZoneSound = {
  enabled: boolean
  onToggle: (enabled: boolean) => void
  onChange: (valid: () => boolean) => void
}

export function VolumeProfileZoneReadout({ rows, confirmed, price, precision, replayEnd, replayFocusRevision, sound }: {
  rows: readonly ProfileRow[] | undefined; confirmed: boolean; price: number | undefined; precision: number
  replayEnd?: number | null; replayFocusRevision?: number | null; sound: ProfileZoneSound
}) {
  const levels = useMemo(() => rows && profileLevelContext(rows, price, precision), [rows, price, precision])
  const { inside, insidePrice, nearest } = levels ?? {}
  const near = inside ? undefined : nearest
  const positionKey = inside ? `inside:${inside}:${insidePrice}` : near ? `near:${near.node}:${near.price}` : null
  const live = replayEnd == null
  const latest = useRef<Position | null>(null)
  const [visit, setVisit] = useState<Visit | null>(null)
  const [now, setNow] = useState(Date.now)
  const audiblePosition = useRef<string | null>(null)
  const { enabled, onChange } = sound
  useLayoutEffect(() => {
    audiblePosition.current = enabled && confirmed ? positionKey : null
    return () => { audiblePosition.current = null }
  }, [enabled, confirmed, positionKey])

  useEffect(() => {
    if (!confirmed || positionKey === null) return
    const at = replayEnd == null ? Date.now() : replayEnd * 1000
    const previous = latest.current
    latest.current = { key: positionKey, inside, at, replayFocusRevision }
    if (!previous) return
    if (!live && (at < previous.at || (replayFocusRevision != null && replayFocusRevision !== previous.replayFocusRevision))) {
      setVisit(null)
      return
    }
    if (positionKey === previous.key) return
    if (previous.inside) setVisit({ node: previous.inside, at: previous.at })
    if ((live || at > previous.at) && audiblePosition.current === positionKey) onChange(() => audiblePosition.current === positionKey)
  }, [confirmed, positionKey, price, inside, live, replayEnd, replayFocusRevision, onChange])

  useEffect(() => {
    if (!live || !visit) return
    const update = () => setNow(Date.now())
    update()
    const timer = window.setInterval(update, 15000)
    return () => window.clearInterval(timer)
  }, [live, visit])

  const elapsed = visit && Math.max(0, Math.floor(((replayEnd == null ? now : replayEnd * 1000) - visit.at) / 60_000))
  return <>
    <span className="volume-profile-value" title={inside ? `Inside ${inside} at ${insidePrice}` : near?.range}>
      {inside ? <>Inside <b>{inside}</b></> : near ? <>Near <b>{near.node}</b> {near.distance}</> : 'Zone —'}
    </span>
    <span aria-hidden="true">|</span>
    <span className="volume-profile-value">Was at {visit ? <><b>{visit.node}</b> {elapsed} min ago</> : '—'}</span>
    <span aria-hidden="true">|</span>
    <label className="volume-profile-zone-sound" title="Toggle sound when the Volume Profile zone changes">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M11 5 6 9H3v6h3l5 4V5Zm4 4a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12" />
      </svg>
      <input type="checkbox" aria-label="Sound on Volume Profile zone change" checked={enabled} onChange={event => sound.onToggle(event.target.checked)} />
    </label>
    <span aria-hidden="true">|</span>
  </>
}
