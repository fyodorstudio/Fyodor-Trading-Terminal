import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import './trade-columns.css'

export function useTradeColumns<Column extends string>(definitions: readonly (readonly [Column, string])[], storageKey: string,
  titles?: Partial<Record<Column, string>>, defaultHidden: readonly Column[] = []) {
  const [hidden, setHidden] = useState(() => {
    try {
      const stored = window.localStorage.getItem(storageKey)
      if (stored === null) return new Set(defaultHidden)
      const saved = JSON.parse(stored)
      const ids = Array.isArray(saved) ? definitions.filter(([id]) => saved.includes(id)).map(([id]) => id) : []
      return new Set<Column>(ids.length < definitions.length ? ids : [])
    } catch {
      return new Set(defaultHidden)
    }
  })
  const [menu, setMenu] = useState<{ column: Column; anchor: HTMLButtonElement }>()
  const panel = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLTableSectionElement>(null)
  const menuId = useId()
  const columns = definitions.filter(([id]) => !hidden.has(id))

  useLayoutEffect(() => {
    if (!menu || !panel.current) return
    const popup = panel.current
    const rect = menu.anchor.getBoundingClientRect()
    const width = Math.max(0, Math.min(220, window.innerWidth - 16))
    const above = rect.top - 12
    const below = window.innerHeight - rect.bottom - 12
    popup.style.width = `${width}px`
    popup.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`
    popup.style.maxHeight = `${Math.max(0, above, below)}px`
    if (above >= below) popup.style.bottom = `${window.innerHeight - rect.top + 4}px`
    else popup.style.top = `${rect.bottom + 4}px`
    popup.querySelector<HTMLInputElement>(`[data-column="${menu.column}"] input`)?.focus()
    const close = () => setMenu(undefined)
    const dismiss = (event: Event) => {
      const target = event.target
      if (target instanceof Node && !popup.contains(target) && !heading.current?.contains(target)) close()
    }
    const scroll = (event: Event) => { if (!(event.target instanceof Node) || !popup.contains(event.target)) close() }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      close()
      const anchor = menu.anchor.isConnected ? menu.anchor : heading.current?.querySelector('button')
      anchor?.focus()
    }
    document.addEventListener('pointerdown', dismiss, true)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', close)
    }
  }, [menu])

  function setVisible(id: Column, visible: boolean) {
    const next = new Set(hidden)
    if (visible) next.delete(id)
    else if (columns.length > 1) next.add(id)
    setHidden(next)
    try { window.localStorage.setItem(storageKey, JSON.stringify([...next])) }
    catch { /* Column visibility still applies for this session. */ }
  }

  function header(actions?: ReactNode) {
    return <thead ref={heading}><tr>{columns.map(([id, label]) => <th key={id} scope="col">
      <button type="button" className="trade-column-trigger" aria-haspopup="dialog" aria-expanded={menu?.column === id}
        aria-controls={menuId} title={titles?.[id] ?? 'Show or hide trade columns'}
        onClick={event => {
          const anchor = event.currentTarget
          setMenu(current => current?.column === id ? undefined : { column: id, anchor })
        }}>{label}</button>
    </th>)}{actions}</tr></thead>
  }

  const picker = menu && createPortal(<div key={menu.column} ref={panel} id={menuId} className="trade-columns-popover" role="dialog" aria-label="Trade columns">
    <strong>Trade columns</strong>
    {definitions.map(([id, label]) => <label key={id} data-column={id}>
      <input type="checkbox" checked={!hidden.has(id)} disabled={!hidden.has(id) && columns.length === 1}
        onChange={event => setVisible(id, event.currentTarget.checked)} />{label}
    </label>)}
  </div>, document.body)

  return { columns, hidden, header, picker }
}
