import { technicalRules as rules } from './technical-readings'

export function TechnicalCalculationGuide({ id }: { id: string }) {
  const title = `${id}-title`
  return <section id={id} className="technical-calculation-guide" aria-labelledby={title}>
    <h3 id={title}>How the Technical dock calculates its readings</h3>
    <dl>
      <dt>Trend</dt>
      <dd>
        <strong>Up</strong> means Close &gt; EMA 75 &gt; SMA 200. <strong>Down</strong> means Close &lt; EMA 75 &lt; SMA 200.
        The same order must hold for the last {rules.trendCloses} completed candles, with fewer than {rules.trendCrossLimit} EMA 75–SMA 200
        crosses in the last {rules.trendCrossWindow} completed candles. Otherwise, <strong>Consolidation</strong> means no confirmed trend.
        A dash indicates insufficient history.
      </dd>
      <dt>Context</dt>
      <dd>
        Take the absolute gap |EMA 75 − SMA 200| at the latest close, subtract the absolute gap {rules.gapLookback} closes earlier,
        then divide by ATR({rules.atrPeriod}) at the latest close. The averages must stay in the same strict order at every close in that span.
        <strong> Expanding</strong> means the result is at least {rules.gapChangeInAtr.toFixed(2)}.
        <strong> Contracting</strong> means it is at most −{rules.gapChangeInAtr.toFixed(2)}.
        A dash indicates a smaller move, a tie or change in MA order, or unavailable volatility or history.
      </dd>
      <dt>ATR</dt>
      <dd>
        True range is the largest of High − Low, |High − Previous close|, and |Low − Previous close|.
        ATR({rules.atrPeriod}) starts with the mean true range over its first {rules.atrPeriod} candles, then uses
        (Previous ATR × {rules.atrPeriod - 1} + True range) ÷ {rules.atrPeriod}.
      </dd>
      <dt>Crossover</dt>
      <dd>
        The displayed gap is the live EMA 75 minus SMA 200, in pips. A cross confirms at the first close where the order reverses.
        Equal averages count as a touch. The same confirmed crosses are counted by Trend.
      </dd>
      <dt>MA columns</dt>
      <dd>
        SMA is the mean of the last N closes. EMA starts with that mean, then gives the latest close a weight of 2 ÷ (N + 1)
        and the previous EMA the remaining weight.
        Above and Below show the latest price distance from the MA in pips. Consolidating in an individual MA column means
        price closed on alternating sides of that average at least {rules.priceCrossMinimum} times in the last {rules.priceCrossWindow} completed candles
        and the latest price is within {rules.priceProximityInAtr} × ATR({rules.atrPeriod}) of it. Hover over an SMA 200 or EMA 75
        reading for the last completed candle whose high–low range included that MA's value at the close.
      </dd>
    </dl>
  </section>
}
