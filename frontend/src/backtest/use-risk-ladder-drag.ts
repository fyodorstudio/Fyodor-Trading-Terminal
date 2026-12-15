import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { snapTradePrice } from '../entry-trade/dock/trade-stop-units'
import type { PaperLadderField } from '../market-data/candlestick-chart/manual-replay-trades'

export type RiskLadderEdit<T> = {
  step: number
  start: () => void
  preview: (trade: T, field: PaperLadderField, price: number) => T | undefined
  commit: (trade: T, field: PaperLadderField, price: number) => void
}

export function useRiskLadderDrag<T>(edit: RiskLadderEdit<T> | undefined, trade: T, precision: number, height: number,
  coordinateToPrice: (y: number) => number | null, through: number) {
  const active = useRef<{ field: PaperLadderField; price: number; element: SVGGElement; id: number; y: number; clientY: number; through: number }>(null)
  const [draft, setDraft] = useState<{ field: PaperLadderField; price: number }>()
  const change = draft && edit?.preview(trade, draft.field, draft.price)

  function release() {
    const drag = active.current
    active.current = null
    if (drag?.element.hasPointerCapture(drag.id)) drag.element.releasePointerCapture(drag.id)
  }

  function cancel() {
    release()
    setDraft(undefined)
  }

  useEffect(() => {
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && active.current) { event.preventDefault(); cancel() }
    }
    window.addEventListener('keydown', key)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', key)
      window.removeEventListener('blur', cancel)
      release()
    }
  }, [])

  useEffect(() => { if (active.current && (!edit || through !== active.current.through)) cancel() }, [edit, through])

  function atPointer(event: PointerEvent<SVGGElement>, commit: boolean) {
    const drag = active.current
    if (!drag || drag.id !== event.pointerId || !edit) return
    event.preventDefault()
    event.stopPropagation()
    const dy = event.clientY - drag.clientY
    const value = dy === 0 ? null : coordinateToPrice(Math.max(0, Math.min(height, drag.y + dy)))
    const snapped = value === null ? undefined : snapTradePrice(value, edit.step, precision)
    const price = snapped === snapTradePrice(drag.price, edit.step, precision) ? undefined : snapped
    if (commit) {
      cancel()
      if (through === drag.through && price !== undefined && edit.preview(trade, drag.field, price)) edit.commit(trade, drag.field, price)
    } else setDraft(price === undefined ? undefined : { field: drag.field, price })
  }

  function handle(field: PaperLadderField, price: number, y: number, label: string) {
    if (!edit || y < 0 || y > height) return {}
    return { className: 'risk-ladder-handle', role: 'slider', tabIndex: 0, 'aria-label': label, 'aria-valuenow': price,
      'aria-valuemin': 0, 'aria-orientation': 'vertical' as const,
      onPointerDown: (event: PointerEvent<SVGLineElement>) => {
        const element = event.currentTarget.closest<SVGGElement>('g[data-risk-ladder]')
        if (!element || event.button !== 0) return
        event.preventDefault()
        event.stopPropagation()
        cancel()
        edit.start()
        active.current = { field, price, element, id: event.pointerId, y, clientY: event.clientY, through }
        element.setPointerCapture(event.pointerId)
      },
      onKeyDown: (event: KeyboardEvent<SVGLineElement>) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        event.stopPropagation()
        const next = snapTradePrice(price + (event.key === 'ArrowUp' ? edit.step : -edit.step), edit.step, precision)
        if (edit.preview(trade, field, next)) {
          edit.start()
          edit.commit(trade, field, next)
        }
      },
    }
  }

  return { draft, change, handle, pointer: { onPointerMove: (event: PointerEvent<SVGGElement>) => atPointer(event, false),
    onPointerUp: (event: PointerEvent<SVGGElement>) => atPointer(event, true),
    onPointerCancel: cancel, onLostPointerCapture: cancel } }
}
