import type { MarketStructurePreferences } from './market-structure-preferences'

const exampleAtrPips = 8
const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const pips = (percent: number) => decimal.format(exampleAtrPips * percent / 100)

export function MarketStructureExamples({ settings, tab }: {
  settings: MarketStructurePreferences; tab: 'inputs' | 'style'
}) {
  if (tab === 'style') return <aside className="market-structure-examples" aria-label="Style examples">
    <section>
      <h3>Nearby zones</h3>
      <div className="market-structure-example-chart" aria-hidden="true">
        {settings.groupNearbyZones ? <i className="market-structure-example-box joined" /> : <>
          <i className="market-structure-example-box first" />
          <i className="market-structure-example-box second" />
        </>}
      </div>
      <p>{settings.groupNearbyZones ? 'Adjacent, compatible zones draw as one rectangle.' : 'Each zone and each resize draws its own box.'} Breakout markers stay on their original candle and price.</p>
    </section>
    <section>
      <h3>Level history</h3>
      <p><strong>Active only</strong> shows levels still eligible for signals.</p>
      <p><strong>Tested</strong> also shows retired levels with a sweep, rejection, or breakout event.</p>
      <p><strong>All confirmed</strong> adds untouched retired levels with a faint outline.</p>
    </section>
  </aside>

  const closes = settings.confirmationCloses
  const strength = settings.swingStrength
  const buffer = closes === 1 ? Math.max(settings.atrBufferPercent, settings.decisiveClosePercent) : settings.atrBufferPercent
  return <aside className="market-structure-examples" aria-label="M5 examples">
    <section>
      <h3>Finding a level on M5</h3>
      <p>Strength <strong>{strength}</strong> waits for <strong>{strength * 5} minutes</strong> of closed bars after the wick.</p>
      <p>{settings.zoneTolerancePercent ? <>
        At 8 pips of ATR, {settings.zoneTolerancePercent}% lets confirmed wicks within <strong>{pips(settings.zoneTolerancePercent)} pips</strong> share a zone.
        The faint part of the band shows the time before it became active.
      </> : 'A zero zone tolerance uses the wick as a single price.'}</p>
      <p><strong>Older levels.</strong> If resistance at <strong>1.12400</strong> is replaced by <strong>1.12290</strong>,
        {settings.keepOuterLevels ? ' both can still produce signals.' : ' the older high retires unless the secondary strength supplies it.'}</p>
    </section>
    <section>
      <h3>Breaking resistance at 1.12290</h3>
      <p>{buffer ? <>At 8 pips of ATR, the first close must clear the edge by <strong>{pips(buffer)} pips</strong>.</>
        : 'The first close must be above the edge.'}
        {closes > 1 ? ` Then ${closes - 1} more ${closes === 2 ? 'close must stay' : 'closes must stay'} above it.` : ' That close confirms the breakout.'}</p>
      {settings.failureWindow > 0 && <p>A close back below <strong>1.12290</strong> in the next {settings.failureWindow} candles marks it as failed.</p>}
    </section>
    <section>
      <h3>Rejecting resistance at 1.12270–1.12290</h3>
      {settings.rejectionMode === 'off' ? <p>Rejection signals are turned off.</p> : <>
        <div className="market-structure-example-chart rejection" aria-hidden="true">
          <i className="market-structure-example-box joined" />
          <i className="market-structure-example-candle touch" />
          <i className="market-structure-example-candle reverse" />
        </div>
        {settings.rejectionMode === 'simple'
          ? <p>From below, a wick reaches <strong>1.12280</strong>. The next candle closes back below <strong>1.12270</strong>. That confirms a rejection.</p>
          : <p>At 8 pips of ATR, the wick can come within <strong>{pips(settings.rejectionTouchPercent)} pips</strong> of 1.12270.
            A later close must finish at least <strong>{pips(settings.rejectionMovePercent)} pips</strong> below it within {settings.rejectionWindow} candles.</p>}
        <p>A wick through <strong>1.12290</strong> follows the sweep or breakout rules.</p>
        <p>The candle that confirms the swing can register the touch. A later close confirms the rejection.</p>
      </>}
    </section>
  </aside>
}
