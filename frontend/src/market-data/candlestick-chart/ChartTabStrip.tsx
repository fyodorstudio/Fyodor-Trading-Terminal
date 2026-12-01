import { useEffect, useRef, useState } from 'react'
import type { SymbolQuote } from '../contracts/SymbolQuote'
import { chartSlots, type ChartSlot, type ChartTabsState } from './chart-tabs'
import './chart-tabs.css'

const layouts = ['Single', 'Double', 'Triple', 'Quad']
export type ChartTabPopup = 'add' | 'layout' | null

export function ChartTabStrip({ state, symbols, popup, setPopup, onFocus, onClose, onLayout, onAdd }: {
  state: ChartTabsState; symbols: SymbolQuote[]; popup: ChartTabPopup; setPopup: (popup: ChartTabPopup) => void;
  onFocus: (id: ChartSlot) => void; onClose: (id: ChartSlot) => void; onLayout: (layout: ChartSlot) => void; onAdd: (symbol: string) => void
}) {
  const [query, setQuery] = useState('')
  const strip = useRef<HTMLDivElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const layoutButton = useRef<HTMLButtonElement>(null)
  const full = state.tabs.length === chartSlots.length
  const term = query.trim().toUpperCase()
  const matches = popup === 'add' ? symbols.filter(quote => !term || quote.symbol.toUpperCase().includes(term)
    || quote.description.toUpperCase().includes(term)).slice(0, 40) : []

  useEffect(() => {
    if (!popup) return
    const outside = (event: PointerEvent) => {
      if (!strip.current?.contains(event.target as Node)) setPopup(null)
    }
    window.addEventListener('pointerdown', outside)
    return () => window.removeEventListener('pointerdown', outside)
  }, [popup, setPopup])

  function add(symbol: string) {
    onAdd(symbol)
    setQuery('')
    setPopup(null)
  }

  return <div className="chart-tab-strip" ref={strip} onKeyDown={event => {
    if (event.key !== 'Escape' || !popup) return
    event.stopPropagation()
    setPopup(null)
    const trigger = popup === 'add' ? addButton : layoutButton
    trigger.current?.focus()
  }}>
    <div className="chart-tab-list" role="group" aria-label="Pinned charts">
      {state.tabs.map(tab => <div className="chart-tab" key={tab.id} data-focused={state.focused === tab.id}>
        <button className="chart-tab-focus" type="button" aria-pressed={state.focused === tab.id} onClick={() => onFocus(tab.id)}>
          <strong>{tab.symbol}</strong> <small>{tab.timeframe}</small>
        </button>
        {state.tabs.length > 1 && <button className="chart-tab-close" type="button" aria-label={`Close ${tab.symbol} ${tab.timeframe} chart`}
          onClick={() => onClose(tab.id)}>×</button>}
      </div>)}
    </div>
    <button className="chart-tab-action" type="button" ref={addButton} aria-label="Add chart" title={full ? 'Four charts are already pinned' : 'Add chart'}
      disabled={full} aria-expanded={popup === 'add'} onClick={() => { setQuery(''); setPopup(popup === 'add' ? null : 'add') }}>+</button>
    <button className="chart-tab-action chart-layout-action" type="button" ref={layoutButton} aria-label="Chart layout" title="Chart layout"
      aria-expanded={popup === 'layout'} onClick={() => setPopup(popup === 'layout' ? null : 'layout')}>⋯</button>
    {popup === 'layout' && <div className="chart-tab-popover chart-layout-popover" role="group" aria-label="Visible charts">
      {chartSlots.map((layout, index) => <button type="button" key={layout} aria-pressed={layout === state.layout} onClick={() => {
        onLayout(layout)
        setPopup(null)
        layoutButton.current?.focus()
      }}>{layouts[index]}</button>)}
    </div>}
    {popup === 'add' && !full && <div className="chart-tab-popover chart-symbol-popover" role="group" aria-label="Pin symbol">
      <input aria-label="Find a symbol to pin" autoFocus placeholder="Search symbols…" value={query} onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && matches[0]) add(matches[0].symbol) }} />
      <div className="chart-symbol-options">
        {matches.map(quote => <button type="button" key={quote.symbol} onClick={() => add(quote.symbol)}>
          <strong>{quote.symbol}</strong><small>{quote.description}</small>
        </button>)}
        {!matches.length && <p role="status">{symbols.length ? 'No matching symbols.' : 'Waiting for MT5 symbols.'}</p>}
      </div>
    </div>}
  </div>
}
