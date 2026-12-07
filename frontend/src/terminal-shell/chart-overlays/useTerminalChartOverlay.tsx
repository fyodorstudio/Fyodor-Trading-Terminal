import { useCallback, type ComponentProps } from 'react'
import type { IChartApi, ISeriesApi, Time } from 'lightweight-charts'
import { InspectorChartMarkers } from '../../inspector'
import { ChartInspectionDismiss } from './ChartInspectionDismiss'
import type { OhlcBar } from '../../market-data/contracts/OhlcBar'
import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import { CalendarLayers } from './CalendarLayers'
import { PlannedTradePriceLines } from '../../entry-trade/chart-levels/PlannedTradePriceLines'
import type { LimitChartDraft } from '../../entry-trade/contracts/entry-trade-types'

type TradeProps = Omit<ComponentProps<typeof PlannedTradePriceLines>, 'chartApi' | 'seriesApi' | 'limitDraft'>
type MarkerProps = Pick<ComponentProps<typeof InspectorChartMarkers>, 'markers' | 'currencyColors' | 'timeDisplay' | 'onSelectRelease'>
export function useTerminalChartOverlay({ arrows, selectedArrowId, draftPlan, onSelectArrow, onPriceChange, onTimeChange, precision, dragEnabled, scopeKey, markers, currencyColors, timeDisplay, onSelectRelease, supported, onClearInspection,
  bars, timeframe, inspectorIconsVisible, buildReplayMarkers }:
  TradeProps & MarkerProps & { supported: boolean; onClearInspection?: () => void; bars: OhlcBar[];
    timeframe: ChartTimeframe;
    inspectorIconsVisible: boolean; buildReplayMarkers?: ComponentProps<typeof CalendarLayers>['buildReplayMarkers'] }) {
  return useCallback((chartApi: IChartApi, seriesApi: ISeriesApi<'Candlestick', Time>, replay?: { bars: OhlcBar[]; end: number; pause: () => void }, limitDraft?: LimitChartDraft | null) => <>
    <PlannedTradePriceLines chartApi={chartApi} seriesApi={seriesApi} arrows={arrows} selectedArrowId={selectedArrowId}
      draftPlan={draftPlan} onSelectArrow={onSelectArrow} onPriceChange={onPriceChange} onTimeChange={onTimeChange}
      precision={precision} dragEnabled={dragEnabled} scopeKey={scopeKey} bars={replay?.bars ?? bars} timeframe={timeframe} limitDraft={limitDraft} />
    {inspectorIconsVisible && supported && <CalendarLayers chartApi={chartApi} markers={markers}
      replayBars={replay?.bars} replayEnd={replay?.end} pauseReplay={replay?.pause} buildReplayMarkers={buildReplayMarkers}
      currencyColors={currencyColors} timeDisplay={timeDisplay} onSelectRelease={onSelectRelease} />}
    <ChartInspectionDismiss chartApi={chartApi} onClear={onClearInspection} />

  </>, [supported, markers, currencyColors, timeDisplay, onSelectRelease, onClearInspection,
    bars, timeframe, inspectorIconsVisible, buildReplayMarkers,
    arrows, selectedArrowId, draftPlan, onSelectArrow, onPriceChange, onTimeChange, precision, dragEnabled, scopeKey])
}
