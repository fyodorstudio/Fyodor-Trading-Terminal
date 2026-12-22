# Price alerts

`usePriceAlerts.ts` evaluates live Bid quotes and synthetic currency index levels
once per armed crossing. The bridge calculates each index level from its seven
constituent Bid quotes using the chart's fixed reference. The frontend checks
both ends of the quote timestamp range before evaluating an alert. It saves
the triggered state and a unique sound-delivery token together, before playback.

The Price Alerts dock has Horizontal, Trend, MA Touch and Zone buttons. Horizontal
and Trend activate their existing drawing tools. A trend alert tracks the segment
between two distinct times and saves the candle spacing
of its drawing timeframe. The line is straight on that timeframe. Other
timeframes show the same trigger prices on their own time axes. Clicking an
alert opens its drawing timeframe. Editing a legacy trend alert gives it the
current chart's candle spacing. The Supply and Demand selector starts unset.

Zone alerts reuse the rectangle gesture and corner handles. The stored rectangle
sets inclusive price bounds, and its time coordinates place the drawing on the
chart. `price-alert-store.ts` tracks fresh quotes across the bounds and leaves
the zone armed after entry or exit. `usePriceAlerts.ts` publishes its live
position to the dock and saves each crossing for delivery.

Select a Zone Alert on the chart or in the Price Alerts dock to highlight its
dashed border. The drawing toolbar gear opens its border, fill, and extension
settings under **Zone Alert**. Alert rows show the time and age of the last
crossing beside its sound delivery status.

MA Touch saves the symbol, timeframe, SMA or EMA, and period (1–5,000 candles).
`useMaAlertCandles.ts` shares a background history window across armed alerts
on the same symbol and timeframe and loads extra history to warm up EMAs.
`ma-alert.ts` uses the chart's moving-average
calculation and substitutes each fresh sampled Bid for the forming candle's
close. A touch or a cross in either direction fires once. If a quote arrives
ahead of the candles, it can be evaluated while it is still fresh once its
candle arrives. Select the dock row to open the alert's saved chart timeframe.

Trend alerts use the live Market Watch samples. A touch that reverses between
samples may be missed. A stale or interrupted quote stream starts a new
crossing baseline when fresh data returns. If a quote arrives ahead of the
reference candles, it waits within the freshness window for confirmed candle
times. The bridge can load those candles even when another chart is open.
`usePriceAlertDelivery.ts` owns delivery recovery independently of quote evaluation:

- Pending audio survives page reloads. A successful start is saved as played;
  gestures, quotes and reloads cannot replay that delivery.
- Suspended audio is resumed with a two-second bound; transient scheduling errors
  stay pending and retry after a one-second delay, for at most five minutes after crossing.
- Expired recovery becomes missed, with a workspace notice even when the dock is
  closed. Silence/acknowledge cancels recovery without rearming the price level.
- Actual alerts fall back to Thin if custom audio is missing, corrupt or fails
  to decode promptly. Preview retains its explicit custom-file errors.
- Deletion/rearming/settings changes invalidate late async work. Pending tokens
  separate crossings even if they share a timestamp. Muting/zero volume is recorded
  as silent, not successfully played.

`PriceAlertDeliveryNotice.tsx` is the only workspace integration. Row labels expose
pending/played/missed/silenced state. Restored alerts prepare audio on interaction;
monitoring needs the terminal page open and live broker quotes. This browser-only
feature does not run in the calendar alarm worker or deliver phone price alerts.
Windows/browser mute, sleep, audio output and autoplay policies can prevent audible
delivery; a successful Web Audio start cannot certify that a person heard it.

Meaningful regression checks: `test_price_alerts`, `test_custom_price_alert_sound`,
`test_price_alert_delivery`, `test_price_alert_chart_contract`, and assembled
`test_terminal_responsiveness`. Visual checks remain manual.
