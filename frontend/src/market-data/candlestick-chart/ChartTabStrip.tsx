import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { TerminalMarketSource } from '../mt5-feed/TerminalMarketFeeds'
import { chartGroupNameLimit, chartSlots, type ChartGroup, type ChartGroupsState, type ChartInstrument, type ChartSlot, type ChartTabsState } from './chart-tabs'
import './chart-tabs.css'

const layouts = ['Single', 'Double', 'Triple', 'Quad', 'Five', 'Six']
export type ChartTabPopup = 'add' | 'layout' | 'charts' | null

export function ChartTabStrip({ state, chartGroups, paneFocused, terminals, popup, setPopup, onFocus, onClose, onLayout, chartSettings,
  onAddChart, onCancelAdd, onAddGroup, onSelectGroup, onRenameGroup, onDeleteGroup, onMoveGroup }: {
  state: ChartTabsState; chartGroups: ChartGroupsState; paneFocused: boolean; terminals: readonly TerminalMarketSource[];
  popup: ChartTabPopup; setPopup: (popup: ChartTabPopup) => void;
  onFocus: (id: ChartSlot) => void; onClose: (id: ChartSlot) => void; onLayout: (layout: ChartSlot) => void;
  chartSettings?: { open: boolean; toggle: () => void };
  onAddChart: (instrument: ChartInstrument) => void; onCancelAdd: () => void;
  onAddGroup: () => void; onSelectGroup: (id: number) => void; onRenameGroup: (id: number, name: string) => void; onDeleteGroup: (id: number) => void;
  onMoveGroup: (id: number, before: number | null) => void;
}) {
  const [editing, setEditing] = useState<{ id: number; name: string; confirmDelete?: boolean } | null>(null)
  const strip = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const groupMenu = useRef<HTMLDivElement>(null)
  const layoutButton = useRef<HTMLButtonElement>(null)
  const focusAfterDelete = useRef(false)
  const draggedGroup = useRef<number | null>(null)
  const [dropBefore, setDropBefore] = useState<number | 'end' | null>(null)
  const full = state.tabs.length === chartSlots.length
  const deleting = editing?.confirmDelete ? chartGroups.groups.find(group => group.id === editing.id) : undefined

  useEffect(() => {
    const selected = list.current?.querySelector('.chart-tab[data-selected="true"]')
    selected?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    if (focusAfterDelete.current) {
      focusAfterDelete.current = false
      selected?.querySelector<HTMLButtonElement>('button')?.focus()
    }
  }, [chartGroups.activeGroupId])

  useEffect(() => {
    if (!popup) return
    const outside = (event: PointerEvent) => {
      if (!strip.current?.contains(event.target as Node)) setPopup(null)
    }
    window.addEventListener('pointerdown', outside)
    return () => window.removeEventListener('pointerdown', outside)
  }, [popup, setPopup])

  useLayoutEffect(() => {
    const bar = strip.current, tabList = list.current, menu = groupMenu.current
    const tab = tabList?.querySelector('.chart-tab[data-selected="true"]')
    if (!bar || !tabList || !menu || !tab) return
    const align = () => {
      const left = tab.getBoundingClientRect().left - bar.getBoundingClientRect().left
      menu.style.left = `${Math.max(8, Math.min(left, bar.clientWidth - menu.offsetWidth - 8))}px`
    }
    align()
    tabList.addEventListener('scroll', align, { passive: true })
    window.addEventListener('resize', align)
    return () => { tabList.removeEventListener('scroll', align); window.removeEventListener('resize', align) }
  }, [popup, chartGroups.activeGroupId])

  function dropTarget(x: number) {
    for (const tab of list.current?.querySelectorAll<HTMLElement>('.chart-tab') ?? []) {
      const id = Number(tab.dataset.groupId)
      if (id === draggedGroup.current) continue
      const bounds = tab.getBoundingClientRect()
      if (x < bounds.left + bounds.width / 2) return id
    }
    return null
  }

  function stopDragging() {
    draggedGroup.current = null
    setDropBefore(null)
  }

  function startRename(group: ChartGroup) {
    onSelectGroup(group.id)
    setPopup(null)
    setEditing({ id: group.id, name: group.name })
  }

  const openChart = (id: ChartSlot) => { onFocus(id); setPopup(null) }
  return <div className="chart-tab-strip" ref={strip} onDragOver={event => {
    if (draggedGroup.current === null) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    const tabs = list.current
    if (tabs && tabs.scrollWidth > tabs.clientWidth) {
      const { left, right } = tabs.getBoundingClientRect()
      if (event.clientX < left + 20) tabs.scrollLeft -= 16
      else if (event.clientX > right - 20) tabs.scrollLeft += 16
    }
    setDropBefore(dropTarget(event.clientX) ?? 'end')
  }} onDrop={event => {
    if (draggedGroup.current === null) return
    event.preventDefault()
    onMoveGroup(draggedGroup.current, dropTarget(event.clientX))
    stopDragging()
  }} onKeyDown={event => {
    if (event.key !== 'Escape' || !popup) return
    event.stopPropagation()
    setPopup(null)
    if (popup === 'add') onCancelAdd()
    else if (popup === 'charts') list.current?.querySelector<HTMLButtonElement>('.chart-tab[data-selected="true"] button')?.focus()
    else layoutButton.current?.focus()
  }}>
    <div className="chart-tab-list" ref={list} role="group" aria-label="Chart groups">
      {chartGroups.groups.map((group, index) => {
        const selected = group.id === chartGroups.activeGroupId
        return <div className="chart-tab" key={group.id} data-group-id={group.id} data-selected={selected}
          data-focused={selected && paneFocused && state.tabs.length > 0}
          data-drop-before={dropBefore === group.id || undefined} data-drop-after={(dropBefore === 'end' && index === chartGroups.groups.length - 1) || undefined}>
          {editing?.id === group.id ? <div className="chart-group-edit" onBlur={event => {
            if (editing.confirmDelete || event.currentTarget.contains(event.relatedTarget)) return
            onRenameGroup(group.id, editing.name)
            setEditing(null)
          }}
            onKeyDown={event => {
              if (event.key !== 'Escape') return
              event.preventDefault()
              event.stopPropagation()
              setEditing(null)
            }}>
            <input className="chart-group-name" aria-label="Group name" autoFocus maxLength={chartGroupNameLimit}
              value={editing.name} onChange={event => setEditing({ ...editing, name: event.target.value })}
              onFocus={event => event.currentTarget.select()}
              onKeyDown={event => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                event.currentTarget.blur()
              }} />
            <button type="button" className="chart-group-delete" aria-label={`Delete ${group.name} group`} aria-haspopup="dialog"
              onPointerDown={event => event.preventDefault()}
              onClick={() => setEditing({ ...editing, confirmDelete: true })}>×</button>
          </div> : <button className="chart-tab-focus" type="button" aria-pressed={selected} aria-expanded={selected && popup === 'charts'}
            title={`${group.name} · Double-click to rename`} draggable={chartGroups.groups.length > 1}
            onDragStart={event => {
              draggedGroup.current = group.id
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData('text/plain', group.name)
              setPopup(null)
            }} onDragEnd={stopDragging}
            onClick={event => {
              if (event.detail > 1) return
              if (!selected) {
                onSelectGroup(group.id)
                setPopup(null)
                return
              }
              setPopup(popup === 'charts' ? null : 'charts')
            }}
            onDoubleClick={() => startRename(group)}
            onKeyDown={event => {
              if (event.key !== 'F2') return
              event.preventDefault()
              event.stopPropagation()
              startRename(group)
            }}>
            {group.name}
          </button>}
        </div>
      })}
    </div>
    <button className="chart-tab-action" type="button" aria-label="Add chart group" title="Add chart group" onClick={onAddGroup}>+</button>
    <button className="chart-tab-action chart-layout-action" type="button" ref={layoutButton} aria-label="Chart layout" title="Chart layout"
      aria-expanded={popup === 'layout'} onClick={() => setPopup(popup === 'layout' ? null : 'layout')}>⋯</button>
    {chartSettings && <button className="chart-tab-action" type="button" aria-label="Chart settings" title="Chart settings"
      aria-haspopup="dialog" aria-expanded={chartSettings.open} onClick={chartSettings.toggle}>⚙</button>}
    {popup === 'layout' && <div className="chart-tab-popover chart-layout-popover">
      <div className="chart-layout-options" role="group" aria-label="Visible charts">
        {chartSlots.map((layout, index) => <button type="button" key={layout} aria-pressed={layout === state.layout} onClick={() => {
          onLayout(layout)
          setPopup(null)
          layoutButton.current?.focus()
        }}>{layouts[index]}</button>)}
      </div>
      {state.tabs.length > 0 && <GroupCharts state={state} terminals={terminals} onFocus={openChart} onClose={onClose} />}
    </div>}
    {popup === 'charts' && <div ref={groupMenu} className="chart-tab-popover chart-group-popover">
      <GroupCharts state={state} terminals={terminals} onFocus={openChart} onClose={onClose} />
    </div>}
    {popup === 'add' && !full && <ChartSymbolPicker terminals={terminals} onAdd={instrument => { onAddChart(instrument); setPopup(null) }} />}
    {deleting && <GroupDeleteDialog group={deleting} onCancel={() => setEditing(current => current && { ...current, confirmDelete: false })}
      onDelete={() => {
        focusAfterDelete.current = true
        setEditing(null)
        onDeleteGroup(deleting.id)
      }} />}
  </div>
}

