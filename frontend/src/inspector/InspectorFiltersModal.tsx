import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { currencyColorStyle, defaultCurrencyColors } from './currency-colors'
import { eventSymbols, type EventSymbol } from '../economic-calendar/presentation/event-symbols'
import { inspectorCategories, inspectorFamilies } from './catalog/inspector-families'
import { chartEventSymbol as inspectorPair, chartEventCurrencies as inspectorPairCurrencies } from '../economic-calendar/forex/chart-event-scope'
import { majorCurrencies } from '../economic-calendar/forex/currencies'
import type { InspectorPreferences } from './preferences/inspector-preferences'
import type { InspectorView } from './useInspector'
import { FamilyFilterGroups } from './filters/FamilyFilterGroups'
import { inspectorFilterRows } from './filters/inspector-filter-rows'

const specialCurrencies = [...new Set(['EUR', 'USD', 'JPY', ...majorCurrencies] as const)]

export function InspectorFiltersModal({ view, onClose, symbol }: {
  view: InspectorView; onClose: () => void; symbol: string
}) {
  const { applyPreferences, applySpecialPreferences, clearFilterPreview } = view
  const pairCurrencies = inspectorPairCurrencies(symbol)
  const [scope, setScope] = useState<'pair' | 'special'>(() => view.specialActive || !pairCurrencies.length ? 'special' : 'pair')
  const [specialCurrency, setSpecialCurrency] = useState(pairCurrencies[0] ?? 'USD')
  const currencyPanelId = useId()
  const special = scope === 'special'
  const currencies = special ? [specialCurrency] : pairCurrencies
  const currencyRole = (column: number) => currencies.length === 1 ? 'Events' : column === 0 ? 'Base' : 'Quote'
  const [drafts, setDrafts] = useState(() => ({ pair: view.preferences, special: view.specialPreferences }))
  const original = useRef(drafts)
  const draft = drafts[scope]
  function updateDraft(next: InspectorPreferences) {
    setDrafts({ ...drafts, [scope]: next })
    if (special) applySpecialPreferences(next, 'preview')
    else applyPreferences(next, 'preview')
  }
  const finish = useCallback((save: boolean) => {
    if (save && drafts.pair !== original.current.pair) applyPreferences(drafts.pair)
    if (save && drafts.special !== original.current.special) applySpecialPreferences(drafts.special)
    clearFilterPreview()
    onClose()
  }, [drafts, applyPreferences, applySpecialPreferences, clearFilterPreview, onClose])
  const [search, setSearch] = useState('')
  const terms = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const matches = inspectorFilterRows.filter((family) => {
    if (!(currencies as readonly string[]).includes(family.currency)) return false
    const category = inspectorCategories.find((item) => (item.families as readonly string[]).includes(family.id))!
    return terms.every((term) => `${family.label} ${family.search ?? ''} ${category.label} ${family.currency} ${currencyRole(family.currency === currencies[0] ? 0 : 1)} ${family.ids.join(' ')}`.toLocaleLowerCase().includes(term))
  })
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null
    dialog.current?.show()
    return () => { clearFilterPreview(); previousFocus?.focus() }
  }, [clearFilterPreview])
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      finish(false)
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [finish])
  function toggle(ids: string[], checked: boolean) {
    updateDraft({ ...draft, families: checked ? [...new Set([...draft.families, ...ids])] :
      draft.families.filter((id) => !ids.includes(id)) })
  }
  return createPortal(<dialog ref={dialog} className="inspector-modal" style={currencyColorStyle(draft.currencyColors)} aria-labelledby="inspector-filter-title" aria-modal="false"
    onCancel={(event) => { event.preventDefault(); finish(false) }}>
    <div className="inspector-modal-content">
      <header><div><h2 id="inspector-filter-title">Filters · {special ? 'Special' : inspectorPair(symbol) ?? symbol}</h2><p>{special ? 'All currencies in the MT5 calendar' : 'All MT5 event families'}</p></div>
        <button type="button" onClick={() => finish(false)} aria-label="Close Inspector filters">×</button></header>
      <div className="inspector-filter-tools"><div className="inspector-symbol-controls">
        <div className="inspector-filter-scope" role="group" aria-label="Inspector filter scope">
          <button type="button" aria-pressed={!special} disabled={!pairCurrencies.length} onClick={() => setScope('pair')}>Selected pair only</button>
          <button type="button" aria-pressed={special} onClick={() => setScope('special')}>Special</button>
        </div>
        <select className="inspector-symbol-grouping" aria-label="Group Inspector symbols" value={draft.symbolGrouping}
          onChange={event => updateDraft({ ...draft, symbolGrouping: event.target.value === 'day' ? 'day' : 'release' })}>
          <option value="release">By release</option><option value="day">By day</option>
        </select></div>
        <div className="inspector-filter-search"><input type="search" aria-label="Search Inspector families" placeholder="Search families…"
          value={search} onChange={(event) => setSearch(event.target.value)} />
          {search && <button type="button" aria-label="Clear family search" onClick={() => setSearch('')}>×</button>}</div>
      </div>
      {special && <div className="inspector-currency-tabs" role="tablist" aria-label="Special filter currencies" onKeyDown={event => {
        const index = specialCurrencies.indexOf(specialCurrency), count = specialCurrencies.length
        let next: number
        switch (event.key) {
          case 'ArrowLeft': next = (index + count - 1) % count; break
          case 'ArrowRight': next = (index + 1) % count; break
          case 'Home': next = 0; break
          case 'End': next = count - 1; break
          default: return
        }
        event.preventDefault()
        const currency = specialCurrencies[next]
        setSpecialCurrency(currency)
        document.getElementById(`${currencyPanelId}-${currency}`)?.focus()
      }}>
        {specialCurrencies.map(currency => <button key={currency} type="button" role="tab" id={`${currencyPanelId}-${currency}`}
          aria-selected={currency === specialCurrency} aria-controls={currencyPanelId} tabIndex={currency === specialCurrency ? 0 : -1}
          onClick={() => setSpecialCurrency(currency)}>{currency}</button>)}
      </div>}
      <div className="inspector-filter-columns" style={currencies.length === 1 ? { gridTemplateColumns: 'minmax(0, 1fr)' } : undefined}
        role={special ? 'tabpanel' : undefined} id={special ? currencyPanelId : undefined}
        aria-labelledby={special ? `${currencyPanelId}-${specialCurrency}` : undefined}>
        {currencies.map((currency, column) => <Fragment key={currency}>
          <h3 className={`inspector-currency-${currency}`} style={{ gridColumn: column + 1, gridRow: 1 }}>
            {currency} · {currencyRole(column)}
            <input type="color" aria-label={`${currency} ${currencyRole(column)} color`}
              value={draft.currencyColors[currency] ?? defaultCurrencyColors[currency]}
              onChange={(event) => updateDraft({ ...draft, currencyColors: { ...draft.currencyColors, [currency]: event.target.value } })} />
            <label className="inspector-select-all"><input type="checkbox" aria-label={`Select all ${currency} ${currencyRole(column)}`}
              checked={inspectorFamilies.filter(f => f.currency === currency).every(f => draft.families.includes(f.id))}
              ref={input => { if (input) { const families = inspectorFamilies.filter(f => f.currency === currency)
                input.indeterminate = families.some(f => draft.families.includes(f.id)) && !families.every(f => draft.families.includes(f.id)) } }}
              onChange={event => toggle(inspectorFamilies.filter(f => f.currency === currency).map(f => f.id), event.target.checked)} />Select all</label>
          </h3>
          <FamilyFilterGroups currency={currency} column={column} selected={draft.families} matches={matches} toggle={toggle}
            renderControl={family => <select aria-label={`Symbol for ${family.label}`} value={draft.symbols[family.id]} onChange={event =>
              updateDraft({ ...draft, symbols: { ...draft.symbols, ...Object.fromEntries(family.ids.map(id => [id, event.target.value as EventSymbol])) } })}>
              {eventSymbols.map(([id, glyph, name]) => <option key={id} value={id}>{glyph} {name}</option>)}
            </select>} />
        </Fragment>)}
      </div>
      {!matches.length && <p className="inspector-search-note" role="status">No families match “{search}”.</p>}
      {terms.length > 0 && <p className="inspector-search-note" role="status">Search changes visibility only. Category checkboxes still control the whole category; hidden selections are preserved.</p>}
      <p className="inspector-modal-note">{special ? 'Choose Special filter with the chart header’s event icons button to use these settings on any chart.' :
        'Inspector icons follow these families and dates. Date-only icons mark the release day.'}</p>
      <footer><span className="inspector-filter-save-note">{special ? 'Special settings are shared across charts.' : 'Save shares family selections across charts with this currency.'}</span>
        <button type="button" onClick={() => finish(false)}>Cancel</button><button type="button" className="inspector-primary"
        onClick={() => finish(true)}>Save</button></footer>
    </div>
  </dialog>, document.body)
}
