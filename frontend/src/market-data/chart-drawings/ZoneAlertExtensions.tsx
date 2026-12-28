import { useLayoutEffect, useRef, type RefObject } from 'react'
import type { IPrimitivePaneRenderer, ISeriesPrimitive, Time } from 'lightweight-charts'
import type { ColorTheme } from '../../appearance/color-theme/color-theme-preference'
import type { ChartDrawingRecord } from './chart-drawing-record'
import { drawingCoordinates, emptyDrawingTimeline } from './drawing-coordinates'
import type { DrawingToolbarPreferences } from './drawing-toolbar-preferences'
import type { ChartDrawingOverlayProps } from './interaction/drawing-overlay-contract'

export function ZoneAlertExtensions({ chartApi, seriesApi, bars = emptyDrawingTimeline, timeframe, zones, overlayRef, theme, zoneStyle }:
  Pick<ChartDrawingOverlayProps, 'chartApi' | 'seriesApi' | 'bars' | 'timeframe'> & {
    zones: readonly ChartDrawingRecord[]; overlayRef: RefObject<SVGSVGElement | null>
    theme?: ColorTheme; zoneStyle?: DrawingToolbarPreferences['zoneAlert']
  }) {
  const paint = useRef<IPrimitivePaneRenderer['draw']>(() => {})
  const requestUpdate = useRef<(() => void) | undefined>(undefined)
  const palette = useRef({ fill: '', pausedFill: '', opacity: 0 })

  useLayoutEffect(() => {
    const renderer: IPrimitivePaneRenderer = { draw: target => paint.current(target) }
    const views = [{ renderer: () => renderer }]
    const primitive: ISeriesPrimitive<Time> = {
      paneViews: () => views,
      attached: params => { requestUpdate.current = params.requestUpdate },
      detached: () => { requestUpdate.current = undefined },
    }
    seriesApi.attachPrimitive(primitive)
    return () => seriesApi.detachPrimitive(primitive)
  }, [seriesApi])

  useLayoutEffect(() => {
    const overlay = overlayRef.current
    if (!overlay) return
    const css = window.getComputedStyle(overlay)
    const customFill = zoneStyle?.fillColor ?? css.getPropertyValue('--drawing-zone-fill').trim()
    const fill = customFill || css.getPropertyValue('--accent').trim() || '#b45309'
    const pausedFill = customFill || css.getPropertyValue('--text-muted').trim() || '#64748b'
    const opacity = zoneStyle ? zoneStyle.extensionOpacity / 100 : Number(css.getPropertyValue('--drawing-zone-extension-opacity').trim() || '.05')
    palette.current = { fill, pausedFill, opacity }
  }, [overlayRef, theme, zoneStyle])

  useLayoutEffect(() => {
    const { timeToX } = drawingCoordinates(chartApi, seriesApi, bars, timeframe)

    paint.current = target => {
      const { fill, pausedFill, opacity } = palette.current
      if (!opacity) return
      target.useMediaCoordinateSpace(({ context, mediaSize: { width, height } }) => {
        context.save()
        context.globalAlpha = opacity
        for (const zone of zones) {
          const first = zone.points[0], last = zone.points.at(-1)
          if (!first || !last || first.time === last.time) continue
          const right = timeToX(first.time > last.time ? first.time : last.time)
          if (right === null || right >= width) continue
          const y1 = seriesApi.priceToCoordinate(first.price), y2 = seriesApi.priceToCoordinate(last.price)
          if (y1 === null || y2 === null) continue
          const top = Math.max(0, Math.min(y1, y2)), bottom = Math.min(height, Math.max(y1, y2))
          if (bottom <= top) continue
          const left = Math.max(0, right)
          context.fillStyle = zone.alertStatus === 'paused' ? pausedFill : fill
          context.fillRect(left, top, width - left, bottom - top)
        }
        context.restore()
      })
    }
  }, [chartApi, seriesApi, bars, timeframe, zones])

  useLayoutEffect(() => { requestUpdate.current?.() }, [chartApi, seriesApi, zones, theme, zoneStyle])

  return null
}
