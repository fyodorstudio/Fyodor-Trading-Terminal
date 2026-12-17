import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import type { TradeChartDraft } from '../contracts/entry-trade-types'
import type { PositionStrategyEdit, TradeReceipt, TradeSnapshot, WorkingLimitEdit } from '../dock/use-mt5-trading'
import { accountUnitsPerUsd } from '../dock/trade-stop-units'
import { TradeEntryPanel } from './TradeEntryPanel'
import { TradeProtectionPanel } from './TradeProtectionPanel'
import { TradeEntryMaExit, TradeEntryMaTouch, TradeEntryMilestones, TradeEntryRollover } from './TradeEntryRules'
import { draftRules, fixedStrategy, maFrameForStrategy, milestoneLadder, milestonePriceError, moveMilestone, parseRules, rulesForStrategy, sameMaExit, sameMaTouch, sameMilestones, strategyWithRules,
  type EntryRulesDraft } from './trade-entry-rules'
import { limitError, positionNames, protectionError, readRowProtection, rowUnitsKey, sameRowTerms, writeSetting,
  type Protection, type ProtectionPreferences, type TradeRow } from './trade-entry-model'

type Draft = { original: TradeRow; entry: string; levels: Protection; rules?: EntryRulesDraft }

export function TradeEntryRowStrategy({ account, row, timeframe, locked, receipt, onChartDraft, send, close }: {
  account: TradeSnapshot; row: TradeRow | undefined; timeframe: ChartTimeframe; locked: boolean
  receipt: TradeReceipt | null
  onChartDraft: (draft: TradeChartDraft | null) => void
  send: (request: PositionStrategyEdit | WorkingLimitEdit, onStart: () => void) => Promise<{ status: string } | undefined>; close: () => void
}) {
  const [draft, setDraft] = useState<Draft | null>(null)
  const [preferences, setPreferences] = useState<ProtectionPreferences>(() => row ? readRowProtection(account, row) : { sl: 'pips', tp: 'pips' })
  const [revision, setRevision] = useState(0)
  const [selectedMilestone, setSelectedMilestone] = useState<string>()
  const submitted = useRef<{ id: string; key: string; preferences: ProtectionPreferences }>(null)
  const complete = useCallback((id: string) => {
    const request = submitted.current
    if (request?.id !== id) return
    submitted.current = null
    writeSetting(request.key, request.preferences)
    close()
  }, [close])
  useLayoutEffect(() => {
    if (receipt?.status === 'done') complete(receipt.requestId)
  }, [receipt, complete])
  const original = draft?.original ?? row
  const strategy = original?.trade.strategy
  const initial = useMemo(() => rulesForStrategy(account.currency, strategy), [account.currency, strategy])
  const ruleDraft = useMemo(() => draft?.rules ?? draftRules(initial), [draft?.rules, initial])
  const rules = useMemo(() => parseRules(ruleDraft), [ruleDraft])
  const milestonesChanged = !!rules && !sameMilestones(rules, initial)
  const rulesChanged = !!rules && (milestonesChanged || rules.closeBeforeRollover !== initial.closeBeforeRollover ||
    !sameMaExit(rules.maExit, initial.maExit) || !sameMaTouch(rules.maTouch, initial.maTouch))
  const currentPosition = row?.kind === 'position' ? row.trade : undefined
  const armedStop = currentPosition?.milestone_stop
  const steps = currentPosition?.milestone_steps
  const position = original?.kind === 'position' ? original.trade : undefined
  const selectedId = ruleDraft.levels.find(level => level.id === selectedMilestone)?.id ?? ruleDraft.levels[0]?.id
  const quote = account.symbol === original?.trade.symbol ? account.quote : null
  const positionBasis = useMemo(() => position && {
    symbol: position.symbol, side: position.side, entry: position.entry, volume: position.volume,
    format: { ...position, price_step: currentPosition?.price_step ?? quote?.price_step ?? null,
      tick_profit: currentPosition?.tick_profit ?? quote?.tick_profit, tick_loss: currentPosition?.tick_loss ?? quote?.tick_loss },
  }, [position, currentPosition?.price_step, currentPosition?.tick_profit, currentPosition?.tick_loss,
    quote?.price_step, quote?.tick_profit, quote?.tick_loss])
  const chart = useMemo(() => position && positionBasis ? milestoneLadder(ruleDraft, positionBasis, account.currency,
    position.time, selectedId, armedStop, steps) : undefined, [ruleDraft, position, positionBasis, account.currency, selectedId, armedStop, steps])
  if (!row || !original) return <TradeEntryPanel title="Trade Strategy" close={close} movable><p>This trade is no longer open.</p></TradeEntryPanel>

  const { trade } = original
  const limit = original.kind === 'limit'
  const entry = draft?.entry ?? String(trade.entry)
  const levels = draft?.levels ?? trade
  const price = Number(entry)
  const basis = positionBasis ?? { symbol: trade.symbol, side: trade.side, entry: price, volume: trade.volume,
    format: { ...row.trade, price_step: row.trade.price_step ?? quote?.price_step ?? null,
      tick_profit: row.trade.tick_profit ?? quote?.tick_profit, tick_loss: row.trade.tick_loss ?? quote?.tick_loss } }
  const changed = !sameRowTerms(original, row)
  const reference = limit ? price : (trade.side === 'buy' ? quote?.bid : quote?.ask) ?? 0
  const levelsChanged = levels.sl !== trade.sl || levels.tp !== trade.tp || price !== trade.entry
  const enabled = !locked && !changed && !!quote?.fresh
  const error = changed ? 'This trade changed in MT5 while you were editing.'
    : !quote?.fresh ? 'Waiting for a fresh MT5 quote for this trade.'
      : limit ? limitError(price, trade.side, levels, quote, account.netting, false)
        : protectionError(levels, trade.side, reference, quote, trade)
  const milestoneError = (milestonesChanged || price !== trade.entry) && price > 0 ? milestonePriceError(rules, basis, account.currency) : undefined

  function update(next: Partial<Omit<Draft, 'original'>>) {
    if (original) setDraft({ original, entry, levels, rules: draft?.rules, ...next })
  }

  async function save() {
    if (!enabled || (levelsChanged && error) || milestoneError || !row || !original || !rules) return
    const key = rowUnitsKey(account, row)
    const savedPreferences = { ...preferences, side: trade.side }
    if (levelsChanged || rulesChanged) {
      const request = { request_id: crypto.randomUUID(), login: account.login, server: account.server, symbol: trade.symbol,
        sl: levels.sl, tp: levels.tp, previous_sl: trade.sl, previous_tp: trade.tp }
      const nextStrategy = rulesChanged ? (!limit && strategy && !strategy.independentSl && !milestonesChanged
        ? { ...strategy, chartTimeframe: maFrameForStrategy(rules.maExit, timeframe, strategy),
          settings: { ...strategy.settings, closeBeforeRollover: rules.closeBeforeRollover, maExit: rules.maExit, maTouch: rules.maTouch } }
        : strategyWithRules(rules, timeframe, strategy)) : strategy ?? { settings: fixedStrategy, slPaused: false, chartTimeframe: timeframe }
      const result = await send(original.kind === 'limit'
        ? { ...request, order_ticket: trade.ticket, side: trade.side, limit_price: price, previous_price: trade.entry,
          ...(rulesChanged ? { strategy: nextStrategy, limit_strategy_revision: trade.strategy_revision ?? 0 } : {}) }
        : { ...request, ticket: trade.ticket, identifier: original.trade.identifier,
          position_basis: { entry: trade.entry, volume: trade.volume, side: trade.side },
          strategy_revision: original.trade.strategy_revision ?? 0,
          strategy: nextStrategy }, () => { submitted.current = { id: request.request_id, key, preferences: savedPreferences } })
      if (result?.status === 'done') complete(request.request_id)
      return
    }
    writeSetting(key, savedPreferences)
    close()
  }

  return <TradeProtectionPanel key={revision} title={`Strategy · ${trade.symbol} · ${positionNames[trade.side]} #${trade.ticket}`} currency={account.currency}
    ticket={trade.ticket} entry={limit ? price : undefined} basis={basis}
    levels={levels} preferences={preferences} reference={reference}
    distance={Math.max(quote?.stop_distance ?? 0, limit ? 0 : quote?.freeze_distance ?? 0)}
    locked={!enabled} error={(levelsChanged || !enabled ? error : undefined) ?? milestoneError} canSave={!!rules} ladder={chart?.ladder}
    milestoneGuides={chart?.guides} onMilestoneMove={(field, price) => {
      if (!enabled || !positionBasis || !selectedId) return
      const rules = moveMilestone(ruleDraft, selectedId, field, price, positionBasis, account.currency)
      if (rules) update({ rules })
    }}
    milestones={<TradeEntryMilestones draft={ruleDraft} change={rules => update({ rules })} disabled={!enabled}
      chartSelection={position ? { id: selectedId, select: setSelectedMilestone } : undefined}
      cashAvailable={!!accountUnitsPerUsd(account.currency)} />}
    maExit={<TradeEntryMaExit rule={ruleDraft.maExit} timeframe={maFrameForStrategy(ruleDraft.maExit, timeframe, strategy)}
      disabled={!enabled} change={maExit => update({ rules: { ...ruleDraft, maExit } })} />}
    maTouch={<TradeEntryMaTouch rule={ruleDraft.maTouch} timeframe={timeframe} disabled={!enabled}
      change={maTouch => update({ rules: { ...ruleDraft, maTouch } })} />}
    rollover={<TradeEntryRollover checked={ruleDraft.closeBeforeRollover} disabled={!enabled}
      change={closeBeforeRollover => update({ rules: { ...ruleDraft, closeBeforeRollover } })} />}
    status={<>
      {armedStop ? <small>SL+ stop · {armedStop.toFixed(trade.digits)}</small> : null}
      {armedStop && milestonesChanged && <small>Changing a reached milestone, switching units, or turning SL+ off can reset the armed stop.</small>}
      {row.trade.strategy_status && <small role="status">{row.trade.strategy_status}</small>}
      {limit && account.netting && <small>If this limit fills into an existing net position, that position keeps its own exit rules.</small>}
      {strategy?.settings.trail.milestones.enabled && !strategy.independentSl && <small>
        {milestonesChanged || (limit && rulesChanged)
          ? 'Saving these rules replaces the legacy SL+ rules. The current broker stop is kept unless you edit it.'
          : 'This trade uses the older broker stop-based SL+ rules.'}
      </small>}
      {changed && <button type="button" onClick={() => { setDraft(null); setRevision(value => value + 1) }}>Reload MT5 levels</button>}
    </>}
    entryControl={limit ? preview => <label>Limit entry <input type="number" step={quote?.price_step ?? 'any'} min="0"
      disabled={!enabled || preview !== undefined} value={preview ?? entry} onChange={event => update({ entry: event.target.value })} /></label> : undefined}
    onEntryMove={limit ? price => update({ entry: String(price) }) : undefined}
    onChartDraft={onChartDraft} onLevelMove={(field, level) => {
      update({ levels: { sl: levels.sl, tp: levels.tp, [field]: level } })
    }}
    onPreferencesChange={setPreferences}
    save={save} close={close} saveLabel="Save Strategy" />
}
