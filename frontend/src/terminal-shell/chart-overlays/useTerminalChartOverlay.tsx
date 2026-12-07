import { useCallback, type ComponentProps } from 'react'
import type { IChartApi } from 'lightweight-charts'
import { InspectorChartMarkers } from '../../inspector'
import { ChartInspectionDismiss } from './ChartInspectionDismiss'
import type { OhlcBar } from '../../market-data/contracts/OhlcBar'
import { CalendarLayers } from './CalendarLayers'

type MarkerProps = Pick<ComponentProps<typeof InspectorChartMarkers>, 'markers' | 'currencyColors' | 'timeDisplay' | 'onSelectRelease'>
export function useTerminalChartOverlay({ markers, currencyColors, timeDisplay, onSelectRelease, supported, onClearInspection,
  inspectorIconsVisible, buildReplayMarkers }:
  MarkerProps & { supported: boolean; onClearInspection?: () => void;
    inspectorIconsVisible: boolean; buildReplayMarkers?: ComponentProps<typeof CalendarLayers>['buildReplayMarkers'] }) {
  return useCallback((chartApi: IChartApi, replay?: { bars: OhlcBar[]; end: number; pause: () => void }) => <>
    {inspectorIconsVisible && supported && <CalendarLayers chartApi={chartApi} markers={markers}
      replayBars={replay?.bars} replayEnd={replay?.end} pauseReplay={replay?.pause} buildReplayMarkers={buildReplayMarkers}
      currencyColors={currencyColors} timeDisplay={timeDisplay} onSelectRelease={onSelectRelease} />}
    <ChartInspectionDismiss chartApi={chartApi} onClear={onClearInspection} />
  </>, [supported, markers, currencyColors, timeDisplay, onSelectRelease, onClearInspection, inspectorIconsVisible, buildReplayMarkers])
}
