import { useState } from 'react'
import { useEntryTradePlan } from './useEntryTradePlan'
import type { EntryTradePanelProps } from './entry-trade-panel-contract'
import { ExecutionPlanColumn } from './ExecutionPlanColumn'
import { PinnedArrowsColumn } from './PinnedArrowsColumn'
import { JournalColumn } from './JournalColumn'
import { Mt5TradeDock } from './Mt5TradeDock'
import type { LimitChartDraft } from '../contracts/entry-trade-types'
import './entry-trade-panel.css'

export function EntryTradePanel({ tradeGeneration, onChartDraft, ...props }: EntryTradePanelProps & {
  tradeGeneration?: number; onChartDraft?: (draft: LimitChartDraft | null) => void
}) {
  const [tab, setTab] = useState(props.selectedArrowId ? 'journal' : 'trading')
  const [selectedArrow, setSelectedArrow] = useState(props.selectedArrowId)
  if (selectedArrow !== props.selectedArrowId) {
    setSelectedArrow(props.selectedArrowId)
    if (props.selectedArrowId) setTab('journal')
  }
  return <section className="entry-trade-dock" aria-label="Entry Trade">
    <div className="entry-trade-tabs" role="group" aria-label="Entry Trade views">
      <button type="button" aria-pressed={tab === 'trading'} onClick={() => setTab('trading')}>Trading</button>
      <button type="button" aria-pressed={tab === 'journal'} onClick={() => setTab('journal')}>Legacy journal</button>
    </div>
    {tab === 'journal' ? <LegacyJournal {...props} />
      : <Mt5TradeDock symbol={props.selectedSymbol} generation={tradeGeneration} synthetic={props.quote?.synthetic === true} onChartDraft={onChartDraft} />}
  </section>
}

export function LegacyJournal(props: EntryTradePanelProps) {
  const view = useEntryTradePlan(props)
  return <section className="entry-trade-panel" aria-label="Legacy journal entries">
    <ExecutionPlanColumn view={view} />
    <PinnedArrowsColumn view={view} />
    <JournalColumn view={view} />
  </section>
}