function GroupDeleteDialog({ group, onCancel, onDelete }: { group: ChartGroup; onCancel: () => void; onDelete: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useId()
  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    element.querySelector('button')?.focus()
    return () => element.close()
  }, [])
  const count = group.charts.tabs.length
  return <dialog ref={dialog} className="chart-group-delete-dialog" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); onCancel() }}>
    <h2 id={title}>Delete “{group.name}”?</h2>
    {count > 0 && <p>This removes {count} {count === 1 ? 'chart' : 'charts'} from the workspace.</p>}
    <footer>
      <button type="button" onClick={onCancel}>Cancel</button>
      <button type="button" className="chart-group-confirm-delete" onClick={onDelete}>Delete group</button>
    </footer>
  </dialog>
}

function GroupCharts({ state, terminals, onFocus, onClose }: {
  state: ChartTabsState; terminals: readonly TerminalMarketSource[]; onFocus: (id: ChartSlot) => void; onClose: (id: ChartSlot) => void
}) {
  return <div className="chart-layout-panes" role="group" aria-label="Charts in this group">
    {state.panes.map(id => {
      const chart = state.tabs.find(item => item.id === id)!
      const broker = terminals.find(source => source.terminalId === chart.terminalId)?.terminalLabel
        ?? chart.brokerId ?? (chart.terminalId ? 'MT5 unavailable' : 'Choose broker')
      return <div className="chart-layout-pane" key={id}>
        <button type="button" aria-pressed={id === state.focused} onClick={() => onFocus(id)}>
          {chart.symbol} <small>{chart.timeframe}</small><small> · {broker}</small>
        </button>
        <button type="button" aria-label={`Close ${chart.symbol} ${chart.timeframe} chart`} onClick={() => onClose(id)}>×</button>
      </div>
    })}
    {!state.panes.length && <p>No charts in this group.</p>}
  </div>
}

