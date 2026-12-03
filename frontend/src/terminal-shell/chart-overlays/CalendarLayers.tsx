import { memo, useCallback, useMemo, type ComponentProps } from 'react'
import type { IChartApi } from 'lightweight-charts'
import { InspectorChartMarkers } from '../../inspector'
import type { OhlcBar } from '../../market-data/contracts/OhlcBar'

type MarkerProps = Omit<ComponentProps<typeof InspectorChartMarkers>, 'chartApi' | 'beforeChartTime' | 'showUpcoming'>
export const CalendarLayers = memo(function CalendarLayers({ chartApi, markers, onSelectRelease, replayBars, replayEnd, pauseReplay,
  buildReplayMarkers, ...presentation }: MarkerProps & {
  chartApi: IChartApi; replayBars?: OhlcBar[]; replayEnd?: number; pauseReplay?: () => void
  buildReplayMarkers?: (bars: OhlcBar[]) => MarkerProps['markers']
}) {
  // Special mode uses the visible replay candles as anchors so releases beyond
  // the playhead project onto whitespace, even if live history contains those candles.
  const chartMarkers = useMemo(() => {
    if (replayEnd === undefined) return markers
    if (buildReplayMarkers && replayBars) return buildReplayMarkers(replayBars)
    return markers.filter(marker => {
      const at = marker.release.daily ? marker.release.daily.endChartTime : marker.release.chartTime
      return marker.time < replayEnd && at !== null && (marker.release.daily ? at <= replayEnd : at < replayEnd)
    })
  }, [markers, replayBars, replayEnd, buildReplayMarkers])
  const selectRelease = useCallback((id: string) => { pauseReplay?.(); onSelectRelease(id) }, [pauseReplay, onSelectRelease])
  return <InspectorChartMarkers chartApi={chartApi} markers={chartMarkers} {...presentation}
    beforeChartTime={replayEnd} showUpcoming={Boolean(buildReplayMarkers)} onSelectRelease={selectRelease} />
})
