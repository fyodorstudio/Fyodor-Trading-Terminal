import { useRef, useState } from 'react'
import { encodeFilterPolicy } from './filter-policy'
import type { NewsSettings } from './model'
import { useNewsPage } from './useNewsFlow'

function ResearchLinks({ settings }: { settings: NewsSettings }) {
  const paused = useRef(false)
  const query = new URLSearchParams({ source: 'p1-references', mode: 'priority',
    include: settings.include, exclude: settings.exclude, market_relevance: String(settings.marketRelevance),
    filter_policy: encodeFilterPolicy(settings.automaticFilters) })
  const { page, error } = useNewsPage(query.toString(), paused)
  if (error) return <p role="alert">{error}</p>
  if (!page) return <p>Loading research links…</p>
  if (!page.items.length) return <p>No research links match your filters.</p>
  return <ul>{page.items.map(item => <li key={item.id}>
    <a href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a>
  </li>)}</ul>
}

export function NewsResearch({ settings }: { settings: NewsSettings }) {
  const [open, setOpen] = useState(false)
  return <details className="news-research" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>P1 research references</summary>
    {open && <ResearchLinks settings={settings} />}
  </details>
}