function ChartSymbolPicker({ terminals, onAdd }: {
  terminals: readonly TerminalMarketSource[]; onAdd: (instrument: ChartInstrument) => void
}) {
  const [query, setQuery] = useState('')
  const term = query.trim().toUpperCase()
  const matches = terminals.flatMap(({ terminalId, terminalLabel, brokerId, marketWatch }) => {
    if (!terminalId || marketWatch.marketWatchStatus !== 'live') return []
    return marketWatch.symbols.filter(quote => !term || `${quote.symbol} ${quote.description} ${terminalLabel ?? ''}`.toUpperCase().includes(term))
      .slice(0, 40).map(({ symbol, description }) => ({ instrument: { symbol, terminalId, brokerId: brokerId ?? undefined }, terminalLabel, description }))
  })
  return <div className="chart-tab-popover chart-symbol-popover" role="group" aria-label="Pin symbol">
    <input aria-label="Find a symbol to pin" autoFocus placeholder="Search symbols…" value={query} onChange={event => setQuery(event.target.value)}
      onKeyDown={event => { if (event.key === 'Enter' && matches.length === 1) onAdd(matches[0].instrument) }} />
    <div className="chart-symbol-options">
      {matches.map(({ instrument, terminalLabel, description }) => <button type="button" key={`${instrument.terminalId}:${instrument.symbol}`}
        onClick={() => onAdd(instrument)}>
        <strong>{instrument.symbol}</strong><small>{terminalLabel}<span>{description}</span></small>
      </button>)}
      {!matches.length && <p role="status">{terminals.some(source => source.marketWatch.symbols.length)
        ? 'No matching live symbols.' : 'Waiting for MT5 symbols.'}</p>}
    </div>
  </div>
}
